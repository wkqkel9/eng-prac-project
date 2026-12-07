import copy
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock, patch
from uuid import uuid4

from learning_service import AdminReportService, DocumentStore, LearningService, LearningError, aggregate, aggregate_admin_runs, build_analysis_evidence, valid_run_ids


class LearningServiceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'learning.db'
        self.records = [
            {"id": 2, "created_at": "2026-12-07T10:00:00Z", "outcome": "partial", "time_spent": 20, "target_expression": "even though"},
            {"id": 1, "created_at": "2026-12-06T10:00:00Z", "outcome": "correct", "time_spent": 10, "target_expression": "because"},
        ]
        self.llm = Mock(side_effect=lambda _, text: {"metrics": aggregate(self.records)["metrics"], "source_ids": aggregate(self.records)["source_ids"], "focus_expression": "even though"})
        self.store = self.make_store("a")
        self.service = LearningService(self.store, lambda: copy.deepcopy(self.records), self.llm, lambda _: True)

    def tearDown(self):
        self.tmp.cleanup()

    def make_store(self, user):
        return DocumentStore(user, 'test-token', None, self.path)

    def generate(self):
        return self.service.generate_report(str(uuid4()))

    def test_settings_persist_and_are_account_scoped(self):
        values = {"goal": "면접 준비", "topic": "협업", "level": "B2"}
        self.service.settings(values)
        self.assertEqual(values, LearningService(self.make_store('a'), None, None, None).settings())
        self.assertEqual('auto', LearningService(self.make_store('b'), None, None, None).settings()['topic'])
        with self.assertRaises(LearningError):
            self.service.settings({**values, 'user_id': 'b'})

    def test_report_preview_is_verified_but_not_published(self):
        result = self.generate()
        self.assertTrue(result['candidate']['verified'])
        self.assertEqual(50, result['candidate']['draft']['metrics']['accuracy'])
        self.assertIsNone(self.service.dashboard()['report'])
        self.assertIn('2문장', result['candidate']['text'])

    def test_approved_candidate_is_saved_once(self):
        candidate = self.generate()['candidate']
        first = self.service.decide_report(candidate['id'], True)
        second = self.service.decide_report(candidate['id'], True)
        self.assertEqual(first, second)
        self.assertEqual(1, len(self.store.list('report')))
        self.assertEqual('success', self.service.dashboard()['runs'][0]['status'])

    def test_changed_source_blocks_approval(self):
        candidate = self.generate()['candidate']
        self.records[0]['outcome'] = 'correct'
        with self.assertRaises(LearningError):
            self.service.decide_report(candidate['id'], True)
        self.assertIsNone(self.service.dashboard()['report'])

    def test_wrong_draft_cannot_overwrite_success(self):
        old = self.generate()['candidate']
        self.service.decide_report(old['id'], True)
        self.llm.side_effect = None
        self.llm.return_value = {'metrics': {'accuracy': 999}, 'source_ids': ['2']}
        result = self.generate()
        self.assertEqual('failed', result['run']['status'])
        self.assertEqual('verify', result['run']['stage'])
        self.assertEqual(old['id'], self.service.dashboard()['report']['id'])

    def test_no_data_preserves_report_and_makes_no_model_call(self):
        old = self.generate()['candidate']
        self.service.decide_report(old['id'], True)
        self.llm.reset_mock()
        self.records.clear()
        result = self.generate()
        self.assertEqual('empty', result['run']['status'])
        self.assertEqual(0, result['run']['external_calls'])
        self.llm.assert_not_called()
        self.assertEqual(old['id'], self.service.dashboard()['report']['id'])

    def test_read_error_is_failure_not_empty(self):
        self.service.load_records = Mock(side_effect=OSError('private connection details'))
        result = self.generate()
        self.assertEqual('failed', result['run']['status'])
        self.assertNotIn('private', result['run']['reason'])
        self.llm.assert_not_called()

    def test_denied_account_has_zero_external_calls(self):
        self.service.permission = lambda _: False
        with self.assertRaises(LearningError) as context:
            self.generate()
        self.assertEqual(403, context.exception.status)
        self.assertEqual('blocked', self.service.dashboard()['runs'][0]['status'])
        self.assertEqual(0, self.service.dashboard()['runs'][0]['external_calls'])
        self.llm.assert_not_called()

    def test_duplicate_request_survives_new_service_instance(self):
        key = str(uuid4())
        first = self.service.generate_report(key)
        restarted = LearningService(self.make_store('a'), lambda: self.records, self.llm, lambda _: True)
        second = restarted.generate_report(key)
        self.assertTrue(second['reused'])
        self.assertEqual(first['candidate'], second['candidate'])
        self.assertEqual(1, self.llm.call_count)

    def test_other_user_cannot_approve_candidate(self):
        candidate = self.generate()['candidate']
        other = LearningService(self.make_store('b'), lambda: self.records, self.llm, lambda _: True)
        with self.assertRaises(LearningError):
            other.decide_report(candidate['id'], True)

    def test_no_api_key_uses_labeled_verified_rule_report(self):
        self.llm.side_effect = None
        self.llm.return_value = None
        result = self.generate()
        self.assertEqual('rules', result['candidate']['mode'])
        self.assertTrue(result['candidate']['verified'])

    def test_record_id_integrity_and_time_range(self):
        for ids, expected in [(['18', '19'], True), (['18', '18'], False), (['18', ''], False)]:
            self.assertEqual(expected, valid_run_ids(ids))
        with self.assertRaises(LearningError):
            aggregate([self.records[0], self.records[0]])
        self.records[0]['time_spent'] = -100
        self.assertEqual(10, aggregate(self.records)['metrics']['average_seconds'])

    def test_evidence_and_live_overview_link_modes_and_weak_expressions(self):
        self.records.extend([
            {"id": "interview:s1:0", "created_at": "2026-12-07T11:00:00Z", "mode": "interview",
             "corrections": [{"expression": "even though"}]},
            {"id": "translation:t1", "created_at": "2026-12-07T12:00:00Z", "mode": "translation",
             "corrections": [{"expression": "scalable compute"}]},
        ])
        evidence = build_analysis_evidence(self.records)
        self.assertEqual(["interview:s1:0"], evidence["by_mode"]["interview"]["correction_source_ids"])
        self.assertEqual(["translation:t1"], evidence["by_mode"]["translation"]["source_ids"])
        weak = {item["expression"]: item for item in evidence["weak_items"]}
        self.assertEqual(2, weak["even though"]["count"])
        self.assertEqual(["writing", "interview"], weak["even though"]["modes"])
        self.assertEqual(["2", "interview:s1:0"], weak["even though"]["source_ids"])

        dashboard = self.service.dashboard()
        self.assertEqual(4, dashboard["overview"]["metrics"]["total"])
        self.assertEqual("even though", dashboard["overview"]["focus_expression"])
        self.llm.assert_not_called()

        self.service.permission = lambda _: False
        self.assertIsNone(self.service.dashboard()["overview"])
        self.llm.assert_not_called()

    def test_mistake_notebook_details_and_overcome_tracking(self):
        rich_records = [
            {
                "id": 5,
                "created_at": "2026-12-08T10:00:00Z",
                "mode": "writing",
                "outcome": "correct",
                "is_correct": True,
                "time_spent": 12,
                "target_expression": "It made sense to ~",
                "korean": "먼저 테스트하는 게 타당했다.",
                "user_text": "It made sense to test it first.",
                "corrected_sentence": "It made sense to test it first.",
            },
            {
                "id": 4,
                "created_at": "2026-12-07T15:00:00Z",
                "mode": "writing",
                "outcome": "incorrect",
                "is_correct": False,
                "time_spent": 25,
                "target_expression": "even though",
                "korean": "늦었지만 끝냈다.",
                "user_text": "I finished it.",
                "corrected_sentence": "I finished it even though it was late.",
                "missed_nuance": "양보절(even though)을 붙여 주세요.",
            },
            {
                "id": 3,
                "created_at": "2026-12-07T12:00:00Z",
                "mode": "writing",
                "outcome": "correct",
                "is_correct": True,
                "time_spent": 11,
                "target_expression": "even though",
                "korean": "비가 왔지만 걸었다.",
                "user_text": "I walked even though it rained.",
                "corrected_sentence": "I walked even though it rained.",
            },
            {
                "id": 2,
                "created_at": "2026-12-06T10:00:00Z",
                "mode": "writing",
                "outcome": "incorrect",
                "is_correct": False,
                "time_spent": 30,
                "target_expression": "It made sense to ~",
                "korean": "일정을 조정하는 게 타당했다.",
                "user_text": "It was sense to adjust the schedule.",
                "corrected_sentence": "It made sense to adjust the schedule.",
                "corrections": [{
                    "expression": "It was sense to",
                    "suggested": "It made sense to",
                    "reason": "make sense 구문을 사용하세요.",
                }],
            },
            {
                "id": "interview:s9:0",
                "created_at": "2026-12-07T13:00:00Z",
                "mode": "interview",
                "scenario": "general",
                "title": "일반 영어 면접",
                "question": "Tell me about a tough deadline.",
                "user_text": "I worked on API migration even though tight schedule.",
                "suggested_answer": "I led the API migration even though we had a tight schedule.",
                "corrections": [{
                    "expression": "even though tight schedule",
                    "suggested": "even though we had a tight schedule",
                    "reason": "even though 뒤에는 주어와 동사가 있는 절을 씁니다.",
                }],
            },
            {
                "id": "translation:t9",
                "created_at": "2026-12-07T14:00:00Z",
                "mode": "translation",
                "article_id": "ec2",
                "title": "Amazon EC2",
                "user_text": "EC2는 컴퓨팅 용량을 제공합니다.",
                "reference": "EC2는 확장 가능한 컴퓨팅 용량을 제공합니다.",
                "corrections": [{
                    "expression": "scalable compute capacity",
                    "suggested": "확장 가능한 컴퓨팅 용량",
                    "reason": "scalable의 의미를 빠뜨리지 마세요.",
                }],
            },
        ]
        evidence = build_analysis_evidence(rich_records)
        weak = {item["expression"]: item for item in evidence["weak_items"]}

        # Writing granular correction carries before/after/reason and is marked overcome via target_expression
        made_sense_item = weak["It was sense to"]
        self.assertTrue(made_sense_item["overcome"])
        self.assertEqual("5", made_sense_item["overcome_source_id"])
        self.assertEqual("It made sense to", made_sense_item["latest_example"]["suggested"])
        self.assertEqual("make sense 구문을 사용하세요.", made_sense_item["latest_example"]["reason"])

        # Writing target fallback carries user_text as before and corrected_sentence as suggested
        even_though_item = weak["even though"]
        self.assertFalse(even_though_item["overcome"])
        self.assertEqual("I finished it.", even_though_item["latest_example"]["before"])
        self.assertEqual("I finished it even though it was late.", even_though_item["latest_example"]["suggested"])
        self.assertEqual("양보절(even though)을 붙여 주세요.", even_though_item["latest_example"]["reason"])

        # Interview and translation details are populated
        self.assertEqual("even though we had a tight schedule", weak["even though tight schedule"]["latest_example"]["suggested"])
        self.assertEqual("확장 가능한 컴퓨팅 용량", weak["scalable compute capacity"]["latest_example"]["suggested"])

        # Overcome list includes only expressions whose latest writing attempt is correct after a prior miss
        overcome = {item["expression"]: item for item in evidence["overcome_items"]}
        self.assertEqual({"It made sense to ~"}, set(overcome))
        self.assertEqual("It was sense to adjust the schedule.", overcome["It made sense to ~"]["before_sentence"])
        self.assertEqual("It made sense to test it first.", overcome["It made sense to ~"]["after_sentence"])

        # Privacy check: report LLM still never receives user_text, suggested answers, or interview/translation phrases
        seen_payloads = []
        def spy_llm(_, text):
            seen_payloads.append(text)
            return None
        svc = LearningService(self.make_store("privacy"), lambda: rich_records, spy_llm, lambda _: True)
        svc.generate_report(str(uuid4()))
        self.assertEqual(1, len(seen_payloads))
        self.assertNotIn("It was sense to adjust", seen_payloads[0])
        self.assertNotIn("scalable compute capacity", seen_payloads[0])
        self.assertNotIn("tight schedule", seen_payloads[0])


