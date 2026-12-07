"""Isolated HTTP fixture: fake accounts and records, real handlers and storage.

Never import from production code. Binds only to loopback and uses a temp DB.
"""
import json
import os
from pathlib import Path
import sys
import tempfile
from http.server import ThreadingHTTPServer

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
tmp = tempfile.TemporaryDirectory()
os.environ['REVIEW_DB'] = str(Path(tmp.name) / 'review.db')
os.environ['PRACTICE_API_BASE_URL'] = ''
import server
server.ACTIVITY_DB = Path(tmp.name) / 'learning.db'
from learning_service import DocumentStore, LearningService

state = {'mode': 'normal'}
records = [
    {'id': 2, 'created_at': '2026-12-07T10:00:00Z', 'outcome': 'partial', 'time_spent': 20, 'target_expression': 'even though', 'expression_id': server.CURRICULUM[0]['id'], 'korean': '비가 왔지만 걸었다.', 'user_text': 'I walked.', 'corrected_sentence': 'I walked even though it rained.'},
    {'id': 1, 'created_at': '2026-12-06T10:00:00Z', 'outcome': 'correct', 'is_correct': True, 'time_spent': 10, 'target_expression': 'because', 'korean': '나는 집으로 갔다.', 'user_text': 'I went home.', 'corrected_sentence': 'I went home.'},
]


def current_records():
    if state['mode'] == 'error':
        raise OSError('fixture unavailable')
    return [] if state['mode'] == 'empty' else list(records)


def auth(handler):
    token = handler.headers.get('Authorization', '')
    return {'Bearer token-a': 'a', 'Bearer token-b': 'b'}.get(token)


def remote(path, **kwargs):
    if 'drill_history' in path:
        return current_records()
    return []


def llm(system, user, **kwargs):
    if 'Grade against the Korean prompt' in system:
        return {'is_correct': True, 'result': 'correct', 'corrected_sentence': 'I talked with a friend yesterday.', 'feedback_points': ['시제와 의미가 잘 전달됐어요.']}
    if 'structured learning report' in system:
        facts = json.loads(user)
        metrics = dict(facts['metrics'])
        if state['mode'] == 'wrong': metrics['accuracy'] = 999
        return {'metrics': metrics, 'source_ids': facts['source_ids'], 'focus_expression': next(iter(facts['weak_expressions']), None)}
    if 'grammar question' in system:
        sources = json.loads(user)['sources']
        return {'answer': '현재완료는 과거부터 현재까지 이어지는 일을 나타냅니다.', 'source_ids': [sources[0]['id']]}
    if 'situational writing coach' in system:
        return {'korean': '나는 어제 친구와 이야기했다.', 'reference_answer': 'I talked with a friend yesterday.'}
    return None


server._auth_user = auth
server._supabase = remote
server._call_llm_json = llm


class FixtureHandler(server.AgentHandler):
    def _uses_supabase_training(self, user):
        return bool(user and user == auth(self))

    def _learning_service(self):
        user = auth(self)
        if not user:
            from learning_service import LearningError
            raise LearningError('로그인한 뒤 이용해 주세요.', 401)
        store = DocumentStore(user, '', None, Path(tmp.name) / 'learning.db')
        return LearningService(store, current_records, llm, lambda feature: user == 'a')

    def do_POST(self):
        if self.path == '/test/control':
            state.update(self._read_json())
            self._send_json(200, {'ok': True})
            return
        super().do_POST()


if __name__ == '__main__':
    ThreadingHTTPServer(('127.0.0.1', 8765), FixtureHandler).serve_forever()
