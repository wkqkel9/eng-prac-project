"""Isolated HTTP fixture: fake accounts and records, real handlers and storage.

Never import from production code. Binds only to loopback and uses a temp DB.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
from http.server import ThreadingHTTPServer
from datetime import datetime, timedelta, timezone
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
tmp = tempfile.TemporaryDirectory()
os.environ['REVIEW_DB'] = str(Path(tmp.name) / 'review.db')
os.environ['PRACTICE_API_BASE_URL'] = ''
os.environ['LEARNING_STORE'] = 'sqlite'
os.environ['MASTER_ACCOUNT_ID'] = ''
if not os.environ.get('SEARCH_BACKEND') and importlib.util.find_spec('sentence_transformers') is None:
    os.environ['SEARCH_BACKEND'] = 'lexical'
import server
server.ACTIVITY_DB = Path(tmp.name) / 'learning.db'
server.RATE_LIMITER = server.IpRateLimiter(ai_limit=500, auth_limit=500)
from learning_service import DocumentStore, LearningService

state = {'mode': 'normal'}
accounts = {'token-a': 'a', 'token-b': 'b', 'token-learner': 'learner'}
DEMO_PAGE = """<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>typing 로컬 미리보기</title>
<body style="font: 1rem system-ui; margin: 3rem auto; padding: 0 1rem; max-width: 35rem">
<h1>typing 로컬 미리보기</h1>
<p>가상 계정과 학습 기록으로 두 화면을 확인합니다.</p>
<button type="button" data-role="learner">학습자 화면</button>
<button type="button" data-role="admin">관리자 화면</button>
<script>
for (const button of document.querySelectorAll('[data-role]')) {
  button.addEventListener('click', () => {
    const admin = button.dataset.role === 'admin';
    localStorage.removeItem('refresh_token');
    localStorage.setItem('jwt', admin ? 'token-a' : 'token-learner');
    location.replace(admin ? '/#learning-admin' : '/#learning-analysis');
  });
}
</script></body></html>"""
records = [
    {
        'id': 2,
        'created_at': '2026-12-07T10:00:00Z',
        'outcome': 'partial',
        'time_spent': 20,
        'target_expression': 'even though',
        'expression_id': server.CURRICULUM[0]['id'],
        'category': '일상',
        'korean': '비가 왔지만 걸었다.',
        'user_text': 'I walked.',
        'corrected_sentence': 'I walked even though it rained.',
        'missed_nuance': '비가 왔지만이라는 양보 조건(even though)이 빠졌습니다.',
        'feedback_points': ['비가 왔지만이라는 양보 조건(even though)을 절로 이어 주세요.'],
    },
    {
        'id': 1,
        'created_at': '2026-12-06T10:00:00Z',
        'outcome': 'correct',
        'is_correct': True,
        'time_spent': 10,
        'target_expression': 'because',
        'category': '일상',
        'korean': '나는 집으로 갔다.',
        'user_text': 'I went home.',
        'corrected_sentence': 'I went home.',
    },
]


def current_records():
    if state['mode'] == 'error':
        raise OSError('fixture unavailable')
    return [] if state['mode'] == 'empty' else list(records)


def auth(handler):
    return accounts.get(handler._bearer_token())


def remote(path, **kwargs):
    if path == '/auth/v1/user':
        user = accounts.get(kwargs.get('token'))
        return {'id': user, 'app_metadata': {'role': 'master' if user == 'a' else 'learner'}} if user else {}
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
    demo = False

    def do_GET(self):
        if self.demo and self.path == '/demo':
            body = DEMO_PAGE.encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)
            return
        if self.demo and self.path == '/api/learning/review':
            self._send_json(200, {'plan': None})
            return
        super().do_GET()

    def _daily_aws_catalog(self):
        # This fixture exercises the built-in articles independently of the local monitor.
        return None

    def _uses_supabase_training(self, user):
        return bool(user and user == auth(self))

    def _learning_service(self):
        user = auth(self)
        if not user:
            from learning_service import LearningError
            raise LearningError('로그인한 뒤 이용해 주세요.', 401)
        store = DocumentStore(user, '', None, Path(tmp.name) / 'learning.db')
        def all_records():
            base = current_records()
            if state['mode'] == 'empty':
                return base
            result = [{**row, 'id': str(row['id']), 'mode': 'writing'} for row in base]
            for session in store.list('interview'):
                for index, turn in enumerate(session.get('turns', [])):
                    result.append({
                        'id': f"interview:{session['id']}:{index}",
                        'created_at': session.get('updated_at'),
                        'mode': 'interview',
                        'scenario': session.get('scenario', ''),
                        'title': session.get('title', ''),
                        'question': turn.get('question', ''),
                        'user_text': turn.get('answer', ''),
                        'suggested_answer': turn.get('suggested_answer', ''),
                        'feedback': turn.get('feedback', ''),
                        'corrections': turn.get('corrections', []),
                    })
            for translation in store.list('translation'):
                result.append({
                    'id': f"translation:{translation['id']}",
                    'created_at': translation.get('created_at'),
                    'mode': 'translation',
                    'article_id': translation.get('article_id', ''),
                    'title': translation.get('title', ''),
                    'user_text': translation.get('translation', ''),
                    'reference': translation.get('reference', ''),
                    'feedback': translation.get('feedback', ''),
                    'corrections': translation.get('corrections', []),
                })
            return sorted(result, key=lambda row: row.get('created_at') or '', reverse=True)
        return LearningService(store, all_records, llm, lambda feature: user != 'b')

    def do_POST(self):
        if self.path == '/test/control':
            state.update(self._read_json())
            self._send_json(200, {'ok': True})
            return
        super().do_POST()


def seed_admin_runs():
    store = DocumentStore('sample-account', '', None, server.ACTIVITY_DB)
    current_time = datetime.now(timezone.utc)
    for age in (10, 2, 1):
        run_id = str(uuid4())
        stamp = (current_time - timedelta(days=age)).isoformat()
        store.put('run', run_id, {'id': run_id, 'feature': 'grammar', 'status': 'failed',
                                 'created_at': stamp, 'stage': 'retrieve',
                                 'reason': '테스트용 문법 검색 실패 기록', 'external_calls': 0})


def seed_demo_practice():
    import practice_modes
    article = practice_modes.ARTICLES[0]
    for user_id in ('learner', 'a'):
        store = DocumentStore(user_id, '', None, Path(tmp.name) / 'learning.db')
        interview_id = str(uuid4())
        store.put('interview', interview_id, {
            'id': interview_id,
            'scenario': 'general',
            'title': practice_modes.SCENARIOS['general']['title'],
            'goal': practice_modes.SCENARIOS['general']['goal'],
            'limit': 3,
            'turns': [{
                'question': practice_modes.SCENARIOS['general']['opening'],
                'answer': 'I worked on the API migration, even though we had a tight schedule.',
                'feedback': '상황과 결과를 한 문장으로 잘 연결했습니다. 접속 표현의 자연스러운 강세를 점검해 보세요.',
                'suggested_answer': 'I led the API migration even though we were working under a tight schedule.',
                'mode': 'ai',
                'corrections': [{
                    'expression': 'even though',
                    'suggested': 'even though we were working under a tight schedule',
                    'reason': '양보절 뒤에 구체적 제약을 함께 쓰면 설득력이 높아집니다.',
                }],
            }],
            'question': 'What was the hardest trade-off during that migration?',
            'revision': 1,
            'status': 'active',
            'created_at': '2026-12-07T09:00:00Z',
            'updated_at': '2026-12-07T09:30:00Z',
        })
        translation_id = str(uuid4())
        store.put('translation', translation_id, {
            'id': translation_id,
            'article_id': article['id'],
            'title': article['title'],
            'url': article['url'],
            'translation': 'Amazon EC2는 클라우드에서 컴퓨팅 용량을 제공합니다.',
            'reference': article['reference'],
            'notes': [{'term': item['term'], 'meaning': item['meaning'], 'found': True} for item in article['terms']],
            'feedback': '핵심 의미는 잘 전달됐지만 scalable(확장 가능한) 표현이 빠졌습니다.',
            'corrections': [{
                'expression': 'scalable compute capacity',
                'suggested': '확장 가능한 컴퓨팅 용량',
                'reason': '원문의 scalable(확장 가능한) 의미를 함께 옮겨 주세요.',
            }],
            'mode': 'ai',
            'created_at': '2026-12-07T10:30:00Z',
        })


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--demo', action='store_true', help='Enable the local demo entry page.')
    parser.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    FixtureHandler.demo = args.demo
    seed_admin_runs()
    if args.demo:
        records.insert(0, {
            'id': 4,
            'created_at': '2026-12-07T11:20:00Z',
            'outcome': 'correct',
            'is_correct': True,
            'time_spent': 14,
            'target_expression': 'It made sense to ~',
            'expression_id': 'made_sense',
            'category': '협업',
            'korean': '먼저 작은 범위부터 배포하는 게 합리적이었다.',
            'user_text': 'It made sense to deploy a small scope first.',
            'corrected_sentence': 'It made sense to deploy a small scope first.',
        })
        records.append({
            'id': 3,
            'created_at': '2026-12-05T15:00:00Z',
            'outcome': 'incorrect',
            'is_correct': False,
            'time_spent': 28,
            'target_expression': 'It made sense to ~',
            'expression_id': 'made_sense',
            'category': '협업',
            'korean': '팀과 일정을 다시 맞추는 게 타당했다.',
            'user_text': 'It was sense to adjust the schedule with the team.',
            'corrected_sentence': 'It made sense to realign the schedule with the team.',
            'missed_nuance': 'was sense 대신 동사 make를 써서 It made sense to ~ 로 표현해야 자연스럽습니다.',
            'corrections': [{
                'expression': 'It was sense to',
                'suggested': 'It made sense to',
                'reason': '~하는 게 타당하다는 make sense 구문을 씁니다.',
            }],
        })
        seed_demo_practice()
    with ThreadingHTTPServer(('127.0.0.1', args.port), FixtureHandler) as httpd:
        url = f'http://127.0.0.1:{args.port}'
        print(url + ('/demo' if args.demo else ''), flush=True)
        httpd.serve_forever()
