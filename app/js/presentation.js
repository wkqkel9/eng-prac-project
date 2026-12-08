(() => {
  'use strict';

  const deckContainer = document.getElementById('deckMain');
  const progressBar = document.getElementById('deckProgressBar');
  const stage = document.getElementById('deckStage');
  const prevBtn = document.getElementById('prevSlideBtn');
  const nextBtn = document.getElementById('nextSlideBtn');
  const slideDots = document.getElementById('slideDots');
  const slideStatusText = document.getElementById('slideStatusText');
  const counterBadge = document.getElementById('slideCounterBadge');
  const chapterButtons = Array.from(document.querySelectorAll('.chapter-pill[data-chapter-target]'));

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

  const CHAPTER_GROUPS = [
    { id: 'intro', label: 'INTRO · 표지 및 목차' },
    { id: 'part1', label: 'PART 01 · 배경과 문제 해결' },
    { id: 'part2', label: 'PART 02 · 핵심 기능 3가지' },
    { id: 'part3', label: 'PART 03 · 기술·운영 3가지' },
    { id: 'outro', label: 'OUTRO · 요약, 라이브 시연 & Q&A' },
  ];

  const TOTAL_SECONDS = 180;
  let currentIndex = 0;
  let notesOpen = false;
  let timerRunning = false;
  let remainingSeconds = TOTAL_SECONDS;
  let timerInterval = null;
  let touchStartX = null;
  let touchStartY = null;

  function pad2(num) {
    return String(num).padStart(2, '0');
  }

  function getSlides() {
    return Array.from(deckContainer.querySelectorAll('.slide'));
  }

  function parseInitialLocation() {
    const hashNum = parseInt(window.location.hash.replace('#', ''), 10);
    const slides = getSlides();
    if (!Number.isNaN(hashNum) && hashNum >= 1 && hashNum <= slides.length) {
      currentIndex = hashNum - 1;
    }
  }

  function syncUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete('deck');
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
      btn.title = `${pad2(idx + 1)}. ${slide.dataset.title || ''}`;
      btn.addEventListener('click', () => goToSlide(idx));
      slideDots.appendChild(btn);
    });
  }

  function syncChapterNav(activeChapter) {
    chapterButtons.forEach((btn) => {
      const isActive = btn.dataset.chapterTarget === activeChapter;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-current', isActive ? 'step' : 'false');
    });
  }

  function renderOverview() {
    const slides = getSlides();
    overviewTitle.textContent = `전체 슬라이드 목차 (${slides.length}장 · 3분)`;
    overviewGrid.innerHTML = '';

    CHAPTER_GROUPS.forEach((group) => {
      const groupSlides = slides
        .map((slide, idx) => ({ slide, idx }))
        .filter(({ slide }) => (slide.dataset.chapter || 'intro') === group.id);
      if (!groupSlides.length) return;

      const section = document.createElement('section');
      section.className = 'overview-group';

      const heading = document.createElement('h3');
      heading.className = 'overview-group-title';
      heading.textContent = group.label;
      section.appendChild(heading);

      const grid = document.createElement('div');
      grid.className = 'overview-grid';

      groupSlides.forEach(({ slide, idx }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'overview-item' + (idx === currentIndex ? ' is-current' : '');

        const meta = document.createElement('div');
        meta.className = 'overview-item-meta';
        const numSpan = document.createElement('span');
        numSpan.textContent = `${pad2(idx + 1)} · ${slide.dataset.section || ''}`;
        const durSpan = document.createElement('span');
        durSpan.textContent = slide.dataset.duration || '';
        meta.appendChild(numSpan);
        meta.appendChild(durSpan);

        const title = document.createElement('strong');
        title.textContent = slide.dataset.title || `슬라이드 ${idx + 1}`;
        btn.appendChild(meta);
        btn.appendChild(title);
        btn.addEventListener('click', () => {
          goToSlide(idx);
          setOverviewOpen(false);
        });
        grid.appendChild(btn);
      });

      section.appendChild(grid);
      overviewGrid.appendChild(section);
    });
  }

  function render() {
    const slides = getSlides();
    if (currentIndex >= slides.length) currentIndex = slides.length - 1;
    if (currentIndex < 0) currentIndex = 0;

    slides.forEach((slide, idx) => {
      slide.classList.toggle('is-active', idx === currentIndex);
    });

    const activeSlide = slides[currentIndex];
    const ratio = ((currentIndex + 1) / slides.length) * 100;
    const countLabel = `${pad2(currentIndex + 1)} / ${pad2(slides.length)}`;

    progressBar.style.width = `${ratio}%`;
    slideStatusText.textContent = countLabel;
    if (counterBadge) counterBadge.textContent = countLabel;

    syncChapterNav(activeSlide.dataset.chapter || 'intro');

    prevBtn.disabled = currentIndex === 0;
    nextBtn.disabled = currentIndex === slides.length - 1;

    renderDots(slides);

    notesDurationLabel.textContent = `권장 ${activeSlide.dataset.duration || '15초'}`;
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

  // Click jump delegation for chapter pills, agenda cards, overview cards, substep chips
  document.addEventListener('click', (e) => {
    const jumpTarget = e.target.closest('[data-goto-slide]');
    if (!jumpTarget) return;
    const targetIdx = parseInt(jumpTarget.dataset.gotoSlide, 10);
    if (!Number.isNaN(targetIdx)) {
      goToSlide(targetIdx);
    }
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
    } else if (e.key === 'Home') {
      e.preventDefault();
      goToSlide(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      goToSlide(getSlides().length - 1);
    } else if (e.key === 'n' || e.key === 'N') {
      notesOpen = !notesOpen;
      render();
    } else if (e.key === 't' || e.key === 'T') {
      toggleTimer();
    } else if (e.key === 'o' || e.key === 'O') {
      setOverviewOpen(true);
    } else if (e.key === 'f' || e.key === 'F') {
      toggleFullscreen();
    } else if (/^[1-9]$/.test(e.key)) {
      goToSlide(Number(e.key) - 1);
    } else if (e.key === '0') {
      goToSlide(9);
    } else if (e.key === '-') {
      goToSlide(10);
    } else if (e.key === '=') {
      goToSlide(11);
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
