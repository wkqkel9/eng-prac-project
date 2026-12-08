// ── auth ──────────────────────────────────────────────────────────
let authToken = localStorage.getItem('jwt') || null;
let authRefreshToken = localStorage.getItem('refresh_token') || null;

const authBox     = document.getElementById('authBox');
const authForm    = document.getElementById('authForm');
const authTitle   = document.getElementById('authTitle');
const authEyebrow = document.getElementById('authEyebrow');
const authSubmit  = document.getElementById('authSubmit');
const authMsg     = document.getElementById('authMsg');
const authUsernameEl = document.getElementById('authUsername');
const toggleAuth  = document.getElementById('toggleAuth');
const authBtn     = document.getElementById('authBtn');
const authClose   = document.getElementById('authClose');

let authMode = 'login'; // 'login' | 'signup'

function showAuth(show = true) {
  if (!authBox) return;
  if (show && !authBox.open) authBox.showModal();
  if (!show && authBox.open) authBox.close();
}

function setAuthMode(mode) {
  authMode = mode;
  const isSignup = mode === 'signup';
  if (authTitle)   authTitle.textContent   = isSignup ? '회원가입' : '로그인';
  if (authEyebrow) authEyebrow.textContent  = isSignup ? 'Sign up'  : 'Sign in';
  if (authSubmit)  authSubmit.textContent   = isSignup ? '회원가입' : '로그인';
  const passwordInput = document.getElementById('authPwd');
  if (passwordInput) {
    passwordInput.autocomplete = isSignup ? 'new-password' : 'current-password';
    passwordInput.minLength = isSignup ? 6 : 1;
    passwordInput.placeholder = isSignup ? '비밀번호 (6자 이상)' : '비밀번호';
  }
  if (toggleAuth)  toggleAuth.textContent   = isSignup ? '이미 계정이 있어요 → 로그인' : '회원가입';
  if (authMsg)     authMsg.textContent      = '';
}
setAuthMode('login');

function updateAuthBtn() {
  if (!authBtn) return;
  if (authToken) {
    authBtn.textContent = '로그아웃';
    authBtn.onclick = async () => {
      await fetch('/api/logout', { method: 'POST', headers: authToken ? {Authorization: `Bearer ${authToken}`} : {} }).catch(() => {});
      localStorage.removeItem('jwt');
      localStorage.removeItem('refresh_token');
      authToken = null;
      authRefreshToken = null;
      updateAuthBtn();
    };
  } else {
    authBtn.textContent = '로그인';
    authBtn.onclick = () => { setAuthMode('login'); showAuth(true); };
  }
  window.dispatchEvent(new Event('authchange'));
}
updateAuthBtn();

toggleAuth?.addEventListener('click', e => {
  e.preventDefault();
  setAuthMode(authMode === 'login' ? 'signup' : 'login');
});
authClose?.addEventListener('click', () => showAuth(false));
authBox?.addEventListener('click', event => {
  if (event.target !== authBox) return;
  const bounds = authBox.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX >= bounds.right ||
      event.clientY < bounds.top || event.clientY >= bounds.bottom) showAuth(false);
});

class AuthRequestError extends Error {}

