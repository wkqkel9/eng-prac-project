# 현재 구현 상태

- 메인 기능은 영작(#writing), 면접 상황 시뮬레이션(#interview), AWS 공식 글 읽고 번역(#aws-reading) 세 가지다. 보조 화면인 학습 기록·분석은 로그인 후 연다. 별도 학습 설정 페이지는 없고 주제·난이도는 영작 화면에서 선택한다. 별도 문법 질문 페이지는 없고 챗봇의 메뉴 3에서 문법 검색을 사용한다.
- practice_modes.py·app/js/modes.js가 면접 3/5질문·꼬리 질문·종료·재개와 AWS 원문/용어/번역 비교를 담당한다.
- 키 없는 기본 면접관과 참고 번역 대조를 제공하며, AI 피드백과 명확히 구분한다. AWS 발췌 6개는 data/aws_reading.json의 공식 URL과 확인일로 추적한다.
- 새 면접·번역 데이터는 interview·translation 문서 종류로 소유자 저장소에 보관한다. 비회원은 HttpOnly 임시 쿠키로 격리한 로컬 SQLite를 사용한다. 공개 로그에 개인 답변을 남기지 않는다.
- main.py와 bot.py의 터미널 메뉴·FAQ·SQLite 대화 기록 동작을 유지한다. 웹 FAQ는 규칙 응답을 사용하며 개인 대화 원문을 새 실행 로그에 기록하지 않는다.
- search.py는 로컬 임베딩 코사인 유사도와 BM25를 혼합한다. 터미널 메뉴 3은 원문 3개·점수·RAG 질문만 출력한다. 웹 문법 검색은 챗봇 메뉴 3의 /api/search를 사용한다.
- learning_service.py는 계정별 설정, 영작·면접·AWS 번역 집계, 원본 재검증, 보고서 승인·취소, 중복 요청 방지를 담당한다. 보고서 차트는 유형별 활동·교정 표현 수와 영작 정답률을 표시한다.
- 관리자 화면의 작업 상태는 `MASTER_ACCOUNT_ID`와 Supabase Auth `app_metadata.role=master`가 맞는 계정만 본다. SQL RLS로 run 종류 메타데이터만 master에 추가 허용하며, 답안·번역 원문은 관리자 API에서 반환하지 않는다.
- 기본 저장소는 Supabase learning_documents·feature_permissions다. 운영 반영 전에 supabase/learning.sql 적용이 필요하다. 명시적인 로컬 모드는 LEARNING_STORE=sqlite다.
- report-rules.md는 보고서 작성 시 읽는 기준이며, 수치 검증은 Python 코드에서 강제한다.
- review_graph.py의 SQLite LangGraph 체크포인트와 소유자 확인으로 승인 대기를 같은 저장소의 서버 재시작 후 15분 안에 재개한다.
- Docker는 공개 임베딩 모델을 빌드에 포함하고 data 디렉터리를 볼륨으로 유지한다. .env·모델·개인 DB는 Git에서 제외하며 개인 DB는 이미지 빌드에서도 제외한다.
- tests/browser_server.py는 실제 서비스에서 가져오지 않는 격리 테스트 전용 서버다. 운영에 테스트 계정 우회 경로를 넣지 않는다.
- 기존 로그인 오류 처리 수정은 그대로 유지한다. Git 커밋·푸시·운영 DB 반영·배포는 아직 하지 않았다.
