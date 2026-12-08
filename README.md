# typing

영작, 영어 면접 상황 시뮬레이션, AWS 공식 글 읽기·번역을 연습하는 영어 학습 Agent입니다.

## 구조

```text
index.html          영작 훈련 · 서비스 소개 · 동작 구조
app/js/writing.js   메인 영작 훈련 스크립트
app/js/chatbot.js   웹 챗봇 UI (로컬/Docker 백엔드 연동)
ai_chat.py         Narnia ChatGPT CLI를 통한 영어 질문·교정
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
  bash bin/compose_with_env.sh up --build
  ```
  아래 비공개 설정 파일에 필요한 AI·Supabase 값을 입력합니다. 첫 빌드에서 공개 임베딩 모델을 이미지 안에 준비합니다. 실행 후 브라우저에서 [http://127.0.0.1:8000](http://127.0.0.1:8000)으로 접속합니다.

- **터미널 CLI로 실행**:
  ```bash
  python3 main.py
  ```
  메뉴 `2`에서는 FAQ 대화를, 메뉴 `3`에서는 문법 자료의 뜻 검색을 실행할 수 있습니다.

### 여러 작업 폴더·PC에서 비공개 설정 공유

프로젝트 밖에 설정 파일 한 벌을 두고 `python3 server.py`, 웹앱 Compose, AWS 모니터에서 함께 씁니다. 같은 PC에서 작업 폴더만 바꾼다면 `${XDG_CONFIG_HOME:-$HOME/.config}/polytech-agent/.env`에 두면 됩니다. 여러 PC를 오가면 비밀번호 관리자나 암호화된 개인 동기화 폴더에 설정 파일을 보관하고, 각 PC에서 읽을 수 있는 경로를 지정합니다.

```bash
export POLYTECH_ENV_FILE="$HOME/경로/폴리텍.env"
bash bin/compose_with_env.sh config --quiet
bash bin/compose_with_env.sh up --build
# Docker 없이 웹앱 실행 시: python3 server.py
# AWS 자동화 실행 시: bash bin/start_aws_monitor.sh
```

기존 `.env` 또는 `.env.example`을 출발점으로 쓰고, 파일 읽기 권한을 본인 계정으로 제한합니다. 파일에서는 줄마다 `KEY=value`를 쓰고 주석은 별도 줄에 둡니다. `$`처럼 해석될 수 있는 문자를 값에 그대로 넣으려면 작은따옴표로 감쌉니다. 이미 내보낸 환경변수가 우선하며, 파일은 `POLYTECH_ENV_FILE` → 기본 공통 경로 → 프로젝트의 기존 `.env` 순으로 한 개를 고릅니다. 명시한 파일을 찾지 못하면 시작을 멈추고 오류를 표시합니다. Git에는 `.env.example`만 공유합니다.

## 3회차 · 뜻으로 찾기

`data/grammar_guide.txt`를 로컬 다국어 임베딩으로 비교합니다. 코사인 유사도와 BM25 키워드 점수를 함께 사용해 정확한 문법 명칭도 반영하고, 가까운 원문 세 줄과 혼합 점수를 보여 줍니다. 이어서 찾은 원문을 포함한 답변용 질문을 출력하며 모델 API는 호출하지 않습니다.

## AI 학습 도우미

소개 화면(`/#intro`)의 **예시 문장 교정받기**를 누르면 기본 교정이 바로 열리고, ChatGPT CLI에 예시 문장의 추가 해설을 요청합니다. **이 표현 다시 쓰기**에서 내 문장과 예시 답안을 비교할 수 있습니다. 이 연습의 답안 비교는 브라우저에서 처리합니다.

자유 질문은 챗봇의 **AI에게 영어 질문**을 이용합니다. 브라우저는 같은 서버의 `POST /chat`으로 질문과 최근 대화를 보내고, 서버는 Narnia 환경의 `chatgpt-cli`에 질문을 전달합니다. 기존 FAQ는 챗봇의 **FAQ 대화**에서 이용할 수 있습니다.

Narnia 실행 환경에서는 `chatgpt-cli --check`로 연결 상태를 확인하고, 영문 교정 질문을 보내 실제 답변이 오는지 확인합니다. CLI가 설치되지 않았거나 답변 인증이 연결되지 않은 실행 환경에서는 AI 질문 화면이 오류를 안내합니다.

01~08회차 대응, 시연 순서와 검증 결과는 [구현 점검 및 고도화 리포트](PBL_01_08_REVIEW.md)에 정리했습니다.

## Supabase 로그인과 학습 동기화

로컬과 배포 모두 로그인한 사용자의 영작 기록·표현 복습 진도·내부 CEFR 레벨을 Supabase에 저장합니다.

챗봇에 “내가 약한 표현 연습시켜 줘”라고 하면 최근 학습 기록에서 복습할 표현과 이유를 보여 줍니다. “시작”이라고 답하면 해당 표현의 새 문제 3개를 풀고 결과를 확인할 수 있습니다. 대기 중인 추천은 15분 동안 유지됩니다. `data/review.db`의 SQLite 체크포인트로 같은 파일을 유지한 서버 재시작 후에도 재개할 수 있습니다. 컨테이너 교체 시에는 data 볼륨이 필요합니다.

Supabase SQL Editor에서 `supabase/schema.sql`, `supabase/learning.sql` 순서로 적용합니다. 운영 DB 적용과 앱 배포는 별도 작업이며 현재 코드 수정만으로 적용되지 않습니다. RLS는 `auth.uid()`와 `user_id`가 같은 행만 읽고 쓰게 하므로, 다른 사용자의 학습 기록은 접근할 수 없습니다. AI API 키는 서버 환경 변수에만 둡니다.

## 세 가지 주요 연습

1. **영작** (`#writing`): 기존 한글 상황→영어 작성→교정→다음 문제 흐름과 60초 타이머를 유지합니다.
2. **면접 상황 시뮬레이션** (`#interview`): 일반 영어·AWS 데이터센터 운영·경험/협업 상황, 3개 또는 5개 질문을 선택합니다. 답변의 장애·협업·성과 표현에 따라 꼬리 질문이 달라집니다. 기록을 다시 열어 이어 하거나 종료 후 답변과 피드백을 돌아볼 수 있습니다. 실제 AWS 채용 절차나 채용 평가를 재현하지 않습니다.
3. **AWS 글 읽고 번역하기** (`#aws-reading`). 로컬 AWS 모니터를 연결하면 관리자가 고른 오늘의 AWS News Blog 글을 연습합니다. 모니터 없이 실행할 때는 AWS 공개 EC2·S3·IAM·VPC·CloudWatch·공동 책임 모델 발췌문과 참고 번역·용어를 제공합니다. 기본 자료의 출처와 이용 조건은 `data/aws_reading.json`과 `data/aws_reading_LICENSE.txt`에 기록되어 있습니다.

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

로컬에 AI 제공자 키가 없으면 비공개 설정 파일의 `PRACTICE_API_BASE_URL`로 기존 운영 서버의 생성·채점 API만 사용할 수 있습니다. 로그인 시 현재 세션 토큰을 해당 서버에 전달하며, 채점 기록 저장은 운영 서버가 한 번만 수행합니다. 로컬에 키가 있으면 직접 호출을 우선합니다. 학습 설정·보고서·문법 검색은 기존 로컬 처리를 유지합니다.

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python embed.py --download
.venv/bin/python server.py
```

Docker 빌드에도 같은 공개 모델을 준비합니다. 첫 모델 다운로드와 임베딩 라이브러리 설치에 네트워크·디스크·메모리가 필요합니다. 제한된 호스팅에서는 자원 한도를 확인하세요. `SEARCH_BACKEND=lexical`은 명시적으로 선택하는 가벼운 대체 경로이며 임베딩 실습으로 판정하지 않습니다.

운영 DB에 새 표를 만들기 전 로컬에서 새 메타데이터 기능만 시험하려면 `LEARNING_STORE=sqlite .venv/bin/python server.py`를 사용합니다. 실제 로그인과 기존 학습 원본은 여전히 Supabase를 사용하고, 새 설정·보고서·실행 로그만 비공개 `data/learning.db`에 둡니다. Docker에는 `LEARNING_STORE=sqlite`를 환경 변수로 지정할 수 있습니다. 여러 서버 인스턴스에서 파일을 공유하는 구성은 지원하지 않습니다.

### MCP와 n8n을 연결할 위치

- **MCP에서 학습 분석 읽기.** AI에게 “이번에 어떤 표현을 복습할까?”라고 물으면, 읽기 전용 도구가 로그인한 사용자의 `GET /api/learning/dashboard`를 호출합니다. `overview`의 교정 표현과 근거 기록 ID를 근거로 답하고, 저장된 요약은 `report`에서 확인할 수 있습니다.
- **n8n에서 학습 요약을 정기적으로 준비하기.** 예를 들어 매주 월요일에 대시보드를 읽어 학습 기록이 있고 검토 대기 중인 초안이 없으면 `POST /api/learning/report`에 `request_id`(UUID)와 `auto_approve: false`를 보냅니다. 초안은 `pending`, 처리 결과는 `latest_report_run`에서 확인합니다. 같은 예약 건을 재시도할 때는 같은 UUID를 사용합니다.
- 두 흐름 모두 해당 계정의 인증이 필요합니다. 관리자 운영 리포트는 관리자 권한이 확인되는 별도 경로입니다. 이 절은 학습 보고서 연동 설계입니다. 구현된 AWS 원문 점검 MCP와 n8n 워크플로는 아래에서 확인할 수 있습니다.

### AWS 번역 원문 자동 점검 (PBL 07·08)

[PBL 07회 MCP](https://polytech.narnia-lab.com/session-07.html)와 [PBL 08회 n8n](https://polytech.narnia-lab.com/session-08.html)의 트랙 A를 AWS 번역 자료에 적용합니다.

- **07회 · 읽기 전용 MCP.** `list_aws_reading_sources`는 수업에 사용하는 AWS 공식 링크를 보여줍니다. `inspect_aws_reading_sources`는 등록된 URL의 본문을 가져와 발췌문 일치 여부, 본문 비교용 해시, 수집 오류를 반환합니다. MCP 클라이언트에 Streamable HTTP 주소 `http://127.0.0.1:8808/mcp`를 연결해 두 도구를 직접 호출할 수 있습니다.
- **08회 · n8n 자동 점검.** `Schedule Trigger`가 매일 오전 9시(한국 시간)에 `MCP Client`를 실행합니다. 워크플로는 결과를 로컬 우편함에 보낸 뒤 `IF` 노드에서 새 카드 생성 여부를 분기합니다. `수동 실행`으로 즉시 점검할 수도 있습니다.
- **로컬 우편함.** 첫 점검은 저장된 발췌문을 대조하고 이후에는 직전 정상 수집 본문과 비교합니다. 함께 발견한 문제는 카드 한 장에 묶습니다. 같은 오류가 이어질 때는 중복 카드가 생기지 않으며, 카드에 조치 한 줄을 적고 닫을 수 있습니다. 하루 주기에 1시간의 여유를 두어 마지막 점검에서 25시간이 지나면 `점검 멈춤`이 표시됩니다.

WSL에서 Docker와 Docker Compose가 실행 중일 때 프로젝트 루트에서 시작합니다.

```bash
# 최초 1회 · n8n에 자격 증명과 워크플로를 가져오고 게시
bash bin/start_aws_monitor.sh --install

# 이후 실행 · 저장한 n8n 설정과 우편함을 이어서 사용
bash bin/start_aws_monitor.sh
```

- [AWS 원문 점검 우편함](http://127.0.0.1:8808/)에서 마지막 점검과 알림 카드를 확인합니다. [n8n 워크플로](http://127.0.0.1:5678/workflow/AwsReadingWatch8)는 n8n의 최초 소유자 설정 또는 로그인 후 편집할 수 있습니다.
- Docker와 두 서비스가 실행 중일 때 예약이 작동합니다. 중지하려면 `bash bin/compose_with_env.sh -f automation/compose.yml stop`을 실행합니다. 우편함 상태와 n8n 설정은 Docker 볼륨에 보관됩니다.
- 워크플로 원본은 `automation/aws-reading.n8n.json`입니다. 로컬 우편함의 점검 결과 저장에는 n8n에 등록된 헤더 자격 증명을 사용합니다.

**AWS 번역 후보 검토.** 매일 오전 7시(한국 시간)에 n8n이 읽기 전용 MCP 도구 `collect_aws_review_candidates`를 호출해 AWS News Blog RSS의 최근 글 7개를 가져옵니다. Discord 연동을 켜면 봇이 기존 검토 채널의 메시지 한 건에 제목, 짧은 영어 요약, 원문 링크가 담긴 카드 7개를 보냅니다. 실패한 발송이나 수정은 다음 예약 실행에서 다시 시도합니다.

채널을 볼 수 있는 서버 멤버는 별도 역할 없이 **바꿀 글 선택**에서 교체할 글 1~6개를 고르거나, **전체 재요청**으로 7개를 다시 받을 수 있습니다. 재요청할 때는 RSS의 최근 글 중 해당 목록에 이미 보여준 글을 제외합니다. 후보가 부족하면 남은 개수를 안내하고 기존 목록을 유지합니다. **반영할 글 선택**을 누르면 모든 글이 기본으로 선택됩니다. 뺄 글을 해제하고 **제출**을 누르면 선택한 글만 그 날짜의 번역 목록에 저장합니다. 제출 전에는 목록이 대기 상태로 남습니다. 이전에 발송한 5개 목록도 같은 방식으로 검토할 수 있습니다. 검토 완료 여부는 Discord 메시지에서 확인할 수 있습니다.

1. 기존 Discord 검토 알림을 받던 채널에서 **채널 ID 복사**를 선택합니다. 이 메뉴는 Discord **고급 → 개발자 모드**를 켜면 표시됩니다.
2. 검토용 [Discord 봇을 서버에 추가](https://docs.discord.com/developers/quick-start/overview)하고 기존 검토 채널에서 봇에 **채널 보기**, **메시지 보내기**, **링크 첨부** 권한을 부여합니다. 봇은 Gateway로 검토 응답을 받으므로 Discord 개발자 설정의 **Interactions Endpoint URL**은 비워 둡니다. 기존 n8n 웹후크 자격 증명은 기존 알림을 위해 보관할 수 있습니다.
3. 비공개 설정 파일의 `AWS_REVIEW_DISCORD_CHANNEL_ID`에 기존 채널 ID를, `AWS_REVIEW_DISCORD_BOT_TOKEN`에 봇 토큰을 설정하고 `bash bin/start_aws_monitor.sh --install`로 새 워크플로를 반영합니다. Discord 검토는 설정 후 새로 수집한 목록에 적용됩니다.
4. 일반 채널 멤버로 일부와 전체를 각각 재요청하고, 다른 글이 들어오는지 확인합니다. **반영할 글 선택**에서 일부 글을 해제하고 제출한 뒤 프로젝트의 **오늘의 번역 글**에 선택한 글만 표시되는지 확인합니다. 동시에 여러 요청이 들어오면 먼저 저장된 목록만 처리되고 나머지 요청은 최신 목록에서 다시 선택하도록 안내합니다.

후보를 검토하고 제출하려면 Discord 봇 설정이 필요합니다. 웹에서 검토하던 시기의 [Discord 웹후크 알림 워크플로](http://127.0.0.1:5678/workflow/AwsReviewDiscord)가 활성화되어 있다면 n8n에서 비활성화할 수 있습니다.

**AWS 글 읽고 번역하기**에서 오늘 공개된 글을 골라 RSS 소개문을 번역합니다. 성공적으로 제출한 글은 계정이나 체험 브라우저의 번역 기록을 바탕으로 **✓ 완료**가 표시됩니다. AI 피드백을 사용할 수 있으면 참고 번역도 제공됩니다.

로컬 앱 서버(`server.py`)와 AWS 모니터가 같은 WSL 환경에서 실행되어야 합니다. `AWS_MONITOR_STATE_DIR`을 지정하면 두 프로세스가 같은 모니터 키 경로를 사용합니다. 모니터 키와 n8n 실행 상태는 각 PC에 둡니다.


### 변경 범위만 빠르게 확인하기

가상 학습 기록과 관리자 실행 기록으로 직접 확인하려면 아래 명령을 실행하고 [로컬 미리보기](http://127.0.0.1:8765/demo)를 엽니다. **학습자 화면**에서는 요약을 바로 확인하고, **관리자 화면**에서는 최근 7일과 직전 7일의 실패 비교, 근거 실행 기록, 미리보기 및 승인을 확인할 수 있습니다.

```bash
python3 tests/browser_server.py --demo
```

학습 요약이나 운영 보고서의 Python 로직을 바꿨다면 관련 테스트부터 실행합니다.

```bash
.venv/bin/python -m unittest discover -s tests -p 'test_learning_service.py'
.venv/bin/python -m unittest discover -s tests -p 'test_practice_backend.py'
```

버튼이나 화면 흐름까지 바꿨다면 이미 준비된 브라우저에서 보고서 경로만 확인합니다. 가상 계정으로 학습 요약 자동 저장, 원본 링크와 관리자 미리보기·승인을 한 번씩 실행합니다. 모델 다운로드 없이 실행할 수 있습니다.

```bash
# 터미널 1
.venv/bin/python tests/browser_server.py
# 터미널 2
.venv/bin/python tests/learning.browser.py --reports-only
```

### 전체 검증

공통 기능이나 권한·저장 구조를 바꿨다면 영향 범위에 맞춰 아래 검증을 사용합니다. PR의 전체 검증은 기존 워크플로가 실행합니다.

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