async function readAuthResponse(response) {
  const unavailable = '로그인 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.';
  if (response.status >= 500) throw new AuthRequestError(unavailable);
  if (response.status === 429) throw new AuthRequestError('요청이 너무 많습니다. 잠시 기다린 뒤 다시 시도해 주세요.');
  let data;
  try { data = await response.json(); }
  catch { throw new AuthRequestError('로그인 응답을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new AuthRequestError('로그인 응답을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (!response.ok) throw new AuthRequestError(data.error || '아이디와 비밀번호를 확인해 주세요.');
  return data;
}

authForm?.addEventListener('submit', async event => {
  event.preventDefault();
  if (authSubmit.disabled) return;
  const username = authUsernameEl?.value.trim();
  const passwordInput = document.getElementById('authPwd');
  const pwd = passwordInput?.value;
  if (!username || !pwd) {
    if (authMsg) authMsg.textContent = '아이디와 비밀번호를 입력하세요.';
    (username ? passwordInput : authUsernameEl)?.focus();
    return;
  }

  const isSignup = authMode === 'signup';
  const url = isSignup ? '/api/signup' : '/api/login';
  const body = { username, pwd };

  authSubmit.disabled = true;
  if (authMsg) authMsg.textContent = '처리 중입니다…';
  try {
    const res  = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await readAuthResponse(res);
    if (!isSignup && (!data.token || !data.refresh_token)) {
      throw new AuthRequestError('로그인 응답을 확인하지 못했습니다. 다시 시도해 주세요.');
    }

    if (isSignup) {
      if (data.session?.access_token) {
        authToken = data.session.access_token;
        authRefreshToken = data.session.refresh_token;
        localStorage.setItem('jwt', authToken);
        if (authRefreshToken) localStorage.setItem('refresh_token', authRefreshToken);
        showAuth(false); updateAuthBtn();
        if (document.body.dataset.protectedFeature) guardPractice(document.body.dataset.protectedFeature);
        document.querySelectorAll('[data-practice-gate]').forEach(gate => guardPractice(gate.dataset.practiceGate, gate.id));
      } else {
        setAuthMode('login');
        if (authMsg) authMsg.textContent = data.message || '가입했습니다. 이메일 인증이 필요하면 메일을 확인한 뒤 로그인하세요.';
      }
    } else {
      authToken = data.token;
      authRefreshToken = data.refresh_token;
      localStorage.setItem('jwt', authToken);
      if (authRefreshToken) localStorage.setItem('refresh_token', authRefreshToken);
      showAuth(false);
      updateAuthBtn();
      if (document.body.dataset.protectedFeature) guardPractice(document.body.dataset.protectedFeature);
      document.querySelectorAll('[data-practice-gate]').forEach(gate => guardPractice(gate.dataset.practiceGate, gate.id));
    }
  } catch (e) {
    if (authMsg) authMsg.textContent = e instanceof AuthRequestError ? e.message : '서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.';
  } finally {
    authSubmit.disabled = false;
  }
});

// ── api helper ────────────────────────────────────────────────────
async function apiFetch(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
  let response = await fetch(url, { ...opts, headers });
  if (response.status === 401 && authRefreshToken && url !== '/api/refresh') {
    const refreshed = await fetch('/api/refresh', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({refresh_token:authRefreshToken})});
    if (refreshed.ok) {
      const session = await readAuthResponse(refreshed);
      if (!session.token || !session.refresh_token) throw new AuthRequestError('세션을 갱신하지 못했습니다. 다시 로그인해 주세요.');
      authToken = session.token; authRefreshToken = session.refresh_token;
      localStorage.setItem('jwt', authToken); localStorage.setItem('refresh_token', authRefreshToken);
      headers.Authorization = `Bearer ${authToken}`;
      response = await fetch(url, { ...opts, headers });
    } else if (refreshed.status === 400 || refreshed.status === 401) {
      authToken = null; authRefreshToken = null;
      localStorage.removeItem('jwt'); localStorage.removeItem('refresh_token');
      updateAuthBtn();
    }
  }
  return response;
}
window.apiFetch = apiFetch;

async function requestAiReply(message, history = []) {
  const response = await fetch('/chat', {
    method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({message, history}),
  });
  const data = await response.json().catch(() => null);
  const reply = typeof data?.reply === 'string' ? data.reply.trim() : '';
  if (!response.ok || !reply) {
    throw new Error(data?.error || 'AI 답변을 가져오지 못했어요. 다시 시도해 주세요.');
  }
  return reply;
}

// ── first correction and rewrite ───────────────────────────────────
(() => {
  const start = document.getElementById('introStartCorrection');
  const correction = document.getElementById('introCorrection');
  if (!start || !correction) return;

  const title = document.getElementById('introCorrectionTitle');
  const example = document.getElementById('introExampleSentence');
  const status = document.getElementById('introAiStatus');
  const replyPanel = document.getElementById('introAiReplyPanel');
  const replyText = document.getElementById('introAiReply');
  const retry = document.getElementById('introRetryAi');
  const rewrite = document.getElementById('introRewrite');
  const form = document.getElementById('introRewriteForm');
  const answer = document.getElementById('introRewriteAnswer');
  const comparison = document.getElementById('introAnswerComparison');
  const submitted = document.getElementById('introSubmittedAnswer');
  const comparisonStatus = document.getElementById('introComparisonStatus');

  async function loadExplanation() {
    retry.disabled = true;
    status.removeAttribute('data-error');
    status.textContent = 'ChatGPT CLI 학습 도우미가 해설을 준비하고 있어요…';
    try {
      replyText.textContent = await requestAiReply(
        `${example.textContent}에서 meet을 meeting으로 바꾸는 이유를 한국어로 짧게 설명하고, 같은 표현으로 영어 예문을 하나 들어 줘.`,
      );
      replyPanel.hidden = false;
      status.textContent = 'AI 해설이 준비됐어요.';
      retry.hidden = true;
    } catch {
      status.setAttribute('data-error', '');
      status.textContent = 'AI 학습 도우미에 연결할 수 없어요. 기본 해설을 보고 연습을 이어갈 수 있어요.';
      retry.hidden = false;
    } finally {
      retry.disabled = false;
    }
  }

  start.addEventListener('click', () => {
    const firstOpen = correction.hidden;
    correction.hidden = false;
    start.setAttribute('aria-expanded', 'true');
    const prefersReduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    correction.scrollIntoView?.({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'nearest' });
    title.focus();
    if (firstOpen) loadExplanation();
  });

  retry.addEventListener('click', () => {
    title.focus();
    loadExplanation();
  });

  rewrite.addEventListener('click', () => {
    form.hidden = false;
    rewrite.setAttribute('aria-expanded', 'true');
    answer.focus();
  });

  answer.addEventListener('input', () => {
    answer.setCustomValidity('');
    comparison.hidden = true;
    comparisonStatus.textContent = '';
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = answer.value.trim();
    if (!text) {
      answer.setCustomValidity('영어 문장을 입력해 주세요.');
      answer.reportValidity();
      return;
    }
    submitted.textContent = text;
    comparison.hidden = false;
    comparisonStatus.textContent = '내 문장과 예시 답안을 비교할 수 있어요.';
  });
})();

// ── interactive intro tab walkthrough ─────────────────────────────
(() => {
  const showcase = document.getElementById('introShowcase');
  const introMode = document.getElementById('introMode');
  if (!showcase || !introMode || typeof showcase.querySelectorAll !== 'function') return;

  const tabs = Array.from(showcase.querySelectorAll('[role="tab"][data-scene]'));
  const panels = Array.from(showcase.querySelectorAll('[role="tabpanel"][data-scene-panel]'));
  const windowEl = showcase.querySelector('.intro-window');
  const urlEl = document.getElementById('introWindowUrl');
  const liveLabel = document.getElementById('introLiveLabel');
  const counterEl = document.getElementById('introStepCounter');
  const prevBtn = document.getElementById('introPrevScene');
  const nextBtn = document.getElementById('introNextScene');
  const toggleBtn = document.getElementById('introTogglePlay');
  const openAssistantBtn = document.getElementById('introOpenAssistant');
  if (!tabs.length || !panels.length) return;

  const ROUTE_LABELS = {
    writing: '/ #writing',
    'aws-reading': '/ #aws-reading',
    interview: '/ #interview',
    assistant: '/ 학습 도우미',
  };
  const STEP_MS = 5200;
  const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  let currentIndex = 0;
  let userPaused = reducedMotion;
  let hoverPaused = false;
  let focusPaused = false;
  let timer = null;

  function isIntroVisible() {
    return !introMode.hidden && !document.hidden;
  }

  function isAutoPlaying() {
    return !userPaused && !hoverPaused && !focusPaused && isIntroVisible();
  }

  function syncPlayState() {
    const playing = isAutoPlaying();
    if (windowEl) windowEl.dataset.playing = String(playing);
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-pressed', String(userPaused));
      toggleBtn.textContent = userPaused ? '자동 재생' : '일시정지';
    }
    if (liveLabel) {
      liveLabel.textContent = userPaused ? '일시정지됨' : (playing ? '자동 둘러보기' : '살펴보는 중');
    }
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (playing) {
      timer = window.setTimeout(() => {
        showScene((currentIndex + 1) % tabs.length);
      }, STEP_MS);
    }
  }

  function showScene(index, { focusTab = false } = {}) {
    currentIndex = (index + tabs.length) % tabs.length;
    const activeScene = tabs[currentIndex].dataset.scene;

    tabs.forEach((tab, idx) => {
      const selected = idx === currentIndex;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const bar = tab.querySelector('.intro-tab-progress i');
      if (bar) {
        bar.style.animation = 'none';
        void bar.offsetWidth;
        bar.style.animation = '';
      }
      if (selected && focusTab) tab.focus();
    });

    panels.forEach(panel => {
      const visible = panel.dataset.scenePanel === activeScene;
      panel.hidden = !visible;
    });

    if (counterEl) counterEl.textContent = `${currentIndex + 1} / ${tabs.length}`;
    if (urlEl) {
      urlEl.textContent = 'typing.app ';
      const routeSpan = document.createElement('span');
      routeSpan.textContent = ROUTE_LABELS[activeScene] || '/ #intro';
      urlEl.append(routeSpan);
    }
    syncPlayState();
  }

  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => showScene(idx));
    tab.addEventListener('keydown', event => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        showScene(idx + 1, { focusTab: true });
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        showScene(idx - 1, { focusTab: true });
      } else if (event.key === 'Home') {
        event.preventDefault();
        showScene(0, { focusTab: true });
      } else if (event.key === 'End') {
        event.preventDefault();
        showScene(tabs.length - 1, { focusTab: true });
      }
    });
  });

  prevBtn?.addEventListener('click', () => showScene(currentIndex - 1));
  nextBtn?.addEventListener('click', () => showScene(currentIndex + 1));
  toggleBtn?.addEventListener('click', () => {
    userPaused = !userPaused;
    if (!userPaused) showScene(currentIndex);
    else syncPlayState();
  });

  openAssistantBtn?.addEventListener('click', () => {
    window.openLearningAssistant?.();
  });

  windowEl?.addEventListener('mouseenter', () => { hoverPaused = true; syncPlayState(); });
  windowEl?.addEventListener('mouseleave', () => { hoverPaused = false; syncPlayState(); });
  windowEl?.addEventListener('focusin', () => { focusPaused = true; syncPlayState(); });
  windowEl?.addEventListener('focusout', event => {
    if (!windowEl.contains(event.relatedTarget)) {
      focusPaused = false;
      syncPlayState();
    }
  });

  window.addEventListener('practicemodechange', syncPlayState);
  window.addEventListener('hashchange', syncPlayState);
  document.addEventListener('visibilitychange', syncPlayState);
  if (typeof MutationObserver === 'function') {
    new MutationObserver(syncPlayState).observe(introMode, { attributes: true, attributeFilter: ['hidden'] });
  }

  showScene(0);
})();

