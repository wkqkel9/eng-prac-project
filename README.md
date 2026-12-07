# typing

영작, 영어 면접 상황 시뮬레이션, AWS 공식 글 읽기·번역을 연습하는 영어 학습 Agent입니다.

## 구조

```text
index.html          영작 훈련 · 서비스 소개 · 동작 구조
app/js/writing.js   메인 영작 훈련 스크립트
app/js/chatbot.js   웹 챗봇 UI (로컬/Docker 백엔드 연동)
app/js/history.js   로그인 사용자의 학습 기록·분석
app/js/learning.js  학습 설정·보고서 승인·작업 상태
app/js/modes.js     세 기능 전환·면접·AWS 번역 화면
practice_modes.py   면접 질문·상태 진행, AWS 번역 비교·기록
data/aws_reading.json AWS 공식 발췌·출처·참고 번역·용어
learning_service.py 계정별 설정, 보고서 집계·검토·승인, 실행 기록
review_graph.py     LangGraph 복습 제안·승인·영구 체크포인트
server.py           정적 웹 서빙 + main.py/bot.py 연결 서버
main.py             로컬 Python Agent 메뉴
bot.py              FAQ 규칙 대화
data/faq.txt        검토한 FAQ 규칙
data/grammar_guide.txt  3회차 영문법 검색 자료
Dockerfile          컨테이너 실행 정의
docker-compose.yml  로컬/이동 실행 및 data/ 볼륨 연결
```

## 실행 방법

