# 수업 01~06 요구사항과 현재 프로젝트

기준: https://polytech.narnia-lab.com/session-01.html 부터 session-06.html.
판정은 현재 작업 파일과 로컬 검증 기준이다. 운영 DB·원격 CI·배포 완료를 뜻하지 않는다.

| 회차 | 수업 요구 | 영작 앱 대응 | 근거·검증 |
|---|---|---|---|
| 01 | 소개·웹 기능·Python 메뉴·공개 배포 구성 | 기존 영작 화면·CLI·Docker·Render 구성 유지 | index.html, main.py, Dockerfile |
| 02 | FAQ 규칙·대화 기억·SQLite 사용 기록 | 터미널 FAQ·chat·usage 유지 | bot.py, main.py |
| 03 | 같은 로컬 모델·코사인 검색·원문 상위 결과·RAG 질문 | 임베딩과 키워드 혼합 검색, 메뉴 3, 근거 표시 문법 질문 | search.py, embed.py, compare.py, tests/test_search.py, 브라우저 |
| 04 | 사용자 설정·RLS·서버 권한 | 목표·주제·난이도 저장, 회원 기능별 운영자 차단 | learning_service.py, supabase/learning.sql, 격리 DB RLS 검사 |
| 04 | 허용·차단·실패·호출 횟수·운영 기록 | 계정별 작업 상태와 단계·외부 요청 횟수 | 학습 분석 화면, A/B 서비스·브라우저 검사 |
| 04 | 실행 번호 누락·중복 검사·자동 테스트 | valid_run_ids, 원본 ID 검사, PR 검사 워크플로 | tests/test_learning_service.py, checks.yml |
| 05 | 자연어 도구·되묻기·문의 분리·결과 분기 | 기존 훈련 명령에 보고서·설정 도구 추가 | training_commands.py, chatbot.js, 기존 명령 테스트 |
| 05 | LangGraph·승인 대기·같은 작업 재개 | 복습 계획의 interrupt/resume, 소유자·TTL·영구 체크포인트 | review_graph.py, tests/test_review_persistence.py |
| 05 | 승인 후보와 확정 기록·중복 방지 | 보고서 미리보기→승인, 요청 번호 및 조건부 상태 전환 | learning_service.py, 브라우저 승인 검사 |
| 06 | 기존 기록→집계→작성→검토 | 최근 학습 기록 Python 집계, AI 또는 표시된 규칙 초안, 원본 재조회 검증 | report-rules.md, learning_service.py |
| 06 | 보고서·최근 실행·근거 함께 표시 | 마지막 성공 보고서, 최신 실행 로그, 원본 학습 행 열기 | learning.js, history.js, 브라우저 |
| 06 | 자료 없음·조회 실패·잘못된 숫자·이전 결과 보존 | 세 경우를 나누고 미검증 초안 저장 차단 | 서비스·브라우저 테스트 |

## 별도 작업 또는 선택 실습

- WSL·실행형 AI 설치/로그인 이력은 저장소로 증명하지 않는다.
- 프로젝트 밖 ask-once/answer.md 체험은 이번 앱 기능 구현 범위에 포함하지 않는다.
- CrewAI 경기 예제, PDF 로더·청킹은 별도 실습이다. 현재 앱 보고서는 기존 Python 코드로 같은 집계·작성·검토 책임을 나눈다.
- 모델이 관찰을 받아 여러 도구를 연속 선택하는 범용 ReAct 루프는 구현하지 않았다. 현재는 단일 도구 선택과 정해진 결과 분기다.
- 웹 FAQ 대화 원문 저장, 2·3회차 캡처의 소개 페이지 재게시, 운영 로그 CSV 요약 파일 출력은 구현하지 않았다.
- GitHub 필수 검사와 Render 운영 배포 설정은 저장소 워크플로와 별개로 적용해야 한다.
- SQLite 복습 체크포인트는 동일 파일·단일 서버 기준이다. 서버 여러 대에 걸친 작업 공유나 컨테이너 폐기 후 복구에는 별도 영구 저장소가 필요하다.
- 신규 Supabase 스키마는 격리 PostgreSQL에서 검증했으며, 운영 프로젝트에는 아직 적용하지 않았다.
