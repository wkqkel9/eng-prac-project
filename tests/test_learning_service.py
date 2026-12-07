import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock
from uuid import uuid4

from learning_service import DocumentStore, LearningService, LearningError, aggregate, valid_run_ids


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


if __name__ == '__main__':
    unittest.main()
