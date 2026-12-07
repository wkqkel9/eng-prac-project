import io
import json
import unittest
import urllib.error
from unittest.mock import MagicMock, Mock, patch

import server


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


if __name__ == '__main__':
    unittest.main()