// ── chatbot ───────────────────────────────────────────────────────
(() => {
  'use strict';

  const fab     = document.querySelector('#chatFab');
  const panel   = document.querySelector('#chatPanel');
  const input   = document.querySelector('#chatInput');
  const log     = document.querySelector('#chatLog');
  const options = document.querySelector('#chatOptions');
  const form    = document.querySelector('#chatForm');
  const closeBtn = document.querySelector('#closeChat');
  const status = document.getElementById('chatStatus');

  if (!fab || !panel || !input || !log || !options || !form || !closeBtn) return;

  let mode = 'menu';
  let userName = '사용자';
  let busy = false;
  let pendingSettings = null;
  let aiHistory = [];
  let chatOpener = fab;

  function appendMessage(text, isUser = false) {
    const node = document.createElement('div');
    node.className = 'message' + (isUser ? ' user' : '');
    node.style.whiteSpace = 'pre-line';
    node.textContent = text;
    log.append(node);
    log.scrollTop = log.scrollHeight;
    return node;
  }

  function appendTypingBubble(label = 'AI 답변을 준비하고 있어요') {
    const node = document.createElement('div');
    node.className = 'message typing';
    node.dataset.typing = 'true';
    node.setAttribute('role', 'status');
    node.setAttribute('aria-label', label);
    for (let i = 0; i < 3; i += 1) {
      const dot = document.createElement('span');
      dot.className = 'typing-dot';
      dot.setAttribute('aria-hidden', 'true');
      node.appendChild(dot);
    }
    log.append(node);
    log.scrollTop = log.scrollHeight;
    return node;
  }

  function resolveTypingBubble(bubble, text) {
    if (bubble) {
      if (typeof bubble.remove === 'function') bubble.remove();
      else bubble.hidden = true;
    }
    if (text != null) return appendMessage(text);
    return null;
  }

  function setChatBusy(active) {
    busy = active;
    const controls = [input, ...form.querySelectorAll('button'), ...options.querySelectorAll('button')];
    controls.forEach(control => { control.disabled = active; });
    if (status) {
      status.hidden = true;
      status.textContent = '';
    }
    if (!active && !panel.hidden && !authBox?.open) input.focus();
  }

  function renderChoices(items) {
    options.replaceChildren();
    for (const item of items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.label;
      button.addEventListener('click', item.action);
      options.append(button);
    }
  }

  function showMenu(announce = true) {
    mode = 'menu';
    pendingSettings = null;
    input.placeholder = '영어 질문이나 연습 요청을 입력하세요';
    if (announce) appendMessage('안녕하세요! typing AI 학습 도우미입니다. 영어 질문, 연습 주제·난이도 변경, 문법 검색을 이용할 수 있어요. (AI 답변은 참고용이며, 질문과 최근 AI 대화는 ChatGPT CLI에 전달돼요.)');
    renderChoices([
      { label: 'AI에게 영어 질문', action: openAiChat },
      { label: '1. 프로젝트 소개',    action: () => selectMenu('1', '1. 프로젝트 소개') },
      { label: '2. FAQ 대화',         action: () => selectMenu('2', '2. FAQ 대화') },
      { label: '3. 문법 뜻으로 찾기', action: () => selectMenu('3', '3. 문법 뜻으로 찾기') },
    ]);
  }

  function openAiChat() {
    if (busy) { setOpen(true); return; }
    if (mode !== 'ai') appendMessage('영어 표현이나 예문을 물어보세요. 질문과 최근 대화는 답변을 위해 ChatGPT CLI에 전달돼요.');
    mode = 'ai';
    input.placeholder = '표현이나 내 영어 문장을 입력하세요';
    renderChoices([
      { label: '예시 문장 교정 받기', action: () => sendAiChat('I look forward to meet you.를 고치고, 그 이유를 쉽게 설명해 줘.') },
      { label: '‹ 메뉴로 돌아가기', action: () => showMenu() },
    ]);
    setOpen(true);
  }

  async function sendAiChat(message, opts = {}) {
    const { reuseTurn = false } = opts;
    let { typingBubble = null } = opts;
    if (!reuseTurn) {
      if (busy) return;
      appendMessage(message, true);
      typingBubble = appendTypingBubble('AI 답변을 준비하고 있어요');
      setChatBusy(true);
    } else if (!typingBubble) {
      typingBubble = appendTypingBubble('AI 답변을 준비하고 있어요');
    }
    const history = aiHistory;

    try {
      const reply = await requestAiReply(message, history);
      resolveTypingBubble(typingBubble, reply);
      aiHistory = [...history, {role: 'user', text: message}, {role: 'assistant', text: reply}].slice(-12);
    } catch (error) {
      const description = error instanceof TypeError ? '서버에 연결하지 못했어요. 다시 시도해 주세요.' : error.message;
      resolveTypingBubble(typingBubble, description);
      input.value = message;
    } finally {
      setChatBusy(false);
    }
  }

  async function selectMenu(choice, userLabel) {
    if (busy) return;
    pendingSettings = null;
    if (userLabel) appendMessage(userLabel, true);
    const typingBubble = appendTypingBubble('답변을 준비하고 있어요');
    setChatBusy(true);
    try {
      const res  = await apiFetch('/api/menu', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ choice }) });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          resolveTypingBubble(typingBubble, '로그인이 필요합니다.');
          setAuthMode('login'); showAuth(true);
        } else if (res.status === 403) {
          resolveTypingBubble(typingBubble, '권한이 없습니다. 관리자에게 문의하세요.');
        } else {
          resolveTypingBubble(typingBubble, data.error || '요청을 처리하지 못했습니다.');
        }
        return;
      }
      resolveTypingBubble(typingBubble, data.message);
      if (choice === '2') {
        mode = 'ask_name';
        input.placeholder = '이름 또는 별명 입력 (건너뛰기 가능)';
        renderChoices([
          { label: "건너뛰기 ('사용자'로 시작)", action: () => startChat('사용자', true) },
          { label: '‹ 메뉴로 돌아가기',          action: () => showMenu(true) },
        ]);
      } else if (choice === '3') {
        mode = 'search';
        input.placeholder = "문법 질문 입력 (끝내려면 '그만')";
        renderChoices([
          { label: '그만 (메뉴로)',                   action: () => sendSearch('그만') },
        ]);
      } else {
        showMenu(false);
      }
    } catch (err) {
      resolveTypingBubble(typingBubble, '서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setChatBusy(false);
    }
  }

  function startChat(name, fromButton = false) {
    userName = (name || '').trim() || '사용자';
    mode = 'chat';
    if (fromButton) appendMessage(`이름: ${userName}`, true);
    appendMessage(`영작 Agent 이용 방법을 물어보세요. (${userName}님)\n끝내려면 '그만'을 입력하세요.`);
    input.placeholder = "질문을 입력하세요 (끝내려면 '그만')";
    renderChoices([{ label: '그만 (메뉴로)', action: () => sendQuestion('그만') }]);
    input.focus();
  }

  async function sendQuestion(question, opts = {}) {
    const { reuseTurn = false } = opts;
    let { typingBubble = null } = opts;
    const trimmed = question.trim();
    if (!reuseTurn) {
      if (busy || !trimmed) return;
      appendMessage(trimmed, true);
      typingBubble = appendTypingBubble('답변을 준비하고 있어요');
      setChatBusy(true);
    } else if (!trimmed) {
      resolveTypingBubble(typingBubble, null);
      setChatBusy(false);
      return;
    } else if (!typingBubble) {
      typingBubble = appendTypingBubble('답변을 준비하고 있어요');
    }
    try {
      const res  = await apiFetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: trimmed, name: userName }) });
      const data = await res.json();
      if (!res.ok) { resolveTypingBubble(typingBubble, data.error || '답변을 가져오지 못했습니다.'); return; }
      if (data.ended) { resolveTypingBubble(typingBubble, data.answer); showMenu(true); }
      else             resolveTypingBubble(typingBubble, `typing: ${data.answer}`);
    } catch (err) {
      resolveTypingBubble(typingBubble, '서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally { setChatBusy(false); }
  }

  async function sendSearch(question) {
    if (busy) return;
    const trimmed = question.trim();
    if (!trimmed) return;
    appendMessage(trimmed, true);
    const typingBubble = appendTypingBubble('문법 자료를 찾고 있어요');
    setChatBusy(true);
    try {
      const res  = await apiFetch('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: trimmed }) });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) { resolveTypingBubble(typingBubble, '로그인이 필요합니다.'); setAuthMode('login'); showAuth(true); }
        else if (res.status === 403) resolveTypingBubble(typingBubble, '검색 권한이 없습니다. 관리자에게 문의하세요.');
        else resolveTypingBubble(typingBubble, data.error || '문법 자료를 검색하지 못했습니다.');
        return;
      }
      if (data.ended) { resolveTypingBubble(typingBubble, data.message); showMenu(true); return; }
      const resultText = data.results.map(item => `${item.rank}위 (${item.score.toFixed(3)}) · ${item.text}`).join('\n');
      resolveTypingBubble(typingBubble, `[가까운 문법 자료 3개]\n${resultText}\n\n--- AI에게 보낼 질문 ---\n${data.prompt}`);
    } catch (err) {
      resolveTypingBubble(typingBubble, '서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally { setChatBusy(false); }
  }

  function setOpen(open, opener) {
    if (open && (panel.hidden || opener)) chatOpener = opener || fab;
    panel.hidden = !open;
    fab.setAttribute('aria-expanded', String(open));
    (open ? input : chatOpener).focus();
  }
  window.openLearningAssistant = message => { if (message) appendMessage(message); setOpen(true); };
  for (const button of document.querySelectorAll('[data-open-settings-chat]')) {
    button.addEventListener('click', () => {
      if (!busy && !['menu', 'chat'].includes(mode)) showMenu(false);
      setOpen(true, button);
    });
  }

  async function sendTraining(text, typingBubble) {
    let handled = true;
    try {
      const response = await apiFetch('/api/training_command', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pendingSettings ? { text, pending: pendingSettings } : { text }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '요청을 처리하지 못했어요.');
      handled = Boolean(result.handled);
      if (handled) {
        if (result.action || Object.hasOwn(result, 'pending')) {
          pendingSettings = result.pending ?? null;
        }
        if (result.action) {
          resolveTypingBubble(typingBubble, window.applyTrainingCommand
            ? await window.applyTrainingCommand(result.action)
            : '연습 화면을 준비하는 중이에요. 잠시 후 다시 요청해 주세요.');
          const summary = result.action.finish_session && document.querySelector('#summaryModal');
          if (summary && !summary.hidden) {
            setOpen(false);
            document.querySelector('#btnCloseSummary')?.focus();
          }
        } else resolveTypingBubble(typingBubble, result.message);
      }
    } catch (error) {
      resolveTypingBubble(typingBubble, error.message || '서버에 연결하지 못했어요.');
      handled = true;
    }
    return handled;
  }

  fab.addEventListener('click', () => setOpen(panel.hidden));
  closeBtn.addEventListener('click', () => setOpen(false));
  window.addEventListener('authchange', () => { pendingSettings = null; });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !authBox?.open && !panel.hidden) setOpen(false);
  });

  input.addEventListener('input', () => {
    if (status && !status.hidden) {
      status.hidden = true;
      status.textContent = '';
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const value = input.value.trim();
    input.value = '';
    if (!value) {
      if (status) {
        status.textContent = '질문이나 연습 명령을 먼저 입력해 주세요.';
        status.hidden = false;
      }
      input.focus();
      return;
    }
    if (status) {
      status.hidden = true;
      status.textContent = '';
    }
    if (mode === 'ai') return sendAiChat(value);
    const reviewDecision = pendingSettings ? /^시작[.!]?$/ : /^(시작|취소)[.!]?$/;
    if (window.hasPendingReview?.() && reviewDecision.test(value)) {
      appendMessage(value, true);
      const typingBubble = appendTypingBubble('요청을 처리하고 있어요');
      setChatBusy(true);
      try {
        resolveTypingBubble(typingBubble, await window.applyTrainingCommand({
          review_decision: value.startsWith('시작') ? 'start' : 'cancel',
        }));
      } catch (error) {
        resolveTypingBubble(typingBubble, error?.message || '요청을 처리하지 못했어요.');
      } finally { setChatBusy(false); }
      return;
    }
    if (['menu', 'chat'].includes(mode) && !['1', '2', '3', '0', '그만'].includes(value)) {
      appendMessage(value, true);
      const typingBubble = appendTypingBubble('답변을 준비하고 있어요');
      setChatBusy(true);
      const handled = await sendTraining(value, typingBubble);
      if (handled) {
        setChatBusy(false);
        return;
      }
      if (mode === 'menu') return sendAiChat(value, { reuseTurn: true, typingBubble });
      if (mode === 'chat') return sendQuestion(value, { reuseTurn: true, typingBubble });
      resolveTypingBubble(typingBubble, null);
      setChatBusy(false);
      return;
    }
    if (mode === 'menu') {
      if (['1', '2', '3', '0'].includes(value)) return selectMenu(value, value);
      if (value === '그만') return selectMenu('0', value);
      return sendAiChat(value);
    }
    if (mode === 'ask_name') { if (value) appendMessage(value, true); startChat(value || '사용자', false); return; }
    if (mode === 'chat')     { if (value) sendQuestion(value); return; }
    if (mode === 'search')   { if (value) sendSearch(value); }
  });

  log.replaceChildren();
  showMenu(true);

  async function runCaptureDemo() {
    const params = new URLSearchParams(window.location.search);
    const capture = params.get('capture');
    if (!['search', 'faq'].includes(capture)) return;
    setOpen(true);
    if (capture === 'search') {
      await selectMenu('3', '3. 문법 뜻으로 찾기');
      await sendSearch('did 다음에 went를 써도 돼?');
      log.scrollTop = 210;
      return;
    }
    await selectMenu('2', '2. FAQ 대화');
    startChat('사용자', true);
    await sendQuestion('영작 시간은 몇 초야?');
    await sendQuestion('영작이랑 필사는 뭐가 달라?');
  }
  runCaptureDemo();
})();
