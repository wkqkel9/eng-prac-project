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
  const notesSlideLabel = document.getElementById('notesSlideLabel');

  const overviewBtn = document.getElementById('overviewToggleBtn');
  const overviewModal = document.getElementById('overviewModal');
  const overviewBackdrop = document.getElementById('overviewBackdrop');
  const overviewCloseBtn = document.getElementById('overviewCloseBtn');
  const overviewGrid = document.getElementById('overviewGrid');
  const overviewTitle = document.getElementById('overviewTitle');
  const discordZoomModal = document.getElementById('discordZoomModal');
  const discordZoomCloseBtn = document.getElementById('discordZoomCloseBtn');
  const reelZoomModal = document.getElementById('reelZoomModal');
  const reelZoomTitle = document.getElementById('reelZoomTitle');
  const reelZoomSub = document.getElementById('reelZoomSub');
  const reelZoomTabs = document.getElementById('reelZoomTabs');
  const reelZoomImg = document.getElementById('reelZoomImg');
  const reelZoomCaption = document.getElementById('reelZoomCaption');
  const reelZoomPlayBtn = document.getElementById('reelZoomPlayBtn');
  const reelZoomCloseBtn = document.getElementById('reelZoomCloseBtn');

  const timerToggleBtn = document.getElementById('timerToggleBtn');
  const timerResetBtn = document.getElementById('timerResetBtn');
  const timerDisplay = document.getElementById('timerDisplay');
  const fullscreenBtn = document.getElementById('fullscreenBtn');
  const remoteSyncDot = document.getElementById('remoteSyncDot');

  const CHAPTER_GROUPS = [
    { id: 'intro', label: 'INTRO · 표지 및 목차 (20초)' },
    { id: 'part1', label: 'PART 01 · 배경과 문제 해결 (15초)' },
    { id: 'part2', label: 'PART 02 · 핵심 기능 3가지 (66초)' },
    { id: 'part3', label: 'PART 03 · 기술·운영 3가지 (61초)' },
    { id: 'outro', label: 'OUTRO · 요약, 라이브 시연 & Q&A (18초)' },
  ];

  const AWS_DOCS = {
    lambda: {
      meta: 'aws.amazon.com/lambda',
      enHtml: 'AWS Lambda runs your code on a <mark class="hl-amber">high-availability</mark> compute infrastructure and performs <mark class="hl-mint">auto-scaling</mark> automatically.',
      terms: ['high-availability · 고가용성', 'auto-scaling · 자동 확장'],
      myKo: 'AWS Lambda는 고가용성 컴퓨팅 인프라에서 코드를 실행하고 자동 확장을 스스로 처리합니다.',
      refHtml: '높은 가용성(<code>high-availability</code>) 인프라에서 코드를 실행하며 트래픽에 맞춰 자동 확장(<code>auto-scaling</code>)합니다.',
      status: '핵심 용어 2/2 반영 ✓',
    },
    ec2: {
      meta: 'aws.amazon.com/ec2',
      enHtml: 'Amazon EC2 provides <mark class="hl-amber">resizable</mark> compute capacity in the cloud without investing in hardware <mark class="hl-mint">up front</mark>.',
      terms: ['resizable · 크기 조절 가능한', 'up front · 선투자·초기 비용'],
      myKo: 'Amazon EC2는 초기 하드웨어 투자 없이 클라우드에서 확장 가능한 컴퓨팅 용량을 제공합니다.',
      refHtml: '초기 장비 구매(<code>up front</code>) 없이 크기 조절 가능한(<code>resizable</code>) 컴퓨팅 자원을 제공합니다.',
      status: '핵심 용어 2/2 반영 ✓',
    },
    s3: {
      meta: 'aws.amazon.com/s3',
      enHtml: 'Amazon S3 is an <mark class="hl-amber">object storage</mark> service offering industry-leading <mark class="hl-mint">scalability</mark>, data availability, and security.',
      terms: ['object storage · 객체 스토리지', 'scalability · 확장성'],
      myKo: 'Amazon S3는 업계 최고 수준의 확장성과 데이터 가용성, 보안을 제공하는 객체 스토리지 서비스입니다.',
      refHtml: '뛰어난 확장성(<code>scalability</code>)과 가용성·보안을 갖춘 객체 스토리지(<code>object storage</code>) 서비스입니다.',
      status: '핵심 용어 2/2 반영 ✓',
    },
  };

  const TOTAL_SECONDS = 180;
  const reducedMotion = Boolean(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  let currentIndex = 0;
  let notesOpen = false;
  let timerRunning = false;
  let remainingSeconds = TOTAL_SECONDS;
  let timerInterval = null;
  let touchStartX = null;
  let touchStartY = null;
  let activeDemoTimers = [];
  let activeTypingInterval = null;

  function pad2(num) {
    return String(num).padStart(2, '0');
  }

  function getSlides() {
    return Array.from(deckContainer.querySelectorAll('.slide'));
  }

  function clearDemoTimers() {
    activeDemoTimers.forEach((id) => window.clearTimeout(id));
    activeDemoTimers = [];
    if (activeTypingInterval) {
      window.clearInterval(activeTypingInterval);
      activeTypingInterval = null;
    }
  }

  function scheduleDemo(fn, delayMs) {
    const id = window.setTimeout(fn, delayMs);
    activeDemoTimers.push(id);
    return id;
  }

  // ==================== LIVE WALKTHROUGHS (1-SHOT + HOLD) ====================
  function syncStepPills(demoName, activeStep) {
    const pills = document.querySelectorAll(`[data-demo-step^="${demoName}:"]`);
    pills.forEach((pill) => {
      const stepNum = parseInt(pill.dataset.demoStep.split(':')[1], 10);
      const isCurrent = stepNum === activeStep;
      const isDone = stepNum < activeStep;
      pill.classList.toggle('is-active', isCurrent);
      pill.classList.toggle('is-done', isDone);
      pill.setAttribute('aria-selected', String(isCurrent));
    });
  }

  function setWritingStep(step, { animateTyping = false } = {}) {
    const demoEl = document.querySelector('[data-demo="writing"]');
    const typedEl = document.getElementById('wtWritingTyped');
    const timerEl = document.getElementById('wtWritingTimer');
    if (!demoEl || !typedEl || !timerEl) return;

    if (activeTypingInterval) {
      window.clearInterval(activeTypingInterval);
      activeTypingInterval = null;
    }

    demoEl.dataset.step = String(step);
    syncStepPills('writing', step);

    if (step === 1) {
      timerEl.textContent = '⏱ 01:00';
      typedEl.innerHTML = '<span style="color:var(--text-muted)">입력창을 누르면 60초가 시작돼요.</span><span class="wt-caret" aria-hidden="true"></span>';
      return;
    }

    const rawSentence = 'Thank you for share the schedule early.';
    if (step === 2) {
      if (!animateTyping || reducedMotion) {
        timerEl.textContent = '⏱ 00:50';
        typedEl.innerHTML = `${rawSentence}<span class="wt-caret" aria-hidden="true"></span>`;
        return;
      }
      let charIdx = 0;
      let sec = 59;
      timerEl.textContent = `⏱ 00:${pad2(sec)}`;
      typedEl.innerHTML = '<span class="wt-caret" aria-hidden="true"></span>';
      activeTypingInterval = window.setInterval(() => {
        charIdx = Math.min(rawSentence.length, charIdx + 2);
        if (charIdx % 6 === 0 && sec > 49) {
          sec -= 1;
          timerEl.textContent = `⏱ 00:${pad2(sec)}`;
        }
        typedEl.innerHTML = `${rawSentence.slice(0, charIdx)}<span class="wt-caret" aria-hidden="true"></span>`;
        if (charIdx >= rawSentence.length) {
          window.clearInterval(activeTypingInterval);
          activeTypingInterval = null;
        }
      }, 68);
      return;
    }

    timerEl.textContent = '⏱ 00:48';
    typedEl.innerHTML = 'Thank you for <mark class="wt-err">share</mark> the schedule <mark class="wt-err">early</mark>.';
  }

  function setAwsStep(step) {
    const demoEl = document.querySelector('[data-demo="aws"]');
    if (!demoEl) return;
    demoEl.dataset.step = String(step);
    syncStepPills('aws', step);
  }

  function selectAwsDoc(docKey, { replay = true } = {}) {
    const doc = AWS_DOCS[docKey];
    if (!doc) return;

    document.querySelectorAll('.aws-doc-item[data-aws-doc]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.awsDoc === docKey);
    });

    const metaEl = document.getElementById('wtAwsMeta');
    const enEl = document.getElementById('wtAwsEn');
    const termsEl = document.getElementById('wtAwsTerms');
    const myEl = document.getElementById('wtAwsMyText');
    const refEl = document.getElementById('wtAwsRefText');
    const statusEl = document.getElementById('wtAwsStatus');

    if (metaEl) metaEl.textContent = doc.meta;
    if (enEl) enEl.innerHTML = doc.enHtml;
    if (termsEl) {
      termsEl.innerHTML = '';
      doc.terms.forEach((term) => {
        const span = document.createElement('span');
        span.textContent = term;
        termsEl.appendChild(span);
      });
    }
    if (myEl) myEl.textContent = doc.myKo;
    if (refEl) refEl.innerHTML = doc.refHtml;
    if (statusEl) statusEl.textContent = doc.status;

    if (replay) {
      playWalkthrough('aws');
    }
  }

  function setInterviewStep(step, { showThinking = false } = {}) {
    const demoEl = document.querySelector('[data-demo="interview"]');
    const qBadge = document.getElementById('wtInterviewQBadge');
    const caption = document.getElementById('wtInterviewCaption');
    const thinking = document.getElementById('wtIntThinking');
    if (!demoEl) return;

    demoEl.dataset.step = String(step);
    syncStepPills('interview', step);

    if (thinking) thinking.hidden = !(step === 2 && showThinking);

    if (step === 1) {
      if (qBadge) qBadge.textContent = 'Q 1 / 5';
      if (caption) caption.textContent = '면접관 질문 제시 · 3/5문항 선택';
    } else if (step === 2) {
      if (qBadge) qBadge.textContent = 'Q 1 / 5';
      if (caption) caption.textContent = showThinking ? '내 답변 분석 중… 꼬리 질문 준비' : '내 영어 답변 입력 완료';
    } else {
      if (qBadge) qBadge.textContent = 'Q 2 / 5';
      if (caption) caption.textContent = '꼬리 질문 생성 완료 · 중단 후 이어하기 지원';
    }
  }

  function setAssistantStep(step) {
    const demoEl = document.querySelector('[data-demo="assistant"]');
    if (!demoEl) return;
    demoEl.dataset.step = String(step);
    syncStepPills('assistant', step);
  }

  const DC_SCENE_DURATIONS = { 1: 2700, 2: 2900, 3: 3400 };
  let dcAutoPlaying = true;
  let dcCurrentScene = 1;

  function clearDiscordPressStates() {
    document.querySelectorAll('.is-pressing').forEach((el) => el.classList.remove('is-pressing'));
  }

  function syncDiscordPlayUi() {
    document.querySelectorAll('[data-dc-play-toggle]').forEach((btn) => {
      btn.classList.toggle('is-playing', dcAutoPlaying);
      btn.setAttribute('aria-pressed', dcAutoPlaying ? 'true' : 'false');
      const label = btn.querySelector('.dc-play-label');
      if (label) {
        label.textContent = dcAutoPlaying ? '자동 재생 중' : '일시정지 · ▶ 재생';
      }
    });
  }

  function setPipelineLights(step) {
    const demoEl = document.querySelector('[data-demo="pipeline"]');
    if (!demoEl) return;
    demoEl.dataset.step = String(step);
    demoEl.querySelectorAll('[data-pipe-step]').forEach((node) => {
      const n = parseInt(node.dataset.pipeStep, 10);
      node.classList.toggle('is-lit', n <= step);
    });
  }

  function setDiscordScene(sceneNum, { running = false, pipeStep = null } = {}) {
    const s = Math.max(1, Math.min(3, Number(sceneNum) || 1));
    dcCurrentScene = s;
    clearDiscordPressStates();

    const demoEl = document.querySelector('[data-demo="pipeline"]');
    if (demoEl) demoEl.dataset.dcScene = String(s);

    setPipelineLights(pipeStep !== null ? pipeStep : (s === 3 ? 4 : 3));

    document.querySelectorAll('[data-dc-scene-view]').forEach((view) => {
      const vNum = parseInt(view.dataset.dcSceneView, 10);
      view.classList.toggle('is-active', vNum === s);
    });

    const dur = DC_SCENE_DURATIONS[s] || 2800;
    document.querySelectorAll('[data-dc-scene-btn]').forEach((btn) => {
      const bNum = parseInt(btn.dataset.dcSceneBtn, 10);
      const isActive = bNum === s;
      btn.classList.toggle('is-active', isActive);
      btn.classList.toggle('is-done', bNum < s);
      btn.classList.remove('is-running', 'is-paused');
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      btn.style.setProperty('--reel-ms', `${dur}ms`);

      const fill = btn.querySelector('.dc-reel-fill');
      if (isActive && fill) {
        // Restart CSS progress bar animation cleanly
        void fill.offsetWidth;
        btn.classList.add(running ? 'is-running' : 'is-paused');
      }
    });
  }

  function startDiscordLoop(startScene = 1) {
    clearDemoTimers();
    dcAutoPlaying = true;
    syncDiscordPlayUi();

    const runScene = (scene) => {
      if (!dcAutoPlaying) return;
      setDiscordScene(scene, { running: true });
      const dur = DC_SCENE_DURATIONS[scene] || 2800;

      if (scene === 1) {
        scheduleDemo(() => {
          document.querySelectorAll('[data-dc-press="scene1"]').forEach((el) => el.classList.add('is-pressing'));
        }, dur - 650);
      } else if (scene === 2) {
        scheduleDemo(() => {
          document.querySelectorAll('[data-dc-press="scene2"]').forEach((el) => el.classList.add('is-pressing'));
        }, dur - 650);
      }

      scheduleDemo(() => {
        const nextScene = scene >= 3 ? 1 : scene + 1;
        runScene(nextScene);
      }, dur);
    };

    runScene(startScene);
  }

  function pauseDiscordAt(sceneNum, pipeStep = null) {
    clearDemoTimers();
    dcAutoPlaying = false;
    syncDiscordPlayUi();
    setDiscordScene(sceneNum, { running: false, pipeStep });
  }

  function setDiscordZoomOpen(open) {
    if (!discordZoomModal) return;
    discordZoomModal.hidden = !open;
    if (open && discordZoomCloseBtn) {
      discordZoomCloseBtn.focus();
    }
  }

  function setTrustStep(step) {
    const demoEl = document.querySelector('[data-demo="trust"]');
    if (!demoEl) return;
    demoEl.dataset.step = String(step);
    demoEl.querySelectorAll('.bar-fill[data-target-width]').forEach((bar) => {
      bar.style.width = step === 1 ? '0%' : bar.dataset.targetWidth;
    });
  }

  const REEL_DEMOS = new Set(['writing', 'aws', 'interview', 'assistant']);
  const REEL_STEP_DURATIONS = { 1: 2600, 2: 2800, 3: 3600 };
  let activeReelName = null;
  let activeReelStep = 1;
  let reelAutoPlaying = true;
  let zoomedReelName = null;

  function syncReelPlayUi(reelName) {
    document.querySelectorAll(`[data-reel-play="${reelName}"]`).forEach((btn) => {
      btn.classList.toggle('is-playing', reelAutoPlaying);
      btn.setAttribute('aria-pressed', reelAutoPlaying ? 'true' : 'false');
      const label = btn.querySelector('.dc-play-label');
      if (label) {
        label.textContent = reelAutoPlaying ? '자동 재생 중' : '일시정지 · ▶ 재생';
      }
    });
    if (reelZoomPlayBtn && zoomedReelName === reelName) {
      reelZoomPlayBtn.classList.toggle('is-playing', reelAutoPlaying);
      reelZoomPlayBtn.setAttribute('aria-pressed', reelAutoPlaying ? 'true' : 'false');
      const zLabel = reelZoomPlayBtn.querySelector('.dc-play-label');
      if (zLabel) {
        zLabel.textContent = reelAutoPlaying ? '자동 재생 중' : '일시정지 · ▶ 재생';
      }
    }
  }

  function syncReelZoomFrame(reelName, stepNum, running) {
    if (!reelZoomModal || reelZoomModal.hidden || zoomedReelName !== reelName) return;
    const frame = document.querySelector(`[data-reel-frame="${reelName}:${stepNum}"]`);
    if (frame) {
      const img = frame.querySelector('img');
      const cap = frame.querySelector('.reel-caption');
      if (img && reelZoomImg) {
        reelZoomImg.src = img.getAttribute('src') || '';
        reelZoomImg.alt = img.alt || '';
      }
      if (cap && reelZoomCaption) {
        reelZoomCaption.textContent = cap.textContent.trim();
      }
    }
    const dur = REEL_STEP_DURATIONS[stepNum] || 2800;
    if (reelZoomTabs) {
      reelZoomTabs.querySelectorAll('[data-reel-zoom-step]').forEach((btn) => {
        const bNum = parseInt(btn.dataset.reelZoomStep, 10);
        const isActive = bNum === stepNum;
        btn.classList.toggle('is-active', isActive);
        btn.classList.toggle('is-done', bNum < stepNum);
        btn.classList.remove('is-running', 'is-paused');
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        btn.style.setProperty('--reel-ms', `${dur}ms`);
        const fill = btn.querySelector('.dc-reel-fill');
        if (isActive && fill) {
          void fill.offsetWidth;
          btn.classList.add(running ? 'is-running' : 'is-paused');
        }
      });
    }
  }

  function setReelFrame(reelName, stepNum, { running = false } = {}) {
    const s = Math.max(1, Math.min(3, Number(stepNum) || 1));
    activeReelName = reelName;
    activeReelStep = s;

    const dur = REEL_STEP_DURATIONS[s] || 2800;
    document.querySelectorAll(`[data-reel-frame^="${reelName}:"]`).forEach((frame) => {
      const fNum = parseInt(frame.dataset.reelFrame.split(':')[1], 10);
      frame.classList.toggle('is-active', fNum === s);
    });

    document.querySelectorAll(`[data-reel-step^="${reelName}:"]`).forEach((btn) => {
      const bNum = parseInt(btn.dataset.reelStep.split(':')[1], 10);
      const isActive = bNum === s;
      btn.classList.toggle('is-active', isActive);
      btn.classList.toggle('is-done', bNum < s);
      btn.classList.remove('is-running', 'is-paused');
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      btn.style.setProperty('--reel-ms', `${dur}ms`);
      const fill = btn.querySelector('.dc-reel-fill');
      if (isActive && fill) {
        void fill.offsetWidth;
        btn.classList.add(running ? 'is-running' : 'is-paused');
      }
    });

    syncReelZoomFrame(reelName, s, running);
  }

  function startReelLoop(reelName, startStep = 1) {
    clearDemoTimers();
    activeReelName = reelName;
    reelAutoPlaying = true;
    syncReelPlayUi(reelName);

    const runStep = (step) => {
      if (!reelAutoPlaying || activeReelName !== reelName) return;
      setReelFrame(reelName, step, { running: true });
      const dur = REEL_STEP_DURATIONS[step] || 2800;
      scheduleDemo(() => {
        const nextStep = step >= 3 ? 1 : step + 1;
        runStep(nextStep);
      }, dur);
    };

    runStep(startStep);
  }

  function pauseReelAt(reelName, stepNum) {
    clearDemoTimers();
    activeReelName = reelName;
    reelAutoPlaying = false;
    syncReelPlayUi(reelName);
    setReelFrame(reelName, stepNum, { running: false });
  }

  function openReelZoom(reelName) {
    if (!reelZoomModal) return;
    const win = document.querySelector(`[data-reel="${reelName}"]`);
    if (!win) return;
    zoomedReelName = reelName;
    if (reelZoomTitle) reelZoomTitle.textContent = win.dataset.reelTitle || '실제 typing 동작 화면';
    if (reelZoomSub) reelZoomSub.textContent = `${win.dataset.reelPath || 'typing.app'} · 실제 실행 화면 3단계 자동 반복`;

    if (reelZoomTabs) {
      reelZoomTabs.innerHTML = '';
      win.querySelectorAll('[data-reel-step]').forEach((srcBtn) => {
        const stepNum = srcBtn.dataset.reelStep.split(':')[1];
        const labelText = srcBtn.querySelector('.dc-reel-label')?.textContent || `${stepNum}단계`;
        const clone = document.createElement('button');
        clone.type = 'button';
        clone.className = 'dc-reel-step';
        clone.dataset.reelZoomStep = stepNum;
        clone.dataset.reelStep = `${reelName}:${stepNum}`;
        clone.setAttribute('role', 'tab');
        clone.innerHTML = `<span class="dc-reel-label"></span><span class="dc-reel-track"><i class="dc-reel-fill"></i></span>`;
        clone.querySelector('.dc-reel-label').textContent = labelText;
        reelZoomTabs.appendChild(clone);
      });
    }

    reelZoomModal.hidden = false;
    syncReelPlayUi(reelName);
    const stepToShow = activeReelName === reelName ? activeReelStep : 1;
    syncReelZoomFrame(reelName, stepToShow, reelAutoPlaying);
    if (reelZoomCloseBtn) reelZoomCloseBtn.focus();
  }

  function closeReelZoom() {
    if (!reelZoomModal) return;
    reelZoomModal.hidden = true;
    zoomedReelName = null;
  }

  function playWalkthrough(demoName) {
    clearDemoTimers();
    if (!demoName) return;

    if (reducedMotion) {
      if (REEL_DEMOS.has(demoName)) pauseReelAt(demoName, 3);
      else if (demoName === 'pipeline') pauseDiscordAt(3, 4);
      else if (demoName === 'trust') setTrustStep(2);
      return;
    }

    if (REEL_DEMOS.has(demoName)) {
      startReelLoop(demoName, 1);
    } else if (demoName === 'pipeline') {
      startDiscordLoop(1);
    } else if (demoName === 'trust') {
      setTrustStep(1);
      scheduleDemo(() => setTrustStep(2), 160);
    }
  }

  // ==================== CORE DECK NAVIGATION ====================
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
    let prevChapter = null;
    slides.forEach((slide, idx) => {
      const ch = slide.dataset.chapter || 'intro';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slide-dot' + (prevChapter && prevChapter !== ch ? ' is-chapter-start' : '');
      prevChapter = ch;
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

  function render({ triggerDemo = true } = {}) {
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

    if (notesSlideLabel) {
      notesSlideLabel.textContent = `${pad2(currentIndex + 1)} · ${activeSlide.dataset.section || ''}`;
    }
    notesDurationLabel.textContent = `권장 ${activeSlide.dataset.duration || '15초'}`;
    renderFormattedNote(notesText, activeSlide.dataset.note || '');
    notesBar.hidden = !notesOpen;
    notesBtn.setAttribute('aria-pressed', notesOpen ? 'true' : 'false');

    if (!overviewModal.hidden) {
      renderOverview();
    }
    syncUrl();

    if (triggerDemo) {
      closeReelZoom();
      setDiscordZoomOpen(false);
      const demoName = activeSlide.dataset.walkthrough || '';
      if (demoName) {
        playWalkthrough(demoName);
      } else {
        clearDemoTimers();
      }
    }
  }

  function goToSlide(idx) {
    const slides = getSlides();
    const clamped = Math.max(0, Math.min(slides.length - 1, idx));
    if (clamped === currentIndex) return;
    currentIndex = clamped;
    render({ triggerDemo: true });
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

  // ==================== EVENT LISTENERS ====================
  document.addEventListener('click', (e) => {
    const jumpTarget = e.target.closest('[data-goto-slide]');
    if (jumpTarget) {
      const targetIdx = parseInt(jumpTarget.dataset.gotoSlide, 10);
      if (!Number.isNaN(targetIdx)) {
        goToSlide(targetIdx);
      }
      return;
    }

    const replayBtn = e.target.closest('[data-replay-demo]');
    if (replayBtn) {
      playWalkthrough(replayBtn.dataset.replayDemo);
      return;
    }

    const reelPlayBtn = e.target.closest('[data-reel-play]');
    if (reelPlayBtn) {
      const rName = reelPlayBtn.dataset.reelPlay;
      if (reelAutoPlaying && activeReelName === rName) {
        pauseReelAt(rName, activeReelStep);
      } else {
        startReelLoop(rName, activeReelName === rName ? activeReelStep : 1);
      }
      return;
    }

    if (e.target.closest('#reelZoomPlayBtn') && zoomedReelName) {
      if (reelAutoPlaying && activeReelName === zoomedReelName) {
        pauseReelAt(zoomedReelName, activeReelStep);
      } else {
        startReelLoop(zoomedReelName, activeReelStep);
      }
      return;
    }

    const reelStepBtn = e.target.closest('[data-reel-step]');
    if (reelStepBtn) {
      const [rName, sStr] = reelStepBtn.dataset.reelStep.split(':');
      const sNum = parseInt(sStr, 10);
      if (rName && !Number.isNaN(sNum)) {
        pauseReelAt(rName, sNum);
      }
      return;
    }

    const reelZoomTrigger = e.target.closest('[data-reel-zoom]');
    if (reelZoomTrigger) {
      openReelZoom(reelZoomTrigger.dataset.reelZoom);
      return;
    }

    if (e.target.closest('[data-reel-zoom-close]')) {
      closeReelZoom();
      return;
    }

    const pipeStepBtn = e.target.closest('[data-pipe-step]');
    if (pipeStepBtn) {
      const stepNum = parseInt(pipeStepBtn.dataset.pipeStep, 10);
      if (!Number.isNaN(stepNum)) {
        const mappedScene = stepNum >= 4 ? 3 : (stepNum === 3 ? 2 : 1);
        pauseDiscordAt(mappedScene, stepNum);
      }
      return;
    }

    if (e.target.closest('[data-dc-play-toggle]')) {
      if (dcAutoPlaying) {
        pauseDiscordAt(dcCurrentScene);
      } else {
        startDiscordLoop(dcCurrentScene);
      }
      return;
    }

    const dcSceneBtn = e.target.closest('[data-dc-scene-btn]');
    if (dcSceneBtn) {
      const sceneNum = parseInt(dcSceneBtn.dataset.dcSceneBtn, 10);
      if (!Number.isNaN(sceneNum)) {
        pauseDiscordAt(sceneNum);
      }
      return;
    }

    const dcJumpBtn = e.target.closest('[data-dc-jump]');
    if (dcJumpBtn) {
      const nextScene = parseInt(dcJumpBtn.dataset.dcJump, 10);
      if (!Number.isNaN(nextScene)) {
        if (dcAutoPlaying) {
          startDiscordLoop(nextScene);
        } else {
          pauseDiscordAt(nextScene);
        }
      }
      return;
    }

    if (e.target.closest('[data-dc-zoom-open]')) {
      setDiscordZoomOpen(true);
      return;
    }

    if (e.target.closest('[data-dc-zoom-close]')) {
      setDiscordZoomOpen(false);
    }
  });

  prevBtn.addEventListener('click', () => goToSlide(currentIndex - 1));
  nextBtn.addEventListener('click', () => goToSlide(currentIndex + 1));

  notesBtn.addEventListener('click', () => {
    notesOpen = !notesOpen;
    render({ triggerDemo: false });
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

    if (reelZoomModal && !reelZoomModal.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeReelZoom();
      }
      return;
    }

    if (discordZoomModal && !discordZoomModal.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDiscordZoomOpen(false);
      }
      return;
    }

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
    } else if (e.key === 'r' || e.key === 'R') {
      const activeSlide = getSlides()[currentIndex];
      const demoName = activeSlide && activeSlide.dataset.walkthrough;
      if (demoName) {
        e.preventDefault();
        playWalkthrough(demoName);
      }
    } else if (e.key === 'n' || e.key === 'N') {
      notesOpen = !notesOpen;
      render({ triggerDemo: false });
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

  window.addEventListener('hashchange', () => {
    const hashNum = parseInt(window.location.hash.replace('#', ''), 10);
    const slides = getSlides();
    if (!Number.isNaN(hashNum) && hashNum >= 1 && hashNum <= slides.length) {
      const nextIdx = hashNum - 1;
      if (nextIdx !== currentIndex) {
        currentIndex = nextIdx;
        render({ triggerDemo: true });
      }
    }
  });

  // ==================== REMOTE SYNC (LONG-POLLING, PROXY-SAFE) ====================
  let lastRemoteSeq = null;
  let remoteStopped = false;
  let remoteAbort = null;
  const presenterPollId = `p_${Math.random().toString(36).slice(2, 10)}`;

  function setRemoteIndicator(mode) {
    if (!remoteSyncDot) return;
    if (mode === 'off') {
      remoteSyncDot.hidden = true;
      remoteSyncDot.classList.remove('is-live', 'is-fallback');
      return;
    }
    remoteSyncDot.hidden = false;
    remoteSyncDot.classList.toggle('is-live', mode === 'live');
    remoteSyncDot.classList.toggle('is-fallback', mode === 'retry');
    remoteSyncDot.title = mode === 'live'
      ? '스마트폰 리모컨 실시간 연결됨'
      : '스마트폰 리모컨 재연결 중';
  }

  function syncTimerFromRemote(state) {
    if (typeof state.timer_remaining === 'number') {
      remainingSeconds = state.timer_remaining;
    }
    const wantRunning = Boolean(state.timer_running);
    if (wantRunning !== timerRunning) {
      if (timerInterval) {
        window.clearInterval(timerInterval);
        timerInterval = null;
      }
      timerRunning = wantRunning;
      if (timerRunning) {
        timerInterval = window.setInterval(() => {
          remainingSeconds -= 1;
          renderTimer();
        }, 1000);
      }
    }
    renderTimer();
  }

  function toggleCurrentSlideZoom() {
    if (reelZoomModal && !reelZoomModal.hidden) {
      closeReelZoom();
      return;
    }
    if (discordZoomModal && !discordZoomModal.hidden) {
      setDiscordZoomOpen(false);
      return;
    }
    const activeSlide = getSlides()[currentIndex];
    if (!activeSlide) return;
    const reelTrigger = activeSlide.querySelector('[data-reel-zoom]');
    if (reelTrigger) {
      openReelZoom(reelTrigger.dataset.reelZoom);
      return;
    }
    if (activeSlide.querySelector('[data-dc-zoom-open]')) {
      setDiscordZoomOpen(true);
    }
  }

  function applyRemoteState(state, { initial = false } = {}) {
    if (!state || typeof state.seq !== 'number') return;
    if (lastRemoteSeq !== null && state.seq <= lastRemoteSeq) return;

    const firstSync = lastRemoteSeq === null;
    lastRemoteSeq = state.seq;

    if (initial || firstSync) {
      if (state.seq > 0) {
        if (typeof state.slide === 'number' && state.slide !== currentIndex) {
          goToSlide(state.slide);
        }
        syncTimerFromRemote(state);
      }
      return;
    }

    syncTimerFromRemote(state);
    const action = state.last_action || '';

    if (action === 'next' || action === 'prev' || action === 'goto') {
      if (!overviewModal.hidden) setOverviewOpen(false);
      if (typeof state.slide === 'number') {
        if (state.slide !== currentIndex) {
          goToSlide(state.slide);
        } else {
          render({ triggerDemo: false });
        }
      }
    } else if (action === 'replay') {
      const activeSlide = getSlides()[currentIndex];
      const demoName = activeSlide && activeSlide.dataset.walkthrough;
      if (demoName) {
        playWalkthrough(demoName);
      }
    } else if (action === 'notes_toggle') {
      notesOpen = !notesOpen;
      render({ triggerDemo: false });
    } else if (action === 'overview_toggle') {
      setOverviewOpen(overviewModal.hidden);
    } else if (action === 'zoom_toggle') {
      toggleCurrentSlideZoom();
    }
  }

  async function startRemoteSyncLoop() {
    let failures = 0;

    while (!remoteStopped) {
      const url = lastRemoteSeq === null
        ? `./api/presentation/remote/state?role=presenter&poll_id=${encodeURIComponent(presenterPollId)}`
        : `./api/presentation/remote/state?role=presenter&poll_id=${encodeURIComponent(presenterPollId)}&since=${encodeURIComponent(String(lastRemoteSeq))}&wait=10`;
      try {
        remoteAbort = new AbortController();
        const res = await fetch(url, { cache: 'no-store', signal: remoteAbort.signal });
        if (res.status === 404) {
          setRemoteIndicator('off');
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        failures = 0;
        setRemoteIndicator('live');
        if (data && data.state) {
          applyRemoteState(data.state, { initial: lastRemoteSeq === null });
        }
      } catch (_err) {
        if (remoteStopped) return;
        failures += 1;
        setRemoteIndicator(failures >= 6 ? 'off' : 'retry');
        const delayMs = Math.min(4000, 500 * failures);
        await new Promise((r) => window.setTimeout(r, delayMs));
      } finally {
        remoteAbort = null;
      }
    }
  }

  window.addEventListener('beforeunload', () => {
    remoteStopped = true;
    if (remoteAbort) {
      try { remoteAbort.abort(); } catch (_err) {}
    }
  });

  parseInitialLocation();
  renderTimer();
  render({ triggerDemo: true });
  startRemoteSyncLoop();
})();
