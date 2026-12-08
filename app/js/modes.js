(() => {
  const $ = id => document.getElementById(id);
  if (!$('interviewMode')) return;
  const modes = ['writing', 'aws-reading', 'interview', 'intro', 'architecture'];
  const SCENARIO_LABELS = {general: '일반 영어 면접', dco: 'AWS · 데이터센터 운영 면접', behavioral: '경험 · 협업 면접'};
  let epoch = 0, session = null, interviewBusy = false, translationBusy = false;
  let interviewScenario = 'general', interviewLength = 3, autoStartedInterview = false, awsCategory = 'all';
  let lastBubbleQuestion = '';
  let articles = [], archiveArticles = [], selectedArticle = null, answerRequest = null, startRequest = null, translationRequest = null;
  let dailyCatalog = null, completedArticles = new Set(), catalogRequest = 0, refreshAfterSubmit = false;
  const interviewAnswer = $('interviewAnswer');
  const interviewAnswerError = $('interviewAnswerError');
  const awsTranslation = $('awsTranslation');
  const awsTranslationError = $('awsTranslationError');

  function setInputError(input, status, message = '') {
    status.textContent = message;
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    } else {
      input.removeAttribute('aria-invalid');
    }
  }

  function renderInterviewSettings() {
    if ($('interviewSettings')) $('interviewSettings').textContent = `${SCENARIO_LABELS[interviewScenario] || interviewScenario} · ${interviewLength}개 질문`;
  }
  function visibleArticles() {
    return articles.filter(item => dailyCatalog || awsCategory === 'all' || item.category === awsCategory);
  }
  function renderAwsSettings() {
    const summary = $('awsSettings');
    const visible = visibleArticles();
    $('awsPickerTitle').textContent = dailyCatalog ? '오늘의 번역 글' : '번역할 글';
    if (dailyCatalog?.unavailable) summary.textContent = '오늘의 목록을 불러오지 못했습니다. 목록을 새로고침해 주세요.';
    else if (dailyCatalog && !dailyCatalog.published) summary.textContent = `${dailyCatalog.day} · 글 검토 결과를 기다리고 있어요.`;
    else if (dailyCatalog && !visible.length) summary.textContent = `${dailyCatalog.day} · 오늘 선정된 글이 없습니다.`;
    else if (visible.length) {
      const completed = visible.filter(article => completedArticles.has(article.id)).length;
      summary.textContent = `${dailyCatalog?.day || (awsCategory === 'all' ? '전체 분야' : awsCategory)} · ${visible.length}개 중 ${completed}개 완료`;
    } else summary.textContent = '';
  }
  const drafts = new Map();
  const formatDate = value => new Date(value).toLocaleString('ko-KR');
  function node(parent, tag, content, className) {
    const item = document.createElement(tag);
    if (content !== undefined) item.textContent = content;
    if (className) item.className = className;
    parent.append(item);
    return item;
  }
  function routeMode() {
    const hash = location.hash.slice(1);
    if (!hash) window.activePracticeMode = 'intro';
    else if (modes.includes(hash)) window.activePracticeMode = hash;
    return window.activePracticeMode || 'intro';
  }
  function maybeAutoStartInterview() {
    if (routeMode() === 'interview' && !location.hash.startsWith('#learning-') && !session && !interviewBusy && !autoStartedInterview) {
      autoStartedInterview = true;
      startInterview();
    }
  }
  window.renderPracticeMode = () => {
    const mode = routeMode(), supplemental = location.hash.startsWith('#learning-');
    for (const pane of document.querySelectorAll('[data-practice-mode]')) pane.hidden = supplemental || pane.dataset.practiceMode !== mode;
    for (const link of document.querySelectorAll('[data-mode-link]')) link.setAttribute('aria-current', !supplemental && link.dataset.modeLink === mode ? 'page' : 'false');
    const overview = document.querySelector('.mode-overview');
    if (overview) overview.hidden = supplemental;
    window.updateMobileHeaderLabel?.();
    maybeAutoStartInterview();
  };
  window.setPracticeMode = mode => {
    if (!modes.includes(mode)) return;
    window.activePracticeMode = mode;
    location.hash = mode;
    window.closeAppSidebar?.();
    window.renderPracticeMode();
    window.dispatchEvent(new CustomEvent('practicemodechange', {detail: mode}));
  };
  window.activePracticeMode = modes.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'intro';
  for (const link of document.querySelectorAll('[data-mode-link], [data-intro-mode]')) {
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      window.setPracticeMode(link.dataset.modeLink || link.dataset.introMode);
      window.scrollTo({top: 0, behavior: 'instant'});
    });
  }
  window.addEventListener('hashchange', () => {
    window.renderPracticeMode();
    window.dispatchEvent(new CustomEvent('practicemodechange', {detail: routeMode()}));
  });
  window.addEventListener('learningviewchange', window.renderPracticeMode);
  window.renderPracticeMode();

  async function api(path, body) {
    let response;
    try {
      response = await window.practiceFetch(`/api/practice/${path}`, body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    } catch { throw new Error('서버에 연결하지 못했습니다. 입력은 유지했으니 다시 시도해 주세요.'); }
    let data;
    try { data = await response.json(); }
    catch { throw new Error('서버 응답을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    if (!response.ok) throw new Error(data.error || '연습을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    return data;
  }
  function setBubble(badgeText, questionText, state) {
    if ($('interviewStage') && state) $('interviewStage').dataset.state = state;
    if ($('interviewSpeakerBadge')) $('interviewSpeakerBadge').textContent = badgeText;
    if ($('interviewQuestion')) $('interviewQuestion').textContent = questionText;
    const bubble = $('interviewBubble');
    if (bubble && questionText && questionText !== lastBubbleQuestion) {
      lastBubbleQuestion = questionText;
      bubble.classList.remove('is-updated');
      void bubble.offsetWidth;
      bubble.classList.add('is-updated');
    }
  }
  const AWS_SAMPLE_TRANSLATIONS = {
    ec2: 'Amazon EC2는 초기 하드웨어 투자 없이 클라우드에서 확장 가능한 컴퓨팅 용량을 제공해 애플리케이션을 더 빠르게 개발하고 배포할 수 있게 해 줍니다. 필요한 만큼 가상 서버를 시작하고 보안, 네트워크, 스토리지를 구성할 수 있습니다.',
    s3: 'Amazon S3는 뛰어난 확장성과 데이터 가용성, 보안 및 성능을 제공하는 객체 스토리지 서비스입니다. 다양한 규모의 고객이 웹사이트, 모바일 앱, 백업 및 데이터 레이크용 데이터를 안전하게 저장하고 보호할 수 있습니다.',
    iam: 'AWS IAM은 AWS 리소스에 대한 접근을 안전하게 제어할 수 있도록 돕는 서비스입니다. 사용자와 역할에 필요한 최소 권한만 부여해 리소스를 누가 어떻게 사용할지 세밀하게 관리할 수 있습니다.',
    vpc: 'Amazon VPC를 사용하면 직접 정의한 논리적으로 격리된 가상 네트워크 안에서 AWS 리소스를 실행할 수 있습니다. IP 주소 범위, 서브넷, 라우팅 테이블과 네트워크 게이트웨이를 직접 구성할 수 있습니다.',
    lambda: 'AWS Lambda는 서버를 직접 프로비저닝하거나 관리하지 않고 코드를 실행할 수 있는 서버리스 컴퓨팅 서비스입니다. 요청 수와 실행 시간에 따라 자동으로 확장되며 사용한 컴퓨팅 시간만큼만 비용을 지불합니다.',
    cloudwatch: 'Amazon CloudWatch는 AWS 리소스와 클라우드에서 실행되는 애플리케이션을 실시간으로 모니터링하는 서비스입니다. 지표와 로그를 수집해 이상 징후를 감지하고 자동으로 경보를 보낼 수 있습니다.',
  };
  const INTERVIEW_SAMPLE_ANSWERS = {
    general: [
      'Hi, I am a backend developer focusing on Python and cloud services. I am looking for a role where I can build reliable APIs and improve service performance with a collaborative team.',
      'In my recent project, our search API was slow under heavy traffic. I profiled the queries, added caching and indexing, and reduced average response time by 45 percent.',
      'I am excited about this role because I want to work on scalable production systems and learn stronger observability and deployment practices from the team.',
    ],
    dco: [
      'In a lab outage drill, a server rack lost network connectivity. I checked physical links and alarm logs first, isolated a faulty switch port, and followed the safety checklist before replacing the cable.',
      'I verified service recovery by checking health endpoints and monitoring error rates for 15 minutes, then escalated the hardware replacement ticket to the vendor team.',
      'I documented the root cause, timestamps, affected host IDs, and pending checks in the shift handoff log so the next engineer could follow up without guesswork.',
    ],
    behavioral: [
      'On a team project with a tight deadline, our frontend and backend schemas conflicted. I organized a short sync, wrote a shared JSON contract, and helped test the integration together so we shipped on time.',
      'I listened to each teammate’s constraints first and proposed a small compromise that reduced rework for everyone.',
      'I learned to align API contracts early and add automated checks so misunderstandings are caught before the final week.',
    ],
  };

  function sampleTranslationFor(article) {
    if (!article) return '';
    if (AWS_SAMPLE_TRANSLATIONS[article.id]) return AWS_SAMPLE_TRANSLATIONS[article.id];
    const terms = (article.terms || []).slice(0, 3).map(t => `${t.meaning}(${t.term})`).join(', ');
    return terms
      ? `이 AWS 공식 글은 ${article.title}에 대해 소개하며, ${terms} 등의 핵심 개념과 활용 방식을 설명합니다.`
      : `이 AWS 공식 글은 ${article.title}의 주요 업데이트와 클라우드 실무 활용 방법을 소개합니다.`;
  }

  function sampleInterviewAnswerFor(currentSession) {
    const scenarioKey = currentSession?.scenario && INTERVIEW_SAMPLE_ANSWERS[currentSession.scenario]
      ? currentSession.scenario
      : 'general';
    const bank = INTERVIEW_SAMPLE_ANSWERS[scenarioKey];
    const turnIdx = currentSession?.turns?.length || 0;
    return bank[turnIdx % bank.length];
  }

  function setInterviewBusy(busy) {
    interviewBusy = busy;
    if ($('interviewStage')) $('interviewStage').dataset.busy = busy ? 'true' : 'false';
    if (!busy && session?.status === 'active' && $('interviewSpeakerBadge')) {
      $('interviewSpeakerBadge').textContent = `Q${session.turns.length + 1} / ${session.limit}`;
    }
    for (const id of ['btnStartInterview', 'btnAnswerInterview', 'btnSampleInterviewAnswer', 'btnSwapInterview', 'btnFinishInterview', 'btnRetryInterview', 'interviewAnswer']) if ($(id)) $(id).disabled = busy;
  }
  function feedbackCard(parent, turn) {
    const feedback = node(parent, 'div', undefined, 'interview-feedback');
    node(feedback, 'span', turn.mode === 'ai' ? 'AI 피드백' : '답변 구성 점검', 'mode-badge');
    node(feedback, 'p', turn.feedback);
    for (const correction of (turn.corrections || []).slice(0, 3)) {
      if (correction?.expression && correction?.suggested) node(feedback, 'p', `${correction.expression} → ${correction.suggested}${correction.reason ? ` · ${correction.reason}` : ''}`, 'practice-correction');
    }
    if (turn.mode !== 'ai') {
      const checks = node(feedback, 'ul');
      for (const check of turn.checks) node(checks, 'li', `${check.observed ? '표현 발견' : '다시 살펴보기'} · ${check.label}${check.observed ? '' : ' — ' + check.hint}`);
    }
    if (turn.suggested_answer) {
      const details = node(feedback, 'details');
      node(details, 'summary', '내 답변을 다듬은 표현 보기');
      node(details, 'p', turn.suggested_answer).lang = 'en';
    }
  }
  function renderInterview() {
    setInputError(interviewAnswer, interviewAnswerError);
    $('interviewTranscript').replaceChildren();
    $('interviewSummaryBody').replaceChildren();
    if (!session) {
      $('interviewProgress').textContent = '';
      $('interviewCurrent').hidden = $('interviewSummary').hidden = true;
      if ($('interviewHistoryWrap')) $('interviewHistoryWrap').hidden = true;
      setBubble('준비 중', 'Preparing your interview question...', 'loading');
      return;
    }
    interviewScenario = session.scenario;
    interviewLength = Number(session.limit);
    renderInterviewSettings();
    $('interviewProgress').textContent = `${session.title} · ${session.turns.length}/${session.limit}개 답변 완료`;
    if ($('interviewHistoryWrap')) $('interviewHistoryWrap').hidden = !session.turns.length;
    for (const [index, turn] of session.turns.entries()) {
      const isLatest = index === session.turns.length - 1;
      const card = node($('interviewTranscript'), 'article', undefined, isLatest ? 'interview-turn is-latest' : 'interview-turn');
      card.id = `interview-turn-${index}`;
      const heading = node(card, 'div', undefined, 'interview-turn-head');
      node(heading, 'h4', `질문 ${index + 1}`);
      if (isLatest) node(heading, 'span', '방금 답변', 'interview-latest-tag');
      node(card, 'p', turn.question, 'interview-question').lang = 'en';
      node(card, 'span', '내 답변', 'answer-label');
      node(card, 'p', turn.answer, 'candidate-answer').lang = 'en';
      feedbackCard(card, turn);
    }
    $('interviewCurrent').hidden = session.status !== 'active';
    $('interviewSummary').hidden = session.status !== 'completed';
    if (session.status === 'active') {
      setBubble(`Q${session.turns.length + 1} / ${session.limit}`, `Q${session.turns.length + 1}. ${session.question}`, 'active');
      $('interviewMessage').textContent = session.turns.length ? '앞선 답변에 이어지는 질문입니다. 내 경험을 구체적으로 설명해 보세요.' : session.goal;
    } else if (session.status === 'processing') {
      setBubble('처리 중', 'Reviewing your previous answer...', 'processing');
      $('interviewMessage').textContent = '이전 답변을 처리 중입니다. 잠시 후 다시 확인해 주세요.';
    } else {
      setBubble('면접 완료', 'Thank you for your answers! Let’s review your interview below.', 'completed');
      $('interviewMessage').textContent = '면접을 마쳤습니다. 내 답변과 피드백을 함께 돌아보세요.';
      node($('interviewSummaryBody'), 'p', `${session.turns.length}개 질문에 답했습니다. 각 질문의 내 답변과 피드백을 아래에서 다시 확인할 수 있어요.`);
      const missed = [...new Set(session.turns.flatMap(turn => turn.mode === 'guided' ? turn.checks.filter(check => !check.observed).map(check => check.hint) : []))];
      for (const hint of missed) node($('interviewSummaryBody'), 'p', hint);
      if (session.turns.some(turn => turn.mode === 'guided')) node($('interviewSummaryBody'), 'p', '기본 면접관은 답변의 표현을 바탕으로 질문을 고릅니다. 구성 점검은 문법·의미의 정답 판정이 아닙니다.');
    }
  }
  async function startInterview() {
    if (interviewBusy) return;
    const generation = epoch;
    startRequest ||= crypto.randomUUID();
    setInterviewBusy(true);
    if (!session) setBubble('준비 중', 'Preparing your interview question...', 'loading');
    else if ($('interviewSpeakerBadge')) $('interviewSpeakerBadge').textContent = '새 면접 준비 중…';
    $('interviewMessage').textContent = '면접 질문을 준비하고 있습니다…';
    try {
      const data = await api('interview/start', {scenario: interviewScenario, limit: interviewLength, request_id: startRequest});
      if (generation !== epoch) return;
      session = data.session; startRequest = answerRequest = null;
      $('interviewAnswer').value = '';
      renderInterview(); await loadHistory(); $('interviewAnswer').focus();
    } catch (error) {
      if (generation === epoch) {
        if (!session) setBubble('안내', 'Unable to load the interview right now.', 'error');
        $('interviewMessage').textContent = error.message;
      }
    }
    finally { if (generation === epoch) setInterviewBusy(false); }
  }
  if ($('interviewStartForm')) $('interviewStartForm').addEventListener('submit', event => {event.preventDefault(); autoStartedInterview = true; startInterview();});
  $('btnRetryInterview').addEventListener('click', startInterview);
  if ($('btnSampleInterviewAnswer')) $('btnSampleInterviewAnswer').addEventListener('click', () => {
    if (!session || session.status !== 'active' || interviewBusy) return;
    interviewAnswer.value = sampleInterviewAnswerFor(session);
    answerRequest = null;
    setInputError(interviewAnswer, interviewAnswerError);
    interviewAnswer.focus();
    $('interviewMessage').textContent = '예시 답변이 입력됐어요 · 표현이나 수치를 바꿔 제출하면 꼬리 질문이 달라집니다.';
  });
  if ($('btnSwapInterview')) $('btnSwapInterview').addEventListener('click', () => {
    const keys = Object.keys(SCENARIO_LABELS);
    const idx = keys.indexOf(interviewScenario);
    interviewScenario = keys[(idx + 1) % keys.length];
    startRequest = null;
    renderInterviewSettings();
    autoStartedInterview = true;
    startInterview();
  });
  interviewAnswer.addEventListener('input', () => {
    answerRequest = null;
    setInputError(interviewAnswer, interviewAnswerError);
  });
  for (const input of [interviewAnswer, awsTranslation]) {
    input.addEventListener('keydown', event => {
      if (!event.isComposing && !event.repeat && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        input.form.requestSubmit();
      }
    });
  }
  $('interviewAnswerForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!session || interviewBusy) return;
    const answer = interviewAnswer.value.trim();
    if (!answer) {
      setInputError(interviewAnswer, interviewAnswerError, '영어 답변을 먼저 입력해 주세요.');
      return;
    }
    const generation = epoch;
    answerRequest ||= crypto.randomUUID();
    setInterviewBusy(true);
    if ($('interviewSpeakerBadge')) $('interviewSpeakerBadge').textContent = '생각 중…';
    $('interviewMessage').textContent = '답변을 확인하고 다음 질문을 준비하고 있습니다…';
    try {
      const data = await api('interview/answer', {id: session.id, revision: session.revision, answer, request_id: answerRequest});
      if (generation !== epoch) return;
      session = data.session; answerRequest = null; $('interviewAnswer').value = '';
      renderInterview(); await loadHistory();
      if (! $('interviewCurrent').hidden) $('interviewAnswer').focus();
    } catch (error) { if (generation === epoch) $('interviewMessage').textContent = error.message; }
    finally { if (generation === epoch) setInterviewBusy(false); }
  });
  $('btnFinishInterview').addEventListener('click', async () => {
    if (!session || interviewBusy) return;
    const generation = epoch;
    setInterviewBusy(true);
    if ($('interviewSpeakerBadge')) $('interviewSpeakerBadge').textContent = '정리 중…';
    $('interviewMessage').textContent = '면접 결과를 정리하고 있습니다…';
    try {
      const data = await api('interview/finish', {id: session.id, revision: session.revision});
      if (generation !== epoch) return;
      session = data.session; renderInterview(); await loadHistory();
    } catch (error) { if (generation === epoch) $('interviewMessage').textContent = error.message; }
    finally { if (generation === epoch) setInterviewBusy(false); }
  });
  function updateArticleButtons() {
    for (const button of $('awsArticleList').querySelectorAll('button')) {
      const id = button.dataset.articleId;
      button.disabled = translationBusy;
      button.setAttribute('aria-pressed', String(selectedArticle?.id === id));
      button.lastElementChild.hidden = !completedArticles.has(id);
    }
    renderAwsSettings();
  }
  function articleButtons() {
    const list = $('awsArticleList');
    const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.articleId : null;
    list.replaceChildren();
    for (const article of visibleArticles()) {
      const row = node(list, 'li');
      const button = node(row, 'button', undefined, 'article-button');
      button.type = 'button';
      button.dataset.articleId = article.id;
      node(button, 'span', article.title);
      node(button, 'span', '✓ 완료', 'aws-article-complete');
      button.addEventListener('click', () => selectArticle(article));
      if (article.id === focusedId) button.focus();
    }
    updateArticleButtons();
  }
  function setTranslationBusy(busy) {
    if (busy && $('awsArticleList').hasAttribute('aria-busy')) {
      ++catalogRequest;
      refreshAfterSubmit = true;
    }
    translationBusy = busy;
    $('btnCompareTranslation').disabled = $('awsTranslation').disabled = busy;
    if ($('btnSampleAwsTranslation')) $('btnSampleAwsTranslation').disabled = busy;
    updateArticleButtons();
  }
  function selectArticle(article) {
    if (translationBusy || selectedArticle?.id === article.id) return;
    if (selectedArticle) drafts.set(selectedArticle.id, $('awsTranslation').value);
    selectedArticle = article; translationRequest = null;
    $('awsReader').hidden = false;
    $('awsArticleTitle').textContent = article.title;
    const words = article.word_count || article.excerpt.trim().split(/\s+/).length;
    const paragraphs = article.excerpt.split(/\n\s*\n/).length;
    $('awsArticleMeta').textContent = `${article.category} · ${article.level} · ${words}단어 · ${paragraphs}문단`;
    $('awsSourceLink').href = article.source_archive_url || article.url;
    $('awsSourceLink').textContent = `${article.source_title} · AWS 공개 원문 ↗`;
    $('awsLatestSourceLink').href = article.url;
    $('awsLatestSourceLink').hidden = Boolean(article.daily);
    $('awsExcerptLabel').hidden = !article.daily;
    $('awsHints').hidden = !(article.terms.length || article.focus);
    $('awsLicenseLink').hidden = !article.license_url;
    $('awsAttribution').textContent = `${article.source_version || 'AWS 공식 문서'}\n© ${article.attribution || 'Amazon Web Services'}\n${article.content_changes || '학습용 발췌'} · ${article.license || ''}`;
    $('awsLicenseLink').href = article.license_url || article.url;
    $('awsExcerpt').textContent = article.excerpt;
    $('awsTerms').replaceChildren();
    for (const term of article.terms) {node($('awsTerms'), 'dt', term.term); node($('awsTerms'), 'dd', term.meaning);}
    $('awsReadingFocus').textContent = article.focus;
    awsTranslation.value = drafts.get(article.id) || '';
    setInputError(awsTranslation, awsTranslationError);
    $('awsTranslationResult').replaceChildren(); $('awsTranslationResult').hidden = true;
    $('awsMessage').textContent = article.daily
      ? '영어 소개문을 번역해 제출하면 목록에 완료 표시가 붙습니다.'
      : '원문을 읽고 직접 번역해 보세요. 참고 번역은 제출 후 열립니다.';
    updateArticleButtons();
  }
  function renderTranslation(result) {
    const box = $('awsTranslationResult'); box.replaceChildren(); box.hidden = false;
    node(box, 'h4', '내 번역과 비교하기');
    node(box, 'span', {ai: 'AI 번역 피드백', reference: '참고 번역 대조', saved: '제출 완료'}[result.mode] || '제출 완료', 'mode-badge');
    node(box, 'p', result.feedback);
    for (const correction of (result.corrections || []).slice(0, 3)) {
      if (correction?.expression && correction?.suggested) node(box, 'p', `${correction.expression} → ${correction.suggested}${correction.reason ? ` · ${correction.reason}` : ''}`, 'practice-correction');
    }
    if (result.reference) {
      node(box, 'h4', '참고 번역');
      node(box, 'p', result.reference, 'reference-translation');
    }
    if (result.notes.length) {
      node(box, 'h4', '핵심 용어 다시 보기');
      const list = node(box, 'ul');
      for (const term of result.notes) node(list, 'li', `${term.term} · ${term.meaning} — ${term.found ? '관련 표현 발견' : '내 번역에서 의미를 옮겼는지 확인'}`);
    }
  }
  renderInterviewSettings();
  renderAwsSettings();
  if ($('btnSampleAwsTranslation')) $('btnSampleAwsTranslation').addEventListener('click', () => {
    if (!selectedArticle || translationBusy) return;
    awsTranslation.value = sampleTranslationFor(selectedArticle);
    translationRequest = null;
    setInputError(awsTranslation, awsTranslationError);
    awsTranslation.focus();
    $('awsMessage').textContent = '예시 번역이 입력됐어요 · 문장을 직접 수정해 제출하면 AI 대조 결과가 달라집니다.';
  });
  awsTranslation.addEventListener('input', () => {
    translationRequest = null;
    setInputError(awsTranslation, awsTranslationError);
  });
  $('awsTranslationForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!selectedArticle || translationBusy) return;
    const translation = awsTranslation.value.trim();
    if (!translation) {
      setInputError(awsTranslation, awsTranslationError, '한국어 번역을 먼저 입력해 주세요.');
      return;
    }
    const generation = epoch;
    translationRequest ||= crypto.randomUUID();
    setTranslationBusy(true);
    $('awsMessage').textContent = '원문과 번역을 비교하고 있습니다…';
    try {
      const data = await api('translation', {article_id: selectedArticle.id, translation, request_id: translationRequest});
      if (generation !== epoch) return;
      completedArticles.add(data.result.article_id);
      updateArticleButtons();
      renderTranslation(data.result); translationRequest = null;
      $('awsMessage').textContent = '번역을 기록했습니다. 글 목록에서 완료 표시를 확인할 수 있어요.';
      await loadHistory();
    } catch (error) { if (generation === epoch) $('awsMessage').textContent = error.message; }
    finally {
      if (generation === epoch) {
        setTranslationBusy(false);
        if (refreshAfterSubmit) {
          refreshAfterSubmit = false;
          loadCatalog();
        }
      }
    }
  });
  let historyRequest = 0;
  async function loadHistory() {
    if (!$('interviewHistory') && !$('translationHistory')) return;
    const generation = epoch, request = ++historyRequest;
    try {
      const history = await api('history');
      if (generation !== epoch || request !== historyRequest) return;
      $('interviewHistory')?.replaceChildren(); $('translationHistory')?.replaceChildren();
      if (!history.interviews.length) node($('interviewHistory'), 'p', '아직 면접 기록이 없습니다.');
      for (const record of history.interviews) {
        const button = node($('interviewHistory'), 'button', `${record.title} · ${record.answered}/${record.limit} · ${record.status === 'completed' ? '완료' : '이어 하기'}`, 'activity-history-button');
        button.type = 'button';
        button.addEventListener('click', async () => {
          if (interviewBusy) return;
          setInterviewBusy(true);
          try {
            const data = await api(`interview?id=${encodeURIComponent(record.id)}`);
            if (generation !== epoch) return;
            session = data.session; answerRequest = null; $('interviewAnswer').value = ''; renderInterview();
            if (session.status === 'active') $('interviewAnswer').focus();
          } catch (error) { if (generation === epoch) $('interviewMessage').textContent = error.message; }
          finally { if (generation === epoch) setInterviewBusy(false); }
        });
      }
      if (!history.translations.length) node($('translationHistory'), 'p', '아직 번역 기록이 없습니다.');
      for (const record of history.translations) {
        const details = node($('translationHistory'), 'details', undefined, 'translation-history-item');
        details.id = `translation-record-${record.id}`;
        if (record.article_id) details.dataset.articleId = record.article_id;
        node(details, 'summary', record.title);
        node(details, 'small', formatDate(record.created_at));
        node(details, 'p', `내 번역: ${record.translation}`);
        for (const correction of (record.corrections || []).slice(0, 3)) {
          if (correction?.expression && correction?.suggested) node(details, 'p', `${correction.expression} → ${correction.suggested}${correction.reason ? ` · ${correction.reason}` : ''}`, 'practice-correction');
        }
        if (record.reference) node(details, 'p', `참고 번역: ${record.reference}`);
      }
    } catch (error) { if (generation === epoch) $('interviewMessage').textContent = error.message; }
  }
  async function loadCatalog() {
    if (translationBusy) {
      refreshAfterSubmit = true;
      return;
    }
    const generation = epoch, request = ++catalogRequest;
    const current = () => generation === epoch && request === catalogRequest;
    const refresh = $('btnRefreshAwsCatalog');
    refresh.disabled = true;
    $('awsArticleList').setAttribute('aria-busy', 'true');
    try {
      const catalog = await api('catalog');
      if (!current()) return;
      archiveArticles = catalog.articles;
      dailyCatalog = catalog.daily || null;
      articles = dailyCatalog ? dailyCatalog.articles : archiveArticles;
      completedArticles = new Set(catalog.completed_article_ids || []);
      if (selectedArticle && dailyCatalog && !dailyCatalog.unavailable && !articles.some(item => item.id === selectedArticle.id)) {
        drafts.set(selectedArticle.id, $('awsTranslation').value);
        selectedArticle = null;
        $('awsReader').hidden = true;
      }
      articleButtons();
      const visible = visibleArticles();
      if (!selectedArticle && visible.length) {
        selectArticle(visible[0]);
      } else if (!selectedArticle) {
        $('awsMessage').textContent = articles.length ? '목록에서 번역할 글을 선택해 주세요.' : '';
      }
    } catch (error) {
      if (current()) $('awsMessage').textContent = error.message;
    } finally {
      if (current()) {
        refresh.disabled = false;
        $('awsArticleList').removeAttribute('aria-busy');
      }
    }
  }
  async function bootstrap() {
    await Promise.all([loadCatalog(), loadHistory()]);
  }
  $('btnRefreshAwsCatalog').addEventListener('click', loadCatalog);
  let previouslyReading = location.hash === '#aws-reading';
  window.addEventListener('practicemodechange', () => {
    const reading = location.hash === '#aws-reading';
    if (reading && !previouslyReading) loadCatalog();
    previouslyReading = reading;
  });
  window.addEventListener('authchange', () => {
    epoch++; session = null; selectedArticle = null; autoStartedInterview = false; answerRequest = startRequest = translationRequest = null; drafts.clear();
    $('interviewAnswer').value = $('awsTranslation').value = '';
    $('interviewHistory')?.replaceChildren(); $('translationHistory')?.replaceChildren();
    $('awsTranslationResult').replaceChildren(); $('awsTranslationResult').hidden = true;
    $('interviewMessage').textContent = '면접을 준비하고 있습니다…';
    refreshAfterSubmit = false;
    completedArticles.clear();
    articles = [];
    $('awsReader').hidden = true;
    articleButtons();
    setTranslationBusy(false); setInterviewBusy(false);
    if (!localStorage.getItem('jwt') && location.hash.startsWith('#learning-')) window.setPracticeMode('writing');
    renderInterview(); bootstrap(); window.renderPracticeMode();
  });
  window.openPracticeSource = async sourceId => {
    const key = String(sourceId || '');
    if (key.startsWith('interview:')) {
      const [, sessionId, turnText] = key.split(':');
      if (!sessionId) return;
      window.setPracticeMode('interview');
      const generation = epoch;
      setInterviewBusy(true);
      try {
        const data = await api(`interview?id=${encodeURIComponent(sessionId)}`);
        if (generation !== epoch) return;
        session = data.session; answerRequest = null; $('interviewAnswer').value = '';
        renderInterview();
        const turnCard = $(`interview-turn-${Number(turnText)}`);
        if (turnCard) {
          turnCard.classList.add('source-highlight');
          turnCard.scrollIntoView({block: 'center', behavior: 'smooth'});
        } else {
          $('interviewMessage').textContent = '해당 면접 답변을 찾지 못했습니다. 최근 면접 기록을 확인해 주세요.';
        }
      } catch (error) {
        if (generation === epoch) $('interviewMessage').textContent = error.message;
      } finally {
        if (generation === epoch) setInterviewBusy(false);
      }
      return;
    }
    if (key.startsWith('translation:')) {
      const translationId = key.slice('translation:'.length);
      if (!translationId) return;
      window.setPracticeMode('aws-reading');
      if (!$(`translation-record-${translationId}`)) await loadHistory();
      const details = $(`translation-record-${translationId}`);
      if (details) {
        $('awsHistoryPanel').open = true;
        const article = articles.find(item => item.id === details.dataset.articleId);
        if (article) selectArticle(article);
        details.open = true;
        details.classList.add('source-highlight');
        details.scrollIntoView({block: 'center', behavior: 'smooth'});
      } else {
        $('awsMessage').textContent = '최근 번역 목록에서 이 기록을 찾지 못했습니다. 보고서의 기준 시각을 확인해 주세요.';
      }
    }
  };
  window.startPracticeFromMistake = async detail => {
    if (!detail) return false;
    if (detail.mode === 'interview') {
      if (detail.scenario && SCENARIO_LABELS[detail.scenario]) {
        interviewScenario = detail.scenario;
        startRequest = null;
        renderInterviewSettings();
      }
      autoStartedInterview = true;
      window.setPracticeMode('interview');
      $('interviewMode')?.scrollIntoView({behavior: 'smooth', block: 'start'});
      await startInterview();
      if (detail.expression) {
        $('interviewMessage').textContent = `오답노트에서 ‘${detail.expression}’ 표현을 다시 연습하러 왔어요. 바로 답변해 보세요.`;
      }
      return true;
    }
    if (detail.mode === 'translation') {
      window.setPracticeMode('aws-reading');
      if (!articles.length) await bootstrap();
      const sources = [...articles, ...archiveArticles];
      const article = sources.find(item => item.id === detail.article_id) || sources.find(item => item.title === detail.title);
      if (article) selectArticle(article);
      $('awsTranslation')?.focus();
      $('awsReadingMode')?.scrollIntoView({behavior: 'smooth', block: 'start'});
      $('awsMessage').textContent = detail.expression
        ? `오답노트에서 ‘${detail.expression}’ 용어를 다시 확인하러 왔어요. 원문을 다시 번역해 보세요.`
        : '선택한 AWS 문서를 다시 번역해 보세요.';
      return true;
    }
    return false;
  };
  window.applyInterviewCommand = async action => {
    let swapped = false;
    if (action.interview_scenario && SCENARIO_LABELS[action.interview_scenario]) {
      interviewScenario = action.interview_scenario;
      startRequest = null;
    } else if (action.next_question) {
      const keys = Object.keys(SCENARIO_LABELS);
      const idx = keys.indexOf(interviewScenario);
      interviewScenario = keys[(idx + 1) % keys.length];
      startRequest = null;
      swapped = true;
    }
    if (action.interview_length && [3, 5].includes(Number(action.interview_length))) {
      interviewLength = Number(action.interview_length);
      startRequest = null;
    }
    renderInterviewSettings();
    autoStartedInterview = true;
    window.setPracticeMode('interview');
    await startInterview();
    if (swapped) return `다른 면접 상황(‘${SCENARIO_LABELS[interviewScenario]}’)의 새 질문으로 바꿨어요.`;
    return `면접 설정을 ‘${SCENARIO_LABELS[interviewScenario]} · ${interviewLength}개 질문’으로 바꾸고 새 면접을 시작했어요.`;
  };
  window.applyReadingCommand = async action => {
    if (action.reading_category) {
      awsCategory = action.reading_category;
    }
    renderAwsSettings();
    window.setPracticeMode('aws-reading');
    if (!articles.length) await bootstrap();
    articleButtons();
    if (dailyCatalog) return '오늘의 AWS 번역 목록을 열었어요. 번역할 글을 선택해 주세요.';
    const visible = visibleArticles();
    if (action.next_question && visible.length > 1) {
      const curIdx = visible.findIndex(a => a.id === selectedArticle?.id);
      const nextArticle = visible[(curIdx + 1) % visible.length];
      selectArticle(nextArticle);
      return `다음 AWS 글(‘${nextArticle.title}’)로 바꿨어요.`;
    }
    if (visible.length) selectArticle(visible[0]);
    const label = awsCategory === 'all' ? '전체 분야' : awsCategory;
    return `AWS 읽기 분야를 ‘${label}’으로 바꿨어요.`;
  };
  window.addEventListener('learninghistoryreset', () => {
    session = null; autoStartedInterview = false; renderInterview(); bootstrap();
  });
  bootstrap();
})();
