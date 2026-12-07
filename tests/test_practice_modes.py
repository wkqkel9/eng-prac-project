import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock
from uuid import uuid4

from learning_service import DocumentStore, LearningError
from practice_modes import PracticeModes, ARTICLES


class PracticeModesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'activities.db'
        self.store = DocumentStore('a', '', None, self.path)
        self.llm = Mock(return_value=None)
        self.service = PracticeModes(self.store, self.llm)

    def tearDown(self):
        self.tmp.cleanup()

    def start(self, limit=3):
        return self.service.start_interview({'scenario': 'dco', 'limit': limit, 'request_id': str(uuid4())})

    def answer(self, session, answer='I checked the server logs and found an error. I worked with my team and resolved the incident.'):
        return self.service.answer_interview({'id': session['id'], 'revision': session['revision'], 'answer': answer, 'request_id': str(uuid4())})

    def test_interview_follows_answer_and_finishes_set(self):
        session = self.start()
        session = self.answer(session)
        self.assertIn('technical issue', session['question'])
        self.assertEqual('guided', session['turns'][0]['mode'])
        session = self.answer(session)
        self.assertIn('next shift', session['question'])
        session = self.answer(session)
        self.assertEqual('completed', session['status'])
        self.assertEqual(3, len(session['turns']))
        with self.assertRaises(LearningError): self.answer(session)

    def test_duplicate_answer_and_stale_revision(self):
        session = self.start()
        payload = {'id': session['id'], 'revision': 0, 'answer': 'I worked with a team.', 'request_id': str(uuid4())}
        first = self.service.answer_interview(payload)
        second = self.service.answer_interview(payload)
        self.assertEqual(first, second)
        self.assertEqual(1, self.llm.call_count)
        with self.assertRaises(LearningError):
            self.service.answer_interview({**payload, 'request_id': str(uuid4())})

    def test_five_question_interview_does_not_repeat_followups(self):
        session = self.start(limit=5)
        for _ in range(5):
            session = self.answer(session)
        questions = [turn['question'] for turn in session['turns']]
        self.assertEqual(5, len(set(questions)))
        self.assertEqual('completed', session['status'])

    def test_state_survives_new_service_and_rejects_other_user(self):
        session = self.answer(self.start())
        restarted = PracticeModes(DocumentStore('a', '', None, self.path), self.llm)
        self.assertEqual(session, restarted.interview(session['id']))
        other = PracticeModes(DocumentStore('b', '', None, self.path), self.llm)
        with self.assertRaises(LearningError): other.interview(session['id'])
        self.assertEqual([], other.history()['interviews'])

    def test_recover_interrupted_request_without_losing_answer_history(self):
        session = self.start()
        stalled = {**session, 'status': 'processing', 'updated_at': '2000-01-01T00:00:00+00:00'}
        self.store.put('interview', session['id'], stalled)
        recovered = self.service.interview(session['id'])
        self.assertEqual('active', recovered['status'])
        self.assertEqual(1, recovered['revision'])
        self.assertEqual([], recovered['turns'])

    def test_invalid_input_does_not_advance_interview(self):
        session = self.start()
        for text in ('', ' ' * 10, 'x' * 4001):
            with self.assertRaises(LearningError): self.answer(session, text)
        self.assertEqual(0, self.service.interview(session['id'])['revision'])
        self.llm.assert_not_called()

    def test_ai_feedback_is_used_only_when_complete(self):
        self.llm.return_value = {'feedback': '행동을 구체적으로 설명했어요.', 'suggested_answer': 'I checked the logs and resolved the error.', 'next_question': 'How did you verify the fix?'}
        session = self.answer(self.start())
        self.assertEqual('ai', session['turns'][0]['mode'])
        self.assertEqual('How did you verify the fix?', session['question'])

    def test_final_turn_keeps_ai_feedback_when_next_question_empty(self):
        self.llm.return_value = {
            'feedback': '핵심 경험을 잘 정리했어요.',
            'suggested_answer': 'I documented the root cause and handed it off clearly.',
            'next_question': '',
            'corrections': [{'expression': 'found an error', 'suggested': 'identified the root cause', 'reason': '면접에서는 원인 파악 표현이 더 구체적입니다.'}],
        }
        session = self.start(limit=3)
        session = self.answer(session)
        session = self.answer(session)
        self.llm.return_value = {
            'feedback': '마무리 답변이 명확했습니다.',
            'suggested_answer': 'I documented every step and shared a clear handoff summary.',
            'next_question': '',
        }
        session = self.answer(session)
        self.assertEqual('completed', session['status'])
        self.assertEqual('', session['question'])
        self.assertEqual('ai', session['turns'][-1]['mode'])
        self.assertEqual('마무리 답변이 명확했습니다.', session['turns'][-1]['feedback'])

    def test_non_final_turn_keeps_ai_feedback_with_fallback_question(self):
        self.llm.return_value = {
            'feedback': '문제 해결 과정을 잘 설명했어요.',
            'suggested_answer': 'I checked the server logs and isolated the error.',
            'next_question': '',
        }
        session = self.answer(self.start())
        self.assertEqual('ai', session['turns'][0]['mode'])
        self.assertIn('technical issue', session['question'])

    def test_corrections_match_normalized_quotes_spaces_and_filter_hallucinations(self):
        answer = "I'm went to  the server\nroom and fix issue fast."
        self.llm.return_value = {
            'feedback': '시제와 동사 형태를 다듬으면 좋아요.',
            'suggested_answer': 'I went to the server room and fixed the issue quickly.',
            'next_question': 'What did you inspect first?',
            'corrections': [
                {'expression': 'I led fifty engineers', 'suggested': 'I led 50 engineers', 'reason': '원문에 없는 환각 표현'},
                {'expression': '"I\u2019m went"', 'suggested': 'I went', 'reason': '과거형 동사 앞에 be동사를 쓰지 않습니다.'},
                {'expression': 'to the server room', 'suggested': 'into the server room', 'reason': '공백·줄바꿈 정규화 매칭 테스트'},
                {'expression': 'fix issue fast.', 'suggested': 'fixed the issue quickly.', 'reason': '과거 시제와 관사를 맞춥니다.'},
            ],
        }
        session = self.answer(self.start(), answer)
        corrections = session['turns'][0]['corrections']
        self.assertEqual(3, len(corrections))
        self.assertEqual(['I\u2019m went', 'to the server room', 'fix issue fast.'], [c['expression'] for c in corrections])

    def test_end_early_and_duplicate_start(self):
        request = {'scenario': 'general', 'limit': 5, 'request_id': str(uuid4())}
        first = self.service.start_interview(request)
        self.assertEqual(first, self.service.start_interview(request))
        ended = self.service.finish_interview({'id': first['id'], 'revision': 0})
        self.assertEqual('completed', ended['status'])

    def test_catalogue_exposes_source_but_hides_reference_until_submission(self):
        articles = self.service.articles()
        self.assertEqual(6, len(articles))
        for article in articles:
            self.assertTrue(article['url'].startswith('https://'))
            self.assertNotIn('reference', article)
            self.assertGreaterEqual(len(article['excerpt'].split()), 100)
            self.assertGreaterEqual(len(article['excerpt'].split('\n\n')), 2)
            self.assertTrue(article['source_archive_url'].startswith('https://github.com/awsdocs/'))
            self.assertTrue(article['license_url'].startswith('https://'))

    def test_translation_reference_feedback_and_idempotency(self):
        payload = {'article_id': 'ec2', 'translation': 'EC2는 확장 가능한 컴퓨팅 용량을 제공합니다. 가상 서버의 보안과 네트워크를 구성하고 필요에 따라 규모를 조절할 수 있습니다.', 'request_id': str(uuid4())}
        result = self.service.translate(payload)
        self.assertEqual('reference', result['mode'])
        self.assertTrue(all(note['found'] for note in result['notes']))
        self.assertIn('정오 판정은 아닙니다', result['feedback'])
        self.assertEqual(result, self.service.translate(payload))
        self.assertEqual(1, len(self.store.list('translation')))

    def test_daily_translation_requires_a_published_article_and_saves_completion(self):
        article_id = 'aws-blog-' + 'a' * 24
        payload = {'article_id': article_id, 'translation': '클라우드 기능이 출시되었습니다.', 'request_id': str(uuid4())}
        with self.assertRaises(LearningError):
            self.service.translate(payload)
        self.llm.assert_not_called()
        article = {'id': article_id, 'title': 'AWS blog', 'url': 'https://aws.amazon.com/blogs/aws/test/',
                   'excerpt': 'The cloud feature is now available.', 'terms': []}
        result = self.service.translate(payload, lookup_daily=lambda _: article)
        self.assertEqual(result['mode'], 'saved')
        self.assertEqual(self.service.completed_article_ids(), [article_id])
        self.assertEqual(self.service.translate(payload), result)
        other_store = DocumentStore('b', '', None, self.path)
        self.assertEqual(PracticeModes(other_store, self.llm).completed_article_ids(), [])
        self.llm.return_value = {'feedback': '뜻을 잘 전달했어요.', 'reference': '이 클라우드 기능을 이제 사용할 수 있습니다.'}
        with_feedback = self.service.translate({**payload, 'request_id': str(uuid4())}, lookup_daily=lambda _: article)
        self.assertEqual(with_feedback['mode'], 'ai')
        self.assertEqual(with_feedback['reference'], self.llm.return_value['reference'])

    def test_new_modes_are_blocked_before_model_or_state_write(self):
        self.service.authorize = Mock(side_effect=LearningError('권한 없음', 403))
        with self.assertRaises(LearningError): self.start()
        with self.assertRaises(LearningError): self.service.translate({'article_id': 'ec2', 'translation': '번역', 'request_id': str(uuid4())})
        self.llm.assert_not_called()
        self.assertEqual([], self.store.list('interview'))
        self.assertEqual([], self.store.list('translation'))

    def test_logs_do_not_include_answers(self):
        private = 'I checked my private-customer-name server logs.'
        self.answer(self.start(), private)
        self.assertNotIn(private, str(self.store.list('run')))


if __name__ == '__main__':
    unittest.main()
