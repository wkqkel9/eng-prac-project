(() => {
  'use strict';

  const DECKS = {
    a: document.getElementById('deckA'),
    b: document.getElementById('deckB'),
  };

  const progressBar = document.getElementById('deckProgressBar');
  const stage = document.getElementById('deckStage');
  const prevBtn = document.getElementById('prevSlideBtn');
  const nextBtn = document.getElementById('nextSlideBtn');
  const slideDots = document.getElementById('slideDots');
  const slideStatusText = document.getElementById('slideStatusText');

  const switchBtns = Array.from(document.querySelectorAll('[data-deck-target]'));
  const notesBtn = document.getElementById('notesToggleBtn');
  const notesBar = document.getElementById('speakerNotesBar');
  const notesText = document.getElementById('notesText');
  const notesDurationLabel = document.getElementById('notesDurationLabel');

  const overviewBtn = document.getElementById('overviewToggleBtn');
  const overviewModal = document.getElementById('overviewModal');
  const overviewBackdrop = document.getElementById('overviewBackdrop');
  const overviewCloseBtn = document.getElementById('overviewCloseBtn');
  const overviewGrid = document.getElementById('overviewGrid');
  const overviewTitle = document.getElementById('overviewTitle');

  const timerToggleBtn = document.getElementById('timerToggleBtn');
  const timerResetBtn = document.getElementById('timerResetBtn');
  const timerDisplay = document.getElementById('timerDisplay');
  const fullscreenBtn = document.getElementById('fullscreenBtn');

  const TOTAL_SECONDS = 180;
  let activeDeck = 'a';
  let currentIndex = 0;
  let notesOpen = false;
  let timerRunning = false;
  let remainingSeconds = TOTAL_SECONDS;
  let timerInterval = null;
  let touchStartX = null;
  let touchStartY = null;

  function getSlides(deckKey = activeDeck) {
    return Array.from(DECKS[deckKey].querySelectorAll('.slide'));
  }

  function parseInitialLocation() {
    const params = new URLSearchParams(window.location.search);
    const paramDeck = (params.get('deck') || '').toLowerCase();
    if (paramDeck === 'a' || paramDeck === 'b') {
      activeDeck = paramDeck;
    }
    const hashNum = parseInt(window.location.hash.replace('#', ''), 10);
    const slides = getSlides(activeDeck);
    if (!Number.isNaN(hashNum) && hashNum >= 1 && hashNum <= slides.length) {
      currentIndex = hashNum - 1;
    }
  }

  function syncUrl() {
    const url = new URL(window.location.href);
    url.searchParams.set('deck', activeDeck);
    url.hash = String(currentIndex + 1);
    window.history.replaceState(null, '', url.toString());
  }

  function renderDots(slides) {
    slideDots.innerHTML = '';
    slides.forEach((slide, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slide-dot';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', idx === currentIndex ? 'true' : 'false');
      btn.setAttribute('aria-label', `${idx + 1}번 슬라이드: ${slide.dataset.title || ''}`);
      btn.title = `${idx + 1}. ${slide.dataset.title || ''}`;
      btn.addEventListener('click', () => goToSlide(idx));
      slideDots.appendChild(btn);
    });
  }

  function renderOverview() {
    const slides = getSlides();
    const label = activeDeck === 'a' ? 'A안 · 사용자 경험 중심' : 'B안 · 3단계 진화 스토리';
    overviewTitle.textContent = `${label} (${slides.length}장 · 3분)`;
    overviewGrid.innerHTML = '';
    slides.forEach((slide, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'overview-item' + (idx === currentIndex ? ' is-current' : '');
      const meta = document.createElement('div');
      meta.className = 'overview-item-meta';
      meta.innerHTML = `<span>0${idx + 1}</span><span>${slide.dataset.duration || ''}</span>`;
      const title = document.createElement('strong');
      title.textContent = slide.dataset.title || `슬라이드 ${idx + 1}`;
      btn.appendChild(meta);
      btn.appendChild(title);
      btn.addEventListener('click', () => {
        goToSlide(idx);
        setOverviewOpen(false);
      });
      overviewGrid.appendChild(btn);
    });
  }

  function render() {
    document.body.dataset.activeDeck = activeDeck;
    Object.entries(DECKS).forEach(([key, container]) => {
      container.hidden = key !== activeDeck;
    });
    switchBtns.forEach((btn) => {
      btn.setAttribute('aria-selected', btn.dataset.deckTarget === activeDeck ? 'true' : 'false');
    });

    const slides = getSlides();
    if (currentIndex >= slides.length) currentIndex = slides.length - 1;
    if (currentIndex < 0) currentIndex = 0;

    slides.forEach((slide, idx) => {
      slide.classList.toggle('is-active', idx === currentIndex);
    });

    const activeSlide = slides[currentIndex];
    const ratio = ((currentIndex + 1) / slides.length) * 100;
    progressBar.style.width = `${ratio}%`;
    slideStatusText.textContent = `${currentIndex + 1} / ${slides.length}`;
    prevBtn.disabled = currentIndex === 0;
    nextBtn.disabled = currentIndex === slides.length - 1;

    renderDots(slides);

    notesDurationLabel.textContent = `권장 ${activeSlide.dataset.duration || '30초'}`;
    notesText.textContent = activeSlide.dataset.note || '';
    notesBar.hidden = !notesOpen;
    notesBtn.setAttribute('aria-pressed', notesOpen ? 'true' : 'false');

    if (!overviewModal.hidden) {
      renderOverview();
    }
    syncUrl();
  }

  function goToSlide(idx) {
    const slides = getSlides();
    const clamped = Math.max(0, Math.min(slides.length - 1, idx));
    if (clamped === currentIndex) return;
    currentIndex = clamped;
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function switchDeck(nextDeck) {
    if (!DECKS[nextDeck] || nextDeck === activeDeck) return;
    activeDeck = nextDeck;
    currentIndex = 0;
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setOverviewOpen(open) {
    overviewModal.hidden = !open;
    overviewBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      renderOverview();
      overviewCloseBtn.focus();
    } else {
      overviewBtn.focus();
    }
  }

  function formatTime(sec) {
    const neg = sec < 0;
    const abs = Math.abs(sec);
    const m = String(Math.floor(abs / 60)).padStart(2, '0');
    const s = String(abs % 60).padStart(2, '0');
    return `${neg ? '-' : ''}${m}:${s}`;
  }

  function renderTimer() {
    timerDisplay.textContent = formatTime(remainingSeconds);
    timerToggleBtn.setAttribute('aria-pressed', timerRunning ? 'true' : 'false');
    timerToggleBtn.classList.toggle('is-warning', remainingSeconds <= 30 && remainingSeconds > 0);
    timerToggleBtn.classList.toggle('is-over', remainingSeconds <= 0);
  }

  function toggleTimer() {
    timerRunning = !timerRunning;
    if (timerRunning) {
      timerInterval = window.setInterval(() => {
        remainingSeconds -= 1;
        renderTimer();
      }, 1000);
    } else if (timerInterval) {
      window.clearInterval(timerInterval);
      timerInterval = null;
    }
    renderTimer();
  }

  function resetTimer() {
    if (timerInterval) {
      window.clearInterval(timerInterval);
      timerInterval = null;
    }
    timerRunning = false;
    remainingSeconds = TOTAL_SECONDS;
    renderTimer();
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (_err) {
      // Ignore fullscreen denial in restricted iframes.
    }
  }

  switchBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchDeck(btn.dataset.deckTarget));
  });

  prevBtn.addEventListener('click', () => goToSlide(currentIndex - 1));
  nextBtn.addEventListener('click', () => goToSlide(currentIndex + 1));

  notesBtn.addEventListener('click', () => {
    notesOpen = !notesOpen;
    render();
  });

  overviewBtn.addEventListener('click', () => setOverviewOpen(overviewModal.hidden));
  overviewCloseBtn.addEventListener('click', () => setOverviewOpen(false));
  overviewBackdrop.addEventListener('click', () => setOverviewOpen(false));

  timerToggleBtn.addEventListener('click', toggleTimer);
  timerResetBtn.addEventListener('click', resetTimer);
  if (fullscreenBtn) {
    fullscreenBtn.addEventListener('click', toggleFullscreen);
  }

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (!overviewModal.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOverviewOpen(false);
      }
      return;
    }

    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
      e.preventDefault();
      goToSlide(currentIndex + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      goToSlide(currentIndex - 1);
    } else if (e.key === 'a' || e.key === 'A') {
      switchDeck('a');
    } else if (e.key === 'b' || e.key === 'B') {
      switchDeck('b');
    } else if (e.key === 'n' || e.key === 'N') {
      notesOpen = !notesOpen;
      render();
    } else if (e.key === 't' || e.key === 'T') {
      toggleTimer();
    } else if (e.key === 'o' || e.key === 'O') {
      setOverviewOpen(true);
    } else if (e.key === 'f' || e.key === 'F') {
      toggleFullscreen();
    } else if (/^[1-6]$/.test(e.key)) {
      goToSlide(Number(e.key) - 1);
    }
  });

  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  stage.addEventListener('touchend', (e) => {
    if (touchStartX === null || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    touchStartX = null;
    touchStartY = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) goToSlide(currentIndex + 1);
      else goToSlide(currentIndex - 1);
    }
  }, { passive: true });

  parseInitialLocation();
  renderTimer();
  render();
})();