- **Docker로 웹 + 챗봇 한 번에 실행**:
  ```bash
  cp .env.example .env
  # 로컬 연습만이면 AI 키만 입력합니다. 배포 동기화에는 Supabase 값도 입력합니다.
  docker compose up --build
  ```
  첫 빌드에서 공개 임베딩 모델을 이미지 안에 준비합니다. 실행 후 브라우저에서 [http://127.0.0.1:8000](http://127.0.0.1:8000)으로 접속합니다.

- **터미널 CLI로 실행**:
  ```bash
  python3 main.py
  ```
  메뉴 `2`에서는 FAQ 대화를, 메뉴 `3`에서는 문법 자료의 뜻 검색을 실행할 수 있습니다.

## 3회차 · 뜻으로 찾기

`data/grammar_guide.txt`를 로컬 다국어 임베딩으로 비교합니다. 코사인 유사도와 BM25 키워드 점수를 함께 사용해 정확한 문법 명칭도 반영하고, 가까운 원문 세 줄과 혼합 점수를 보여 줍니다. 이어서 찾은 원문을 포함한 답변용 질문을 출력하며 모델 API는 호출하지 않습니다.

## Supabase 로그인과 학습 동기화

로컬과 배포 모두 로그인한 사용자의 영작 기록·표현 복습 진도·내부 CEFR 레벨을 Supabase에 저장합니다.

챗봇에 “내가 약한 표현 연습시켜 줘”라고 하면 최근 학습 기록에서 복습할 표현과 이유를 보여 줍니다. “시작”이라고 답하면 해당 표현의 새 문제 3개를 풀고 결과를 확인할 수 있습니다. 대기 중인 추천은 15분 동안 유지됩니다. `data/review.db`의 SQLite 체크포인트로 같은 파일을 유지한 서버 재시작 후에도 재개할 수 있습니다. 컨테이너 교체 시에는 data 볼륨이 필요합니다.

Supabase SQL Editor에서 `supabase/schema.sql`, `supabase/learning.sql` 순서로 적용합니다. 운영 DB 적용과 앱 배포는 별도 작업이며 현재 코드 수정만으로 적용되지 않습니다. RLS는 `auth.uid()`와 `user_id`가 같은 행만 읽고 쓰게 하므로, 다른 사용자의 학습 기록은 접근할 수 없습니다. AI API 키는 서버 환경 변수에만 둡니다.

## 세 가지 주요 연습

1. **영작** (`#writing`): 기존 한글 상황→영어 작성→교정→다음 문제 흐름과 60초 타이머를 유지합니다.
2. **면접 상황 시뮬레이션** (`#interview`): 일반 영어·AWS 데이터센터 운영·경험/협업 상황, 3개 또는 5개 질문을 선택합니다. 답변의 장애·협업·성과 표현에 따라 꼬리 질문이 달라집니다. 기록을 다시 열어 이어 하거나 종료 후 답변과 피드백을 돌아볼 수 있습니다. 실제 AWS 채용 절차나 채용 평가를 재현하지 않습니다.
3. **AWS 글 읽고 번역하기** (`#aws-reading`): AWS 공개 EC2·S3·IAM·VPC·CloudWatch·공동 책임 모델의 129~227단어 문단 발췌 6개와 출처 링크, 용어·읽기 힌트를 제공합니다. 직접 번역한 후 참고 번역과 비교하고 이전 번역을 다시 엽니다. 글 전체를 복제하지 않고 원문 링크에서 읽도록 구성했습니다. 자료 확인일, 공개 보관본 출처와 이용 조건은 data/aws_reading.json 및 읽기 화면에 남깁니다. 각 글에 여러 문장·문단과 전체 분량에 대응하는 한국어 참고 번역을 제공합니다. AWS 공개 문서의 CC BY-SA 4.0 및 IAM 문서 이용허락에 따라 출처와 변경 사항을 표시하며, data/aws_reading_LICENSE.txt에 이용 조건을 보관합니다.

면접·번역은 키 없이도 기본 질문·구성 점검·참고 번역 대조를 사용할 수 있습니다. 기본 점검은 단어·표현 포함 여부이며 의미나 문법의 정오 판정이 아닙니다. AI 키가 설정되면 같은 화면에서 AI 답변 교정·꼬리 질문·번역 피드백을 사용합니다. 기존 PRACTICE_API_BASE_URL 연결은 영작 생성·채점에만 적용됩니다.

면접 답변과 번역은 개인 학습 데이터로 보관하며 실행 로그에 원문을 넣지 않습니다. 회원은 기존 계정 저장소, 비회원은 HttpOnly 임시 쿠키에 연결된 로컬 SQLite 저장소를 사용합니다. 다른 브라우저에서는 비회원 기록을 열 수 없습니다. 가입 전 기록을 회원 계정으로 자동 이관하지 않습니다. AI를 사용할 때 입력한 답변·대화 또는 번역이 기존 AI 제공자에게 전송됩니다.

면접·번역 기록을 Supabase에 저장하려면 변경된 supabase/learning.sql을 적용해야 합니다. 기존 설정·보고서·로그에 더해 interview·translation 문서 종류를 허용합니다. 입력 길이 제한, 상태 버전 확인, 요청 번호 재사용으로 중복 답변·번역 저장을 막습니다.

## 학습 기능

- **영작 연습 조건**: 별도 설정 페이지 없이 영작 화면에서 주제·난이도를 고릅니다. 회원은 계정에, 비회원은 현재 브라우저에 선택값을 기억합니다. 챗봇으로 바꾼 조건도 같은 방식으로 유지합니다.
- **문법 검색**: 별도 페이지 없이 챗봇의 ‘3. 문법 뜻으로 찾기’에서 사용합니다. 학습 자료를 검색해 원문·점수와 근거를 넣은 질문을 보여 줍니다.
- **학습 보고서**: 영작·면접 답변·AWS 번역의 학습량과 코치가 저장한 구체적 교정 표현을 함께 집계합니다. 학습 유형별 활동량·교정 수는 차트로, 정답률은 실제 영작 기록만으로 표시합니다. 면접·번역은 정오 점수를 임의로 만들지 않습니다. AI가 없으면 ‘기본 집계 보고서’로 표시합니다.
- **승인 저장**: 검토 통과 후 미리 본 보고서만 승인·취소할 수 있습니다. 승인 전에 기록이 달라졌으면 새 보고서를 요청합니다. 같은 요청 번호나 중복 승인으로 기록을 늘리지 않습니다.
- **관리자 작업 현황**: 작업 상태·단계·외부 요청 횟수만 master 관리자 화면에서 확인합니다. 답안·원문은 노출하지 않습니다. Supabase Auth에서 관리자 한 계정의 `app_metadata.role`을 `master`로 지정하고, 필요하면 `MASTER_ACCOUNT_ID`로 UUID를 추가 제한합니다. 일반 회원 화면과 API는 작업 로그를 반환하지 않습니다.
- **기능 권한**: 로그인 계정은 기본적으로 회원 기능을 사용할 수 있습니다. 운영자가 `feature_permissions`에 `reports`, `grammar`, `review`, `ai_practice`의 `allowed=false`를 설정하면 해당 기능을 서버에서 차단합니다. 사용자는 자기 권한을 변경할 수 없습니다. 게스트 기본 연습은 별도 체험 경로입니다.
- **기록 초기화**: 학습 기록·진도·보고서·작업 로그·대기 복습을 지웁니다. 직접 저장한 목표·연습 설정은 유지합니다.

웹 요청은 Supabase 세션과 RLS를 사용합니다. 모델 사용 권한은 모델 호출 전에 검사합니다. 실행 로그에는 질문 원문·답안·비밀번호·토큰을 저장하지 않습니다. 학습 원본 답안과 승인된 교정 표현은 계정별 `drill_history` 및 `learning_documents`에 저장됩니다.

관리자 기능을 운영에 적용할 때는 `supabase/schema.sql`, `supabase/learning.sql`을 순서대로 적용하고 Supabase Auth에서 master 계정의 app metadata에 `role: master`를 설정한 뒤 다시 로그인합니다. `learning.sql`은 run 종류의 작업 메타데이터 조회만 master에 허용합니다.

## 로컬 개발과 검증

로컬에 AI 제공자 키가 없으면 `.env`의 `PRACTICE_API_BASE_URL`로 기존 운영 서버의 생성·채점 API만 사용할 수 있습니다. 로그인 시 현재 세션 토큰을 해당 서버에 전달하며, 채점 기록 저장은 운영 서버가 한 번만 수행합니다. 로컬에 키가 있으면 직접 호출을 우선합니다. 학습 설정·보고서·문법 검색은 기존 로컬 처리를 유지합니다.

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python embed.py --download
.venv/bin/python server.py
```

Docker 빌드에도 같은 공개 모델을 준비합니다. 첫 모델 다운로드와 임베딩 라이브러리 설치에 네트워크·디스크·메모리가 필요합니다. 제한된 호스팅에서는 자원 한도를 확인하세요. `SEARCH_BACKEND=lexical`은 명시적으로 선택하는 가벼운 대체 경로이며 임베딩 실습으로 판정하지 않습니다.

운영 DB에 새 표를 만들기 전 로컬에서 새 메타데이터 기능만 시험하려면 `LEARNING_STORE=sqlite .venv/bin/python server.py`를 사용합니다. 실제 로그인과 기존 학습 원본은 여전히 Supabase를 사용하고, 새 설정·보고서·실행 로그만 비공개 `data/learning.db`에 둡니다. Docker에는 `LEARNING_STORE=sqlite`를 환경 변수로 지정할 수 있습니다. 여러 서버 인스턴스에서 파일을 공유하는 구성은 지원하지 않습니다.

```bash
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'
node tests/auth_errors.test.js
node tests/chatbot_training.test.js
node tests/training_commands.test.js
node tests/expansion.test.js
.venv/bin/python -m playwright install --with-deps chromium
# 별도 터미널: 실제 계정 없이 격리된 테스트 서버 실행
.venv/bin/python tests/browser_server.py
.venv/bin/python tests/learning.browser.py
.venv/bin/python tests/modes.browser.py
```

브라우저 테스트는 가상 계정·기록 및 모델 대역을 사용하며, 실제 임베딩 검색·HTTP 핸들러·SQLite 저장을 거칩니다. 운영 계정 로그인이나 유료 모델 호출 성공을 뜻하지 않습니다.

`.github/workflows/checks.yml`은 PR 및 main 변경 시 Python·JavaScript·격리 PostgreSQL RLS·브라우저 검사를 실행합니다. GitHub의 main 필수 검사에 `Learning checks / checks`를 지정하고, 호스팅의 운영 배포 브랜치와 자동 배포 여부는 별도로 확인해야 합니다. 워크플로 파일을 작성한 것만으로 원격 설정이 바뀌지는 않습니다.

수업 요구사항 대응과 남은 별도 실습은 `SESSION_04_COMPARISON.md`에 정리했습니다.
