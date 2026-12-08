(() => {
  'use strict';

  const lockScreen = document.getElementById('remoteLockScreen');
  const lockTitle = document.getElementById('lockTitle');
  const lockMessage = document.getElementById('lockMessage');
  const remoteApp = document.getElementById('remoteApp');

  const presencePill = document.getElementById('presencePill');
  const presenceText = document.getElementById('presenceText');
  const timerToggleBtn = document.getElementById('remoteTimerToggle');
  const timerResetBtn = document.getElementById('remoteTimerReset');
  const timerValue = document.getElementById('remoteTimerValue');

  const counterEl = document.getElementById('remoteCounter');
  const chapterEl = document.getElementById('remoteChapter');
  const durationEl = document.getElementById('remoteDuration');
  const titleEl = document.getElementById('remoteTitle');
  const nextPreviewEl = document.getElementById('remoteNextPreview');
  const jumpBar = document.getElementById('remoteJumpBar');

  const noteTextEl = document.getElementById('remoteNoteText');
  const fontSmallerBtn = document.getElementById('fontSmallerBtn');
  const fontLargerBtn = document.getElementById('fontLargerBtn');

  const replayBtn = document.getElementById('remoteReplayBtn');
  const zoomBtn = document.getElementById('remoteZoomBtn');
  const overviewBtn = document.getElementById('remoteOverviewBtn');

  const padEl = document.getElementById('remotePad');
  const prevBtn = document.getElementById('remotePrevBtn');
  const nextBtn = document.getElementById('remoteNextBtn');
  const toastEl = document.getElementById('remoteToast');

  const TOTAL_DEFAULT_SECONDS = 180;
  let remoteKey = '';
  let slidesMeta = [];
  let currentSlide = 0;
  let slideCount = 12;
  let lastSeq = -1;
  let presentersCount = 0;
  let connectionMode = 'connecting';

  let timerRunning = false;
  let timerRemaining = TOTAL_DEFAULT_SECONDS;
  let timerInterval = null;

  let syncStopped = false;
  let syncAbort = null;
  let toastTimer = null;
  let wakeLock = null;
  let noteFontScale = 1.04;

  let swipeStartX = null;
  let swipeStartY = null;

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatTime(sec) {
    const neg = sec < 0;
    const abs = Math.abs(sec);
    const m = String(Math.floor(abs / 60)).padStart(2, '0');
    const s = String(abs % 60).padStart(2, '0');
    return `${neg ? '-' : ''}${m}:${s}`;
  }

  function extractKeyFromUrl() {
    const hash = window.location.hash.replace(/^#/, '');
    if (hash) {
      const params = new URLSearchParams(hash);
      const fromHash = (params.get('k') || params.get('key') || '').trim();
      if (fromHash) return fromHash;
      if (!hash.includes('=') && hash.length >= 8) return hash.trim();
    }
    const query = new URLSearchParams(window.location.search);
    const fromQuery = (query.get('k') || query.get('key') || '').trim();
    if (fromQuery) {
      try {
        const cleanUrl = `${window.location.pathname}#k=${encodeURIComponent(fromQuery)}`;
        window.history.replaceState(null, '', cleanUrl);
      } catch (_err) {}
      return fromQuery;
    }
    return '';
  }

  function showLock(title, message) {
    remoteApp.hidden = true;
    lockScreen.hidden = false;
    lockTitle.textContent = title;
    lockMessage.textContent = message;
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 1500);
  }

  function haptic() {
    try {
      if (navigator.vibrate) navigator.vibrate(14);
    } catch (_err) {}
  }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => {
          wakeLock = null;
        });
      }
    } catch (_err) {}
  }

  function renderPresence() {
    presencePill.classList.remove('is-live', 'is-waiting', 'is-offline');
    if (connectionMode === 'offline') {
      presencePill.classList.add('is-offline');
      presenceText.textContent = '연결 재시도 중…';
    } else if (presentersCount > 0) {
      presencePill.classList.add('is-live');
      presenceText.textContent = `발표 화면 ${presentersCount}대 연결됨`;
    } else {
      presencePill.classList.add('is-waiting');
      presenceText.textContent = '발표 화면을 PC에서 열어 주세요';
    }
  }

  function renderTimer() {
    timerValue.textContent = formatTime(timerRemaining);
    timerToggleBtn.setAttribute('aria-pressed', timerRunning ? 'true' : 'false');
    timerToggleBtn.classList.toggle('is-warning', timerRemaining <= 30 && timerRemaining > 0);
    timerToggleBtn.classList.toggle('is-over', timerRemaining <= 0);
  }

  function syncTimerState(running, remaining) {
    if (typeof remaining === 'number') {
      timerRemaining = remaining;
    }
    const wantRunning = Boolean(running);
    if (wantRunning !== timerRunning) {
      if (timerInterval) {
        window.clearInterval(timerInterval);
        timerInterval = null;
      }
      timerRunning = wantRunning;
      if (timerRunning) {
        timerInterval = window.setInterval(() => {
          timerRemaining -= 1;
          renderTimer();
        }, 1000);
      }
    }
    renderTimer();
  }

  function buildJumpBar() {
    jumpBar.innerHTML = '';
    const total = Math.max(slideCount, slidesMeta.length || 12);
    for (let i = 0; i < total; i += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'jump-chip';
      btn.dataset.jumpIndex = String(i);
      btn.textContent = pad2(i + 1);
      btn.setAttribute('aria-label', `${i + 1}번 슬라이드로 이동`);
      btn.addEventListener('click', () => sendControl('goto', i));
      jumpBar.appendChild(btn);
    }
  }

  function renderFormattedNote(container, rawText) {
    container.replaceChildren();
    const text = String(rawText || '').trim();
    if (!text) return;
    const lines = text.split(/\r?\n/);
    lines.forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const lineEl = document.createElement('span');
      lineEl.className = 'note-line';
      const pattern = /\*\*([^*]+)\*\*/g;
      let lastIndex = 0;
      let match;
      while ((match = pattern.exec(trimmed)) !== null) {
        if (match.index > lastIndex) {
          lineEl.appendChild(document.createTextNode(trimmed.slice(lastIndex, match.index)));
        }
        const strong = document.createElement('strong');
        strong.textContent = match[1];
        lineEl.appendChild(strong);
        lastIndex = pattern.lastIndex;
      }
      if (lastIndex < trimmed.length) {
        lineEl.appendChild(document.createTextNode(trimmed.slice(lastIndex)));
      }
      container.appendChild(lineEl);
    });
  }

  function renderSlideUi() {
    const total = Math.max(1, slidesMeta.length || slideCount);
    const meta = slidesMeta[currentSlide] || {
      chapterLabel: 'SLIDE',
      duration: '15초',
      title: `슬라이드 ${currentSlide + 1}`,
      note: '이 슬라이드에 등록된 발표 대본이 없습니다.',
      hasDemo: false,
      hasZoom: false,
    };
    const nextMeta = slidesMeta[currentSlide + 1];

    counterEl.textContent = `${pad2(currentSlide + 1)} / ${pad2(total)}`;
    chapterEl.textContent = meta.chapterLabel || 'KEYNOTE';
    durationEl.textContent = `권장 ${meta.duration || '15초'}`;
    titleEl.textContent = meta.title;
    nextPreviewEl.textContent = nextMeta
      ? `다음 · ${pad2(currentSlide + 2)} ${nextMeta.title}`
      : '마지막 슬라이드입니다';
    renderFormattedNote(noteTextEl, meta.note || '발표 대본이 없습니다.');
    noteTextEl.scrollTop = 0;

    prevBtn.disabled = currentSlide <= 0;
    nextBtn.disabled = currentSlide >= total - 1;

    replayBtn.classList.toggle('is-available', Boolean(meta.hasDemo));
    zoomBtn.classList.toggle('is-available', Boolean(meta.hasZoom));

    jumpBar.querySelectorAll('.jump-chip').forEach((chip) => {
      const idx = parseInt(chip.dataset.jumpIndex, 10);
      const active = idx === currentSlide;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-current', active ? 'step' : 'false');
      if (active) {
        chip.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      }
    });
  }

  function applyState(state) {
    if (!state || typeof state !== 'object') return;
    if (typeof state.presenters === 'number') {
      presentersCount = state.presenters;
      renderPresence();
    }
    if (typeof state.slide_count === 'number' && state.slide_count > 0) {
      if (state.slide_count !== slideCount) {
        slideCount = state.slide_count;
        buildJumpBar();
      }
    }
    if (typeof state.seq === 'number' && state.seq < lastSeq) {
      return;
    }
    if (typeof state.seq === 'number') {
      lastSeq = state.seq;
    }
    if (typeof state.slide === 'number') {
      currentSlide = Math.max(0, Math.min(slideCount - 1, state.slide));
      renderSlideUi();
    }
    syncTimerState(state.timer_running, state.timer_remaining);
  }

  async function loadSlideMetadata() {
    try {
      const res = await fetch('./presentation.html', { cache: 'no-cache' });
      if (!res.ok) return;
      const html = await res.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const articles = Array.from(doc.querySelectorAll('article.slide'));
      if (!articles.length) return;
      slidesMeta = articles.map((el, idx) => ({
        index: idx,
        chapterLabel: el.dataset.chapterLabel || 'KEYNOTE',
        section: el.dataset.section || '',
        duration: el.dataset.duration || '15초',
        title: el.dataset.title || `슬라이드 ${idx + 1}`,
        note: el.dataset.note || '',
        hasDemo: Boolean(el.dataset.walkthrough),
        hasZoom: Boolean(el.querySelector('[data-reel-zoom], [data-dc-zoom-open]')),
      }));
      slideCount = slidesMeta.length;
      buildJumpBar();
      renderSlideUi();
    } catch (_err) {
      buildJumpBar();
      renderSlideUi();
    }
  }

  async function sendControl(action, slide) {
    requestWakeLock();
    haptic();

    if (action === 'next' && currentSlide < slideCount - 1) {
      currentSlide += 1;
      renderSlideUi();
    } else if (action === 'prev' && currentSlide > 0) {
      currentSlide -= 1;
      renderSlideUi();
    } else if (action === 'goto' && typeof slide === 'number') {
      currentSlide = Math.max(0, Math.min(slideCount - 1, slide));
      renderSlideUi();
    }

    const body = { action };
    if (typeof slide === 'number') body.slide = slide;

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (remoteKey) headers['X-Remote-Key'] = remoteKey;
      const res = await fetch('./api/presentation/remote/control', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        showLock('전용 링크가 만료되었거나 올바르지 않습니다', '발급받은 전용 리모컨 링크로 다시 접속해 주세요.');
        return;
      }
      if (!res.ok) {
        showToast('전송 실패 · 다시 눌러 주세요');
        return;
      }
      const data = await res.json();
      if (data && data.state) {
        applyState(data.state);
      }
      if (action === 'replay') showToast('시연을 처음부터 재생합니다');
      else if (action === 'zoom_toggle') showToast('확대 보기 전환');
      else if (action === 'overview_toggle') showToast('전체 목차 전환');
      else if (action === 'timer_reset') showToast('타이머를 03:00으로 초기화했습니다');
    } catch (_err) {
      connectionMode = 'offline';
      renderPresence();
      showToast('네트워크 연결을 확인해 주세요');
    }
  }

  async function startSyncLoop() {
    let failures = 0;
    while (!syncStopped) {
      const sinceParam = Math.max(0, lastSeq);
      const url = `./api/presentation/remote/state?role=remote&since=${encodeURIComponent(String(sinceParam))}&wait=10`;
      try {
        syncAbort = new AbortController();
        const res = await fetch(url, { cache: 'no-store', signal: syncAbort.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        failures = 0;
        connectionMode = 'live';
        if (data && data.state) applyState(data.state);
        renderPresence();
      } catch (_err) {
        if (syncStopped) return;
        failures += 1;
        connectionMode = 'offline';
        renderPresence();
        await new Promise((r) => window.setTimeout(r, Math.min(3000, 500 * failures)));
      } finally {
        syncAbort = null;
      }
    }
  }

  function bindEvents() {
    prevBtn.addEventListener('click', () => sendControl('prev'));
    nextBtn.addEventListener('click', () => sendControl('next'));
    timerToggleBtn.addEventListener('click', () => sendControl('timer_toggle'));
    timerResetBtn.addEventListener('click', () => sendControl('timer_reset'));

    [replayBtn, zoomBtn, overviewBtn].forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.remoteAction;
        if (action) sendControl(action);
      });
    });

    fontSmallerBtn.addEventListener('click', () => {
      noteFontScale = Math.max(0.84, +(noteFontScale - 0.1).toFixed(2));
      document.documentElement.style.setProperty('--note-size', `${noteFontScale}rem`);
    });

    fontLargerBtn.addEventListener('click', () => {
      noteFontScale = Math.min(1.5, +(noteFontScale + 0.1).toFixed(2));
      document.documentElement.style.setProperty('--note-size', `${noteFontScale}rem`);
    });

    padEl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      swipeStartX = e.touches[0].clientX;
      swipeStartY = e.touches[0].clientY;
    }, { passive: true });

    padEl.addEventListener('touchend', (e) => {
      if (swipeStartX === null || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - swipeStartX;
      const dy = e.changedTouches[0].clientY - swipeStartY;
      swipeStartX = null;
      swipeStartY = null;
      if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        if (dx < 0) sendControl('next');
        else sendControl('prev');
      }
    }, { passive: true });

    document.addEventListener('keydown', (e) => {
      if (remoteApp.hidden) return;
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        sendControl('next');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        sendControl('prev');
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !remoteApp.hidden) {
        requestWakeLock();
      }
    });

    window.addEventListener('beforeunload', () => {
      syncStopped = true;
      if (syncAbort) {
        try { syncAbort.abort(); } catch (_err) {}
      }
    });
  }

  async function init() {
    remoteKey = extractKeyFromUrl();

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (remoteKey) headers['X-Remote-Key'] = remoteKey;
      const res = await fetch('./api/presentation/remote/verify', {
        method: 'POST',
        headers,
        body: '{}',
      });
      if (!res.ok) {
        showLock('전용 리모컨 링크가 필요합니다', '서버에 리모컨 키가 설정되어 있어 전용 링크로 접속해야 합니다.');
        return;
      }
      const data = await res.json();
      lockScreen.hidden = true;
      remoteApp.hidden = false;
      buildJumpBar();
      bindEvents();
      if (data && data.state) {
        applyState(data.state);
      }
      await loadSlideMetadata();
      startSyncLoop();
      requestWakeLock();
    } catch (_err) {
      showLock('서버에 연결할 수 없습니다', '잠시 후 새로고침해 주세요.');
    }
  }

  init();
})();