class AdminReportTest(unittest.TestCase):
    def setUp(self):
        self.basis = datetime(2026, 12, 7, 12, tzinfo=timezone.utc)
        self.runs = [
            self.run_at('old', 'grammar', -14),
            self.run_at('previous', 'aws_reading', -7, seconds=-1),
            self.run_at('boundary', 'grammar', -7),
            self.run_at('latest', 'grammar', -1),
            self.run_at('blocked', 'reports', -1, status='blocked'),
            self.run_at('outside', 'grammar', -14, seconds=-1),
            self.run_at('future', 'grammar', 0, seconds=1),
        ]

    def run_at(self, run_id, feature, days, seconds=0, status='failed'):
        stamp = self.basis + timedelta(days=days, seconds=seconds)
        return {'id': run_id, 'feature': feature, 'status': status, 'created_at': stamp.isoformat()}

    def test_failure_comparison_uses_two_adjacent_periods_with_evidence(self):
        facts = aggregate_admin_runs(self.runs, self.basis)
        self.assertEqual(5, facts['metrics']['total'])
        self.assertEqual(
            {'recent': 2, 'previous': 2, 'increasing': [
                {'feature': 'grammar', 'recent': 2, 'previous': 1, 'source_ids': ['latest', 'boundary']},
            ]},
            facts['metrics']['failure_comparison'],
        )

    def test_admin_can_approve_frozen_period_after_newer_run_but_not_changed_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = DocumentStore('admin', '', None, Path(tmp) / 'learning.db')
            service = AdminReportService(store, lambda basis=None: self.runs, Mock(return_value=None))
            with patch('learning_service.now', return_value=self.basis.isoformat()):
                first = service.generate_report(str(uuid4()))['candidate']
                second = service.generate_report(str(uuid4()))['candidate']
            self.assertEqual('pending', first['status'])
            self.assertEqual(self.basis.isoformat(), first['basis_at'])
            self.runs.append(self.run_at('later', 'grammar', 0, seconds=2))
            self.assertEqual('approved', service.decide_report(first['id'], True)['status'])
            self.runs[2]['status'] = 'success'
            with self.assertRaises(LearningError) as error:
                service.decide_report(second['id'], True)
            self.assertEqual(409, error.exception.status)


if __name__ == '__main__':
    unittest.main()
