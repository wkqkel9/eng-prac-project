import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import urllib.error
from unittest.mock import MagicMock, Mock, patch

import server
from learning_service import DocumentStore, LearningService


class PracticeBackendTest(unittest.TestCase):
    def handler(self):
        handler = object.__new__(server.AgentHandler)
        handler.headers = {'Authorization': 'Bearer fixture-token', 'Cookie': 'must-not-forward'}
        handler._read_json = lambda: {'user_text': 'I went home.'}
        handler._send_json = Mock()
        return handler

    def test_remote_assessment_returns_once_without_local_save(self):
        handler = self.handler()
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps({'outcome': 'correct', 'corrected_sentence': 'I went home.'}).encode()
        with patch('server.urllib.request.urlopen', return_value=response) as call:
            handler._forward_practice('https://example.com', '/api/assess')
        request = call.call_args.args[0]
        self.assertEqual('Bearer fixture-token', request.get_header('Authorization'))
        self.assertIsNone(request.get_header('Cookie'))
        handler._send_json.assert_called_once()
        self.assertEqual(200, handler._send_json.call_args.args[0])

    def test_remote_error_is_safe_json(self):
        handler = self.handler()
        error = urllib.error.HTTPError('https://example.com', 502, 'Bad gateway', {}, io.BytesIO(b''))
        with patch('server.urllib.request.urlopen', side_effect=error):
            handler._forward_practice('https://example.com', '/api/assess')
        self.assertEqual(503, handler._send_json.call_args.args[0])
        self.assertIn('잠시 후', handler._send_json.call_args.args[1]['error'])
        error.close()

    def test_local_key_preferred_and_no_key_uses_backend(self):
        handler = self.handler()
        handler.path = '/api/assess'
        handler._forward_practice = Mock()
        handler._handle_assess = Mock()
        keys = {name: '' for name in ('GROQ_API_KEY', 'GEMINI_API_KEY', 'GEMINI_BACKUP_API_KEY', 'NVIDIA_NIM_API_KEY', 'OPENAI_API_KEY')}
        keys['PRACTICE_API_BASE_URL'] = 'https://example.com'
        with patch.dict('os.environ', keys):
            handler._dispatch_post()
        handler._forward_practice.assert_called_once_with('https://example.com', '/api/assess')
        handler._handle_assess.assert_not_called()
        handler._forward_practice.reset_mock()
        with patch.dict('os.environ', {**keys, 'GROQ_API_KEY': 'fixture-key'}):
            handler._dispatch_post()
        handler._forward_practice.assert_not_called()
        handler._handle_assess.assert_called_once()

    def test_recursion_is_blocked_before_network_call(self):
        handler = self.handler()
        handler.headers['X-Typing-Relay'] = '1'
        with patch('server.urllib.request.urlopen') as call:
            handler._forward_practice('https://example.com', '/api/assess')
        call.assert_not_called()
        self.assertEqual(503, handler._send_json.call_args.args[0])

    def test_learning_dashboard_exposes_only_latest_report_run_summary(self):
        handler = self.handler()
        report_run = {
            'id': 'x1', 'feature': 'reports', 'status': 'empty',
            'reason': '읽을 학습 기록이 없습니다.',
            'created_at': '2026-12-07T10:00:00Z', 'finished_at': '2026-12-07T10:00:01Z',
            'external_calls': 0, 'stage': 'read',
        }
        newer_runs = [
            {'id': f'g{index}', 'feature': 'grammar', 'status': 'success',
             'created_at': f'2026-12-07T11:00:{index:02d}Z', 'external_calls': 1}
            for index in range(20)
        ]
        tmp = self.enterContext(TemporaryDirectory())
        store = DocumentStore('learner', None, None, Path(tmp) / 'learning.db')
        other_store = DocumentStore('other-learner', None, None, store.path)
        other_store.put('run', 'other-report', {**report_run, 'id': 'other-report', 'status': 'failed',
                                                'created_at': '2026-12-07T12:00:00Z'})
        for run in [report_run, *newer_runs]:
            store.put('run', run['id'], run)
        service = LearningService(store, None, None, None)
        handler._learning_service = Mock(return_value=service)
        handler._handle_learning('/api/learning/dashboard', 'GET')
        status, payload = handler._send_json.call_args.args
        self.assertEqual(200, status)
        self.assertNotIn('runs', payload)
        self.assertEqual({'status': 'empty', 'reason': '읽을 학습 기록이 없습니다.', 'created_at': '2026-12-07T10:00:01Z'}, payload['latest_report_run'])


    def test_interview_relay_forwards_bearer_without_cookie_and_respects_local_key(self):
        handler = self.handler()
        handler._read_json = lambda: {'scenario': 'general', 'limit': 3, 'request_id': '11111111-1111-4111-8111-111111111111'}
        session_payload = {'session': {'id': '11111111-1111-4111-8111-111111111111', 'status': 'active', 'turns': [], 'revision': 0}}
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps(session_payload).encode()
        keys = {name: '' for name in ('GROQ_API_KEY', 'GEMINI_API_KEY', 'GEMINI_BACKUP_API_KEY', 'NVIDIA_NIM_API_KEY', 'OPENAI_API_KEY')}
        keys['PRACTICE_API_BASE_URL'] = 'https://example.com'
        keys['LEARNING_STORE'] = ''
        with patch.dict('os.environ', keys), patch('server.urllib.request.urlopen', return_value=response) as call:
            handler._handle_modes('/api/practice/interview/start', 'POST')
        request = call.call_args.args[0]
        self.assertEqual('https://example.com/api/practice/interview/start', request.full_url)
        self.assertEqual('Bearer fixture-token', request.get_header('Authorization'))
        self.assertIsNone(request.get_header('Cookie'))
        self.assertEqual(200, handler._send_json.call_args.args[0])

    def test_guest_interview_relay_forwards_only_validated_guest_cookie_and_mirrors_local(self):
        handler = object.__new__(server.AgentHandler)
        guest_hex = 'a' * 32
        handler.headers = {'Cookie': f'typing_guest={guest_hex}; unrelated=secret'}
        sid = '22222222-2222-4222-8222-222222222222'
        handler._read_json = lambda: {'id': sid, 'revision': 0, 'answer': 'I fixed the outage.', 'request_id': '33333333-3333-4333-8333-333333333333'}
        handler._send_json = Mock()
        session = {'id': sid, 'title': '일반 영어 면접', 'status': 'active', 'turns': [{'mode': 'ai', 'feedback': '좋아요.'}], 'limit': 3, 'revision': 1, 'updated_at': '2026-12-07T00:00:00Z'}
        response = MagicMock()
        response.__enter__.return_value.read.return_value = json.dumps({'session': session}).encode()
        tmp = self.enterContext(TemporaryDirectory())
        db_path = Path(tmp) / 'learning.db'
        with patch.object(server, 'ACTIVITY_DB', db_path), patch('server.urllib.request.urlopen', return_value=response) as call:
            handler._forward_interview('https://example.com', '/api/practice/interview/answer', 'POST')
        request = call.call_args.args[0]
        self.assertEqual(f'typing_guest={guest_hex}', request.get_header('Cookie'))
        self.assertEqual(200, handler._send_json.call_args.args[0])
        mirrored = DocumentStore('guest:' + guest_hex, '', None, db_path).get('interview', sid)
        self.assertEqual(session, mirrored)

    def test_interview_get_falls_back_to_local_when_remote_returns_404(self):
        handler = object.__new__(server.AgentHandler)
        guest_hex = 'b' * 32
        handler.headers = {'Cookie': f'typing_guest={guest_hex}'}
        handler._send_json = Mock()
        sid = '44444444-4444-4444-8444-444444444444'
        local_session = {'id': sid, 'status': 'completed', 'turns': [], 'revision': 1, 'updated_at': '2026-12-07T00:00:00Z'}
        tmp = self.enterContext(TemporaryDirectory())
        db_path = Path(tmp) / 'learning.db'
        DocumentStore('guest:' + guest_hex, '', None, db_path).put('interview', sid, local_session)
        error = urllib.error.HTTPError('https://example.com', 404, 'Not Found', {}, io.BytesIO(b'{}'))
        with patch.object(server, 'ACTIVITY_DB', db_path), patch('server.urllib.request.urlopen', side_effect=error):
            handler._forward_interview('https://example.com', '/api/practice/interview', 'GET', f'id={sid}')
        error.close()
        self.assertEqual(200, handler._send_json.call_args.args[0])
        self.assertEqual(local_session, handler._send_json.call_args.args[1]['session'])


if __name__ == '__main__':
    unittest.main()
