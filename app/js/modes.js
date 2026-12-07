(() => {
  const $ = id => document.getElementById(id);
  if (!$('interviewStartForm')) return;
  const modes = ['writing', 'interview', 'aws-reading'];
  let epoch = 0, session = null, interviewBusy = false, translationBusy = false;
  let articles = [], selectedArticle = null, answerRequest = null, startRequest = null, translationRequest = null;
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
    if (modes.includes(hash)) window.activePracticeMode = hash;
    return window.activePracticeMode || 'writing';
  }
  window.renderPracticeMode = () => {
    const mode = routeMode(), supplemental = location.hash.startsWith('#learning-');
    for (const pane of document.querySelectorAll('[data-practice-mode]')) pane.hidden = supplemental || pane.dataset.practiceMode !== mode;
    for (const link of document.querySelectorAll('[data-mode-link]')) link.setAttribute('aria-current', link.dataset.modeLink === mode ? 'page' : 'false');
    document.querySelector('.mode-overview').hidden = supplemental;
    document.querySelector('.practice-modes').hidden = supplemental;
    for (const section of document.querySelectorAll('main > .project-intro, main > .architecture')) section.hidden = supplemental || mode !== 'writing';
  };
  window.setPracticeMode = mode => {
    if (!modes.includes(mode)) return;
    window.activePracticeMode = mode;
    location.hash = mode;
    window.renderPracticeMode();
    window.dispatchEvent(new CustomEvent('practicemodechange', {detail: mode}));
  };
  window.activePracticeMode = modes.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'writing';
  for (const link of document.querySelectorAll('[data-mode-link]')) link.addEventListener('click', event => {event.preventDefault(); window.setPracticeMode(link.dataset.modeLink);});
  window.addEventListener('hashchange', () => {
    window.renderPracticeMode();
    window.dispatchEvent(new CustomEvent('practicemodechange', {detail: routeMode()}));
  });
  window.addEventListener('learningviewchange', window.renderPracticeMode);
  window.renderPracticeMode();

  async function api(path, body) {
    let response;
    try {
      response = await window.apiFetch(`/api/practice/${path}`, body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    } catch { throw new Error('서버에 연결하지 못했습니다. 입력은 유지했으니 다시 시도해 주세요.'); }
    let data;
    try { data = await response.json(); }
    catch { throw new Error('서버 응답을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    if (!response.ok) throw new Error(data.error || '연습을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    return data;
  }
  function setInterviewBusy(busy) {
    interviewBusy = busy;
    for (const id of ['btnStartInterview', 'btnAnswerInterview', 'btnFinishInterview', 'btnRetryInterview', 'interviewAnswer', 'interviewScenario', 'interviewLength']) $(id).disabled = busy;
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
    $('interviewTranscript').replaceChildren();
    $('interviewSummaryBody').replaceChildren();
    if (!session) {
      $('interviewProgress').textContent = '';
      $('interviewCurrent').hidden = $('interviewSummary').hidden = true;
      return;
    }
    $('interviewScenario').value = session.scenario;
    $('interviewLength').value = String(session.limit);
    $('interviewProgress').textContent = `${session.title} · ${session.turns.length}/${session.limit}개 답변 완료`;
    for (const [index, turn] of session.turns.entries()) {
      const card = node($('interviewTranscript'), 'article', undefined, 'interview-turn');
      node(card, 'h4', `질문 ${index + 1}`);
      node(card, 'p', turn.question, 'interview-question').lang = 'en';
      node(card, 'span', '내 답변', 'answer-label');
      node(card, 'p', turn.answer, 'candidate-answer').lang = 'en';
      feedbackCard(card, turn);
    }
    $('interviewCurrent').hidden = session.status !== 'active';
    $('interviewSummary').hidden = session.status !== 'completed';
    if (session.status === 'active') {
      $('interviewQuestion').textContent = `Q${session.turns.length + 1}. ${session.question}`;
      $('interviewMessage').textContent = session.turns.length ? '앞선 답변에 이어지는 질문입니다. 내 경험을 구체적으로 설명해 보세요.' : session.goal;
    } else if (session.status === 'processing') {
      $('interviewMessage').textContent = '이전 답변을 처리 중입니다. 잠시 후 최근 면접에서 다시 열어 주세요.';
    } else {
      $('interviewMessage').textContent = '면접을 마쳤습니다. 내 답변과 피드백을 함께 돌아보세요.';
      node($('interviewSummaryBody'), 'p', `${session.turns.length}개 질문에 답했습니다. 각 질문의 내 답변과 피드백을 위에서 다시 확인할 수 있어요.`);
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
    $('interviewMessage').textContent = '면접 질문을 준비하고 있습니다…';
    try {
      const data = await api('interview/start', {scenario: $('interviewScenario').value, limit: Number($('interviewLength').value), request_id: startRequest});
      if (generation !== epoch) return;
      session = data.session; startRequest = answerRequest = null;
      $('interviewAnswer').value = '';
      renderInterview(); await loadHistory(); $('interviewAnswer').focus();
    } catch (error) { if (generation === epoch) $('interviewMessage').textContent = error.message; }
    finally { if (generation === epoch) setInterviewBusy(false); }
  }
  $('interviewStartForm').addEventListener('submit', event => {event.preventDefault(); startInterview();});
  $('interviewScenario').addEventListener('change', () => {startRequest = null;});
  $('interviewLength').addEventListener('change', () => {startRequest = null;});
  $('btnRetryInterview').addEventListener('click', startInterview);
  $('interviewAnswer').addEventListener('input', () => {answerRequest = null;});
  $('interviewAnswerForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!session || interviewBusy) return;
    const answer = $('interviewAnswer').value.trim();
    if (!answer) return;
    const generation = epoch;
    answerRequest ||= crypto.randomUUID();
    setInterviewBusy(true); $('interviewMessage').textContent = '답변을 확인하고 다음 질문을 준비하고 있습니다…';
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
    try {
      const data = await api('interview/finish', {id: session.id, revision: session.revision});
      if (generation !== epoch) return;
      session = data.session; renderInterview(); await loadHistory();
    } catch (error) { if (generation === epoch) $('interviewMessage').textContent = error.message; }
    finally { if (generation === epoch) setInterviewBusy(false); }
  });
  function articleButtons() {
    $('awsArticleList').replaceChildren();
    for (const article of articles.filter(item => $('awsCategory').value === 'all' || item.category === $('awsCategory').value)) {
      const button = node($('awsArticleList'), 'button', article.title, 'article-button');
      button.type = 'button'; button.setAttribute('aria-pressed', String(selectedArticle?.id === article.id));
      button.addEventListener('click', () => selectArticle(article));
    }
  }
  function selectArticle(article) {
    if (translationBusy) return;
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
    $('awsAttribution').textContent = `${article.source_version || 'AWS 공식 문서'}\n© ${article.attribution || 'Amazon Web Services'}\n${article.content_changes || '학습용 발췌'} · ${article.license || ''}`;
    $('awsLicenseLink').href = article.license_url || article.url;
    $('awsExcerpt').textContent = article.excerpt;
    $('awsTerms').replaceChildren();
    for (const term of article.terms) {node($('awsTerms'), 'dt', term.term); node($('awsTerms'), 'dd', term.meaning);}
    $('awsReadingFocus').textContent = article.focus;
    $('awsTranslation').value = drafts.get(article.id) || '';
    $('awsTranslationResult').replaceChildren(); $('awsTranslationResult').hidden = true;
    $('awsMessage').textContent = '원문을 읽고 직접 번역해 보세요. 참고 번역은 제출 후 열립니다.';
    articleButtons();
  }
  function renderTranslation(result) {
    const box = $('awsTranslationResult'); box.replaceChildren(); box.hidden = false;
    node(box, 'h4', '내 번역과 비교하기');
    node(box, 'span', result.mode === 'ai' ? 'AI 번역 피드백' : '참고 번역 대조', 'mode-badge');
    node(box, 'p', result.feedback);
    for (const correction of (result.corrections || []).slice(0, 3)) {
      if (correction?.expression && correction?.suggested) node(box, 'p', `${correction.expression} → ${correction.suggested}${correction.reason ? ` · ${correction.reason}` : ''}`, 'practice-correction');
    }
    node(box, 'h4', '참고 번역'); node(box, 'p', result.reference, 'reference-translation');
    node(box, 'h4', '핵심 용어 다시 보기');
    const list = node(box, 'ul');
    for (const term of result.notes) node(list, 'li', `${term.term} · ${term.meaning} — ${term.found ? '관련 표현 발견' : '내 번역에서 의미를 옮겼는지 확인'}`);
  }
  $('awsCategory').addEventListener('change', articleButtons);
  $('awsTranslation').addEventListener('input', () => {translationRequest = null;});
  $('awsTranslationForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!selectedArticle || translationBusy) return;
    const translation = $('awsTranslation').value.trim();
    if (!translation) return;
    const generation = epoch;
    translationRequest ||= crypto.randomUUID();
    translationBusy = true; $('btnCompareTranslation').disabled = $('btnNextAwsArticle').disabled = $('awsTranslation').disabled = true;
    $('awsMessage').textContent = '원문과 번역을 비교하고 있습니다…';
    try {
      const data = await api('translation', {article_id: selectedArticle.id, translation, request_id: translationRequest});
      if (generation !== epoch) return;
      renderTranslation(data.result); translationRequest = null;
      $('awsMessage').textContent = '번역을 기록했습니다. 참고 표현과 비교하거나 다른 표현으로 다시 번역해 보세요.';
      await loadHistory();
    } catch (error) { if (generation === epoch) $('awsMessage').textContent = error.message; }
    finally { if (generation === epoch) {translationBusy = false; $('btnCompareTranslation').disabled = $('btnNextAwsArticle').disabled = $('awsTranslation').disabled = false;} }
  });
  $('btnNextAwsArticle').addEventListener('click', () => {
    const visible = articles.filter(item => $('awsCategory').value === 'all' || item.category === $('awsCategory').value);
    const index = visible.findIndex(item => item.id === selectedArticle?.id);
    if (visible.length) selectArticle(visible[(index + 1) % visible.length]);
  });
  let historyRequest = 0;
  async function loadHistory() {
    const generation = epoch, request = ++historyRequest;
    try {
      const history = await api('history');
      if (generation !== epoch || request !== historyRequest) return;
      $('interviewHistory').replaceChildren(); $('translationHistory').replaceChildren();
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
          } catch (error) { if (generation === epoch) $('interviewMessage').textContent = error.message; }
          finally { if (generation === epoch) setInterviewBusy(false); }
        });
      }
      if (!history.translations.length) node($('translationHistory'), 'p', '아직 번역 기록이 없습니다.');
      for (const record of history.translations) {
        const details = node($('translationHistory'), 'details', undefined, 'translation-history-item');
        node(details, 'summary', record.title);
        node(details, 'small', formatDate(record.created_at));
        node(details, 'p', `내 번역: ${record.translation}`);
        for (const correction of (record.corrections || []).slice(0, 3)) {
          if (correction?.expression && correction?.suggested) node(details, 'p', `${correction.expression} → ${correction.suggested}${correction.reason ? ` · ${correction.reason}` : ''}`, 'practice-correction');
        }
        node(details, 'p', `참고 번역: ${record.reference}`);
      }
    } catch (error) { if (generation === epoch) $('interviewMessage').textContent = error.message; }
  }
  async function bootstrap() {
    const generation = epoch;
    try {
      const catalog = await api('catalog');
      if (generation !== epoch) return;
      articles = catalog.articles;
      if (articles.length) selectArticle(articles[0]);
      await loadHistory();
    } catch (error) {
      if (generation !== epoch) return;
      $('awsMessage').textContent = error.message;
      const retry = node($('awsMessage'), 'button', '자료 다시 불러오기', 'drill-pill-btn');
      retry.type = 'button'; retry.addEventListener('click', bootstrap);
    }
  }
  window.addEventListener('authchange', () => {
    epoch++; session = null; selectedArticle = null; answerRequest = startRequest = translationRequest = null; drafts.clear();
    $('interviewAnswer').value = $('awsTranslation').value = '';
    $('interviewHistory').replaceChildren(); $('translationHistory').replaceChildren();
    $('awsTranslationResult').replaceChildren(); $('awsTranslationResult').hidden = true;
    $('interviewMessage').textContent = '면접 상황과 질문 수를 고르고 시작하세요.';
    translationBusy = false; setInterviewBusy(false);
    $('btnCompareTranslation').disabled = $('btnNextAwsArticle').disabled = $('awsTranslation').disabled = false;
    if (!localStorage.getItem('jwt') && location.hash.startsWith('#learning-')) window.setPracticeMode('writing');
    renderInterview(); bootstrap(); window.renderPracticeMode();
  });
  window.addEventListener('learninghistoryreset', () => {session = null; renderInterview(); loadHistory();});
  bootstrap();
})();
