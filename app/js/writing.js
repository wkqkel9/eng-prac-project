// app/js/writing.js - 실전 영작 스피드 훈련 & AI 피드백 엔진
(() => {
  // 2. 상태 변수
  let currentDrill = null;
  const timerLimit = 60;
  let sessionSolved = 0;
  let sessionCorrect = 0;
  let sessionTimeTotal = 0;
  let currentStreak = 0;
  let wrongNotes = JSON.parse(localStorage.getItem('wrong_notes') || '[]');
  let favoriteNotes = JSON.parse(localStorage.getItem('favorite_notes') || '[]');

  let timerInterval = null;
  let remainingSeconds = timerLimit;
  let timerRunning = false;
  let isWaitingNext = false;
  let startTime = null;
  let submittedTime = null;

  let learnedExpressions = [];
  let controlsReady = false;
  let practiceBusy = false;
  let settings = { mode: 'normal', level: 'auto', topic: 'auto' };
  let reviewQueue = [];
  let reviewIndex = 0;
  let pendingReview = null;
  let focusReview = null;
  const levels = ['A2', 'B1', 'B1+', 'B2', 'B2+'];

  window.hasPendingReview = () => Boolean(pendingReview);

  window.startMistakeDrill = (item) => {
    if (!item || !item.korean) return false;
    if (trialRequiresLogin()) {
      showPracticeGate();
      return false;
    }
    const drill = {
      korean: item.korean,
      category: item.category || "오답 복습",
      reference_answer: item.corrected_sentence || item.suggested || "",
      target_expression: item.target_expression || item.expression || "",
      expression_id: item.expression_id || "",
      cefr_level: item.cefr_level || "B1",
      question_type: "review",
      training_mode: "review",
    };
    focusReview = null;
    settings = { ...settings, mode: "wrong" };
    reviewQueue = [drill, ...reviewQueue.filter(q => q.korean !== drill.korean)];
    reviewIndex = 0;
    renderSettings();
    if (window.setPracticeMode) window.setPracticeMode("writing");
    else if (location.hash.startsWith("#learning-")) location.hash = "";
    showReviewQuestion();
    expandStatus.textContent = `오답노트 바로 복습 · ‘${drill.target_expression || "선택 문장"}’ 표현을 다시 영작해 보세요.`;
    practiceContent?.scrollIntoView({ behavior: "smooth", block: "center" });
    expandInput?.focus();
    return true;
  };

  async function handleFocusedReview(action) {
    if (!localStorage.getItem('jwt')) {
      return '로그인하면 내 학습 기록으로 맞춤 복습을 추천받을 수 있어요.';
    }
    const decision = action.review_decision;
    if (decision && !pendingReview) return '먼저 맞춤 복습을 요청해 주세요.';
    practiceBusy = true;
    let data;
    try {
      const response = await window.apiFetch('/api/focused_review', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(decision ? {
          thread_id: pendingReview.thread_id, approved: decision === 'start',
        } : {}),
      });
      data = await response.json();
      if (response.status === 410) pendingReview = null;
      if (!response.ok) return data.error || '맞춤 복습을 준비하지 못했어요.';
    } catch {
      return '맞춤 복습 서버에 연결하지 못했어요. 잠시 후 다시 요청해 주세요.';
    } finally {
      practiceBusy = false;
    }

    if (!decision) {
      pendingReview = data.plan;
      if (!pendingReview) return '추천할 오답 표현이 아직 없어요. 일반 영작을 몇 문제 더 풀어 보세요.';
      const {expression, attempts, misses, size} = pendingReview;
      return `‘${expression}’ 문제에서 최근 ${attempts}번 중 ${misses}번 정답을 놓쳤어요. 같은 표현으로 새 문제 ${size}개를 풀어볼까요? “시작” 또는 “취소”라고 답해 주세요.`;
    }

    const proposal = pendingReview;
    pendingReview = null;
    if (!data.approved) return '맞춤 복습을 취소했어요.';
    settings.mode = 'normal';
    focusReview = { ...data.plan, expression: proposal.expression, solved: 0, correct: 0, questions: [] };
    renderSettings();
    if (location.hash.startsWith('#learning-')) location.hash = '';
    const success = await fetchAndRenderQuestion({replaceCurrent: true});
    if (!success) return '복습 계획을 시작했지만 새 문제를 받지 못했어요. “다음 문제”로 다시 시도해 주세요.';
    practiceContent?.scrollIntoView({behavior: 'smooth', block: 'center'});
    return `‘${focusReview.expression}’ 집중 복습을 시작했어요. 새 문제 ${focusReview.size}개를 풀어 보세요.`;
  }

  function renderSettings() {
    const label = document.querySelector('#trainingSettings');
    if (label && focusReview) {
      label.textContent = `맞춤 복습 · ${focusReview.expression} · ${focusReview.solved}/${focusReview.size} 완료`;
      return;
    }
    if (label) label.textContent = settings.mode === 'wrong' ? '오답 복습 · 저장된 원래 문제 · 다음 문제도 오답에서 나와요' : `일반 연습 · 난이도 ${settings.level === 'auto' ? '자동' : settings.level} · 주제 ${settings.topic === 'auto' ? '자동' : settings.topic}`;
  }

  function showReviewQuestion() {
    const note = reviewQueue[reviewIndex++ % reviewQueue.length];
    currentDrill = { ...note, training_mode: 'review' };
    applyDrillToUI(currentDrill);
    expandStatus.textContent = `오답 복습 ${((reviewIndex - 1) % reviewQueue.length) + 1}/${reviewQueue.length} · 원래 문제로 다시 풀어요`;
    return true;
  }

  window.applyTrainingCommand = async (action) => {
    if (action.learning_report) return window.runLearningRequest?.(action) || '학습 화면을 준비하는 중이에요.';
    if (action.interview_scenario || action.interview_length) return window.applyInterviewCommand?.(action) || '면접 화면을 준비하는 중이에요.';
    if (action.reading_category) return window.applyReadingCommand?.(action) || 'AWS 읽기 화면을 준비하는 중이에요.';
    if (practiceBusy) return '문제 생성이나 채점이 끝난 뒤 다시 요청해 주세요.';
    if (action.recommend_review || action.review_decision) return handleFocusedReview(action);
    if (action.finish_session) {
      focusReview = null;
      renderSettings();
      if (location.hash.startsWith('#learning-')) location.hash = '';
      openSummaryModal();
      return '오늘 훈련 결과를 열었어요.';
    }
    if (trialRequiresLogin()) {
      showPracticeGate();
      return '체험이 끝났어요. 로그인한 뒤 계속 연습해 주세요.';
    }
    if (action.next_question) {
      if (window.activePracticeMode === 'interview' || location.hash === '#interview') {
        return window.applyInterviewCommand?.(action) || '면접 화면을 준비하는 중이에요.';
      }
      if (window.activePracticeMode === 'aws-reading' || location.hash === '#aws-reading') {
        return window.applyReadingCommand?.(action) || 'AWS 읽기 화면을 준비하는 중이에요.';
      }
      if (settings.mode === 'wrong' && reviewQueue.length < 2) {
        return '다른 오답 문제가 없어요. 새 문제를 풀려면 “일반 연습 시작해 줘”라고 말해 주세요.';
      }
      if (location.hash.startsWith('#learning-')) location.hash = '';
      const success = await fetchAndRenderQuestion({ replaceCurrent: true });
      if (!success) return '다른 문제를 준비하지 못했어요. 잠시 후 다시 요청해 주세요.';
      practiceContent?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return settings.mode === 'wrong' ? '다음 오답 문제로 바꿨어요.' : '다른 문제로 바꿨어요.';
    }
    if (settings.mode === 'wrong' && !action.mode && (action.level || action.topic)) {
      return '오답 복습은 저장된 원래 문제로 진행해요. “일반 연습 시작해 줘”로 돌아온 뒤 난이도와 주제를 바꿔 주세요.';
    }
    const next = { ...settings, ...action };
    if (next.mode === 'wrong' && (action.level || action.topic)) {
      return '오답 복습은 원래 문제로 진행해요. “오답노트로 연습해 줘” 또는 “일반 연습 시작해 줘”로 나눠서 요청해 주세요.';
    }
    if (['easier', 'harder'].includes(next.level)) {
      const base = levels.indexOf(settings.level === 'auto' ? (currentDrill?.cefr_level || 'B1') : settings.level);
      next.level = levels[Math.max(0, Math.min(levels.length - 1, base + (next.level === 'easier' ? -1 : 1)))];
    }
    if (next.mode === 'wrong') {
      practiceBusy = true;
      try {
        let notes;
        if (localStorage.getItem('jwt')) {
          const response = await window.apiFetch('/api/drill_history');
          const payload = await response.json();
          if (!response.ok) throw new Error(payload.error || '오답 기록을 불러오지 못했어요.');
          const seen = new Set();
          notes = (payload.history || []).filter(note => {
            // Only the latest attempt for each question determines whether it is wrong.
            if (seen.has(note.korean)) return false;
            seen.add(note.korean);
            return note.outcome ? note.outcome !== 'correct' : ![true, 1, 'true'].includes(note.is_correct);
          });
        } else {
          notes = JSON.parse(localStorage.getItem('wrong_notes') || '[]');
        }
        const queue = notes.filter(n => n.korean && (n.corrected_sentence || n.corrected)).map(n => ({
          korean: n.korean, category: n.category || '오답 복습',
          reference_answer: n.corrected_sentence || n.corrected,
          target_expression: n.target_expression || '', expression_id: n.expression_id || '',
          cefr_level: n.cefr_level || 'B1', question_type: n.question_type || '',
        }));
        if (!queue.length) return '다시 풀 오답이 없어요. 먼저 영작을 연습해 주세요. 현재 문제는 유지할게요.';
        reviewQueue = queue;
        reviewIndex = 0;
      } catch (error) {
        return error.message || '오답 기록을 불러오지 못했어요. 현재 문제는 유지할게요.';
      } finally {
        practiceBusy = false;
      }
    }
    if (action.mode) focusReview = null;
    if (window.persistTrainingSettings && (action.topic || action.level)) {
      try { await window.persistTrainingSettings(next); }
      catch (error) { return error.message || '학습 설정을 저장하지 못했어요. 다시 시도해 주세요.'; }
    }
    settings = next;
    renderSettings();
    if (location.hash.startsWith('#learning-')) location.hash = '';
    const success = await fetchAndRenderQuestion();
    document.querySelector('#practiceContent')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return success
      ? (settings.mode === 'wrong' ? `오답 ${reviewQueue.length}개로 복습을 시작했어요. 다음 문제도 오답에서 나와요. 난이도와 주제는 원래 문제 그대로예요.` : `난이도 ${settings.level === 'auto' ? '자동' : settings.level}, 주제 ${settings.topic === 'auto' ? '자동' : settings.topic}로 문제를 준비했어요.`)
      : '설정은 적용했지만 문제를 준비하지 못했어요. 잠시 후 “새 문제 줘”로 다시 시도해 주세요.';
  };
  const dailyStatsKey = `training_daily_${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' })}`;
  let dailyStats = JSON.parse(localStorage.getItem(dailyStatsKey) || '{"solved":0,"correct":0,"timeTotal":0,"expressions":[]}');

  // DOM Elements
  const koreanPrompt = document.querySelector('#koreanPrompt');
  const clock = document.querySelector('#clock');
  const clockSeconds = document.querySelector('#clockSeconds');
  const expandInput = document.querySelector('#expandInput');
  const expandForm = document.querySelector('#expandForm');
  const expandStatus = document.querySelector('#expandStatus');
  const feedbackContainer = document.querySelector('#feedbackContainer');
  const feedbackTitle = document.querySelector('#feedbackTitle');
  const correctedSentence = document.querySelector('#correctedSentence');
  const feedbackReason = document.querySelector('#feedbackReason');
  const btnToggleFavorite = document.querySelector('#btnToggleFavorite');
  const btnNextDrill = document.querySelector('#btnNextDrill');
  const btnRetryQuestion = document.querySelector('#btnRetryQuestion');
  const btnSubmitAnswer = document.querySelector('#btnSubmitAnswer');

  const progressText = document.querySelector('#progressText');
  const nudgeBanner = document.querySelector('#nudgeBanner');
  const nudgeText = document.querySelector('#nudgeText');

  const practiceContent = document.querySelector('#practiceContent');
  const btnFinishSession = document.querySelector('#btnFinishSession');
  const btnSampleAnswer = document.querySelector('#btnSampleAnswer');
  const expandCharCount = document.querySelector('#expandCharCount');
  const summaryModal = document.querySelector('#summaryModal');
  const btnCloseSummary = document.querySelector('#btnCloseSummary');
  const btnSummaryContinue = document.querySelector('#btnSummaryContinue');
  let pendingWrongClear = false;

  function updateCharCount() {
    if (!expandCharCount || !expandInput) return;
    const maxLen = Number(expandInput.maxLength) > 0 ? Number(expandInput.maxLength) : 500;
    const len = (expandInput.value || '').length;
    expandCharCount.textContent = `${len} / ${maxLen}`;
    if (len >= maxLen) expandCharCount.dataset.state = 'limit';
    else if (len >= Math.floor(maxLen * 0.9)) expandCharCount.dataset.state = 'warning';
    else delete expandCharCount.dataset.state;
  }

  // 3. 초기화 및 이벤트 리스너 설정
  async function init() {
    setupControls();
    await window.learningSettingsReady;
    if (window.activePracticeMode && window.activePracticeMode !== 'writing') return;
    if (location.hash.startsWith('#learning-')) return;
    if (practiceBusy || currentDrill) return;
    if (practiceContent) practiceContent.hidden = false;
    updateProgress();
    await fetchAndRenderQuestion();
  }

  // AI로 문제 받아오기 (실패 시 에러 표시)
  async function fetchAndRenderQuestion({ replaceCurrent = false } = {}) {
    if (practiceBusy) return false;
    if (settings.mode === 'wrong' && reviewQueue.length) return showReviewQuestion();
    practiceBusy = true;
    const review = focusReview;
    const previousQuestion = (replaceCurrent || review) ? currentDrill?.korean : null;
    let slowTimer = null;
    if (!previousQuestion) {
      currentDrill = null;
      koreanPrompt.textContent = '⏳ AI가 새 문제를 생성하는 중...';
      feedbackContainer.hidden = true;
      expandInput.value = '';
      expandInput.disabled = true;
      btnRetryQuestion.hidden = true;
      if (btnSampleAnswer) btnSampleAnswer.hidden = true;
      btnSubmitAnswer.hidden = true;
      expandStatus.textContent = '문제가 준비되면 답안을 입력할 수 있어요.';
      isWaitingNext = false;
      resetTimer();
      slowTimer = typeof setTimeout === 'function' ? setTimeout(() => {
        if (practiceBusy && !currentDrill) {
          koreanPrompt.textContent = '⏳ 서버를 깨우는 중이에요. 10~30초 정도 걸릴 수 있으니 잠시만 기다려 주세요...';
        }
      }, 3000) : null;
    }

    try {
      const res = await window.practiceFetch('/api/generate_question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(previousQuestion ? { previous_question: previousQuestion } : {}),
          ...(review ? { focus_expression_id: review.expression_id, focus_questions: review.questions } : {}),
          cefr_level: settings.level,
          topic: settings.topic
        })
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (previousQuestion) return false;
        showQuestionError(payload.error || '문제를 가져오지 못했어요.');
        return false;
      }
      if (!payload.korean) {
        if (previousQuestion) return false;
        showQuestionError('받아온 문제 형식을 확인하지 못했어요.');
        return false;
      }

      currentDrill = payload;
      if (review) {
        currentDrill.focusReview = review;
        // Only the last three prompts are needed when asking for a different situation.
        review.questions = [...review.questions, payload.korean].slice(-3);
      }
      applyDrillToUI(currentDrill);
      updateProgress();
      return true;
    } catch {
      if (previousQuestion) return false;
      showQuestionError('문제 서버에 연결하지 못했어요.');
      return false;
    } finally {
      if (slowTimer && typeof clearTimeout === 'function') clearTimeout(slowTimer);
      practiceBusy = false;
    }
  }

  function showQuestionError(message) {
    koreanPrompt.textContent = message;
    expandStatus.textContent = '문제 다시 받기 버튼으로 다시 시도해 주세요.';
    btnRetryQuestion.hidden = false;
  }

  function applyDrillToUI(drill) {
    koreanPrompt.textContent = drill.korean || '';
    expandInput.value = '';
    expandInput.disabled = false;
    updateCharCount();
    btnRetryQuestion.hidden = true;
    if (btnSampleAnswer) {
      btnSampleAnswer.disabled = false;
      btnSampleAnswer.hidden = false;
    }
    btnSubmitAnswer.hidden = false;
    feedbackContainer.hidden = true;
    expandStatus.textContent = '입력창을 누르면 60초가 시작돼요.';
    isWaitingNext = false;
    const isFav = favoriteNotes.some(f => f.korean === drill.korean);
    renderFavoriteButton(isFav);
    resetTimer();
  }

  function setupControls() {
    if (controlsReady) return;
    controlsReady = true;
    // 입력창 포커스 시 타이머 가동
    expandInput.addEventListener('focus', () => {
      if (!practiceBusy && currentDrill && !trialRequiresLogin() && !timerRunning && !isWaitingNext && submittedTime === null && remainingSeconds > 0) startTimer();
    });
    expandInput.addEventListener('input', () => {
      updateCharCount();
      if (trialRequiresLogin()) {
        stopTimer();
        showPracticeGate();
      }
    });

    // 폼 제출 (Enter)
    expandForm.addEventListener('submit', e => {
      e.preventDefault();
      handleSubmit();
    });

    expandInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        if (!e.repeat) handleSubmit();
      }
    });

    // 다음 문제 버튼
    btnNextDrill.addEventListener('click', () => nextDrill());
    btnRetryQuestion.addEventListener('click', nextDrill);
    if (btnSampleAnswer) {
      btnSampleAnswer.addEventListener('click', () => {
        if (!currentDrill || expandInput.disabled || practiceBusy) return;
        if (trialRequiresLogin()) {
          stopTimer();
          showPracticeGate();
          return;
        }
        const sample = currentDrill.reference_answer || currentDrill.sample_answer || currentDrill.answer || currentDrill.english || 'I will check the schedule and get back to you soon.';
        expandInput.value = sample;
        updateCharCount();
        expandInput.focus();
        expandStatus.textContent = '예시 문장이 입력됐어요 · Enter 또는 답안 제출을 눌러 보세요.';
      });
    }

    // 즐겨찾기 토글
    btnToggleFavorite.addEventListener('click', toggleFavorite);
    btnFinishSession.addEventListener('click', openSummaryModal);
    btnCloseSummary.addEventListener('click', () => summaryModal.hidden = true);
    summaryModal.addEventListener('click', e => {
      if (e.target === summaryModal) summaryModal.hidden = true;
    });
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !summaryModal.hidden) summaryModal.hidden = true;
      });
    }
    btnSummaryContinue.addEventListener('click', () => {
      summaryModal.hidden = true;
      nextDrill();
    });

  }

  // 4. 타이머 관리
  function startTimer() {
    startTime ??= Date.now();
    timerRunning = true;
    clock.dataset.running = 'true';

    const updateTimer = () => {
      remainingSeconds = Math.max(0, timerLimit - Math.floor((Date.now() - startTime) / 1000));
      clockSeconds.textContent = String(remainingSeconds);
      clock.style.setProperty('--timer-progress', String(Math.round((remainingSeconds / timerLimit) * 100)));
      clock.setAttribute('aria-label', `남은 시간 ${remainingSeconds}초`);
      if (remainingSeconds <= 10) clock.dataset.phase = 'urgent';
      else if (remainingSeconds <= 20) clock.dataset.phase = 'warning';
      else clock.dataset.phase = 'normal';

      if (remainingSeconds <= 0) {
        stopTimer();
        expandStatus.textContent = '⏱️ 시간이 종료되었어요! 작성한 답안을 Enter를 눌러 확인해 보세요.';
      }
    };
    updateTimer();
    if (timerRunning) timerInterval = setInterval(updateTimer, 1000);
  }

  function resetTimer() {
    stopTimer();
    startTime = null;
    submittedTime = null;
    remainingSeconds = timerLimit;
    clockSeconds.textContent = String(timerLimit);
    clock.dataset.phase = 'normal';
    clock.style.setProperty('--timer-progress', '100');
    clock.setAttribute('aria-label', `남은 시간 ${timerLimit}초`);
  }

  function stopTimer() {
    clearInterval(timerInterval);
    timerRunning = false;
    clock.dataset.running = 'false';
  }

  // 5. 문제 렌더링
  // 6. 답안 제출 및 평가 (Local & Server 하이브리드)
  async function handleSubmit() {
    if (practiceBusy || !currentDrill) return;
    if (trialRequiresLogin()) {
      stopTimer();
      showPracticeGate();
      return;
    }

    if (isWaitingNext) {
      nextDrill();
      return;
    }

    const text = expandInput.value.trim();
    if (!text) {
      expandStatus.textContent = '문장을 먼저 입력해 주세요!';
      expandInput.focus();
      return;
    }

    stopTimer();
    practiceBusy = true;
    submittedTime ??= Math.min(timerLimit, Math.max(1, Math.round((Date.now() - (startTime ?? Date.now())) / 1000)));
    btnSubmitAnswer.disabled = true;
    if (btnSampleAnswer) btnSampleAnswer.disabled = true;
    expandStatus.textContent = 'AI 분석 중...';

    // 평가 요청 (AI 서버 우선 ➔ 최소 폴백)
    let evalResult = null;
    try {
      const token = localStorage.getItem('jwt');
      const res = await window.practiceFetch('/api/assess', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          korean: currentDrill.korean,
          target_expression: currentDrill.target_expression,
          reference_answer: currentDrill.reference_answer || '',
          category: currentDrill.category || '',
          user_text: text,
          time_spent: submittedTime,
          expression_id: currentDrill.expression_id || '',
          training_mode: currentDrill.training_mode || '',
          question_type: currentDrill.question_type || '',
          cefr_level: currentDrill.cefr_level || 'B1'
        })
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw new Error(error.error || '채점하지 못했습니다. 답안을 유지했으니 다시 제출해 주세요.');
      }
      evalResult = await res.json();
      if (!evalResult || !['correct', 'partial', 'incorrect'].includes(evalResult.outcome)) {
        throw new Error('채점 응답을 확인하지 못했습니다. 다시 제출해 주세요.');
      }
      if (token) window.dispatchEvent(new Event('learninghistorychange'));
    } catch (error) {
      expandStatus.textContent = error.message || '채점 서버에 연결하지 못했습니다. 다시 제출해 주세요.';
      return;
    } finally {
      btnSubmitAnswer.disabled = false;
      if (btnSampleAnswer) btnSampleAnswer.disabled = false;
      practiceBusy = false;
    }

    renderFeedback(evalResult, text, submittedTime);
  }

  // 피드백 카드 렌더링
  function renderFeedback(res, userText, timeSpent) {
    feedbackContainer.hidden = false;
    btnSubmitAnswer.hidden = true;
    if (btnSampleAnswer) btnSampleAnswer.hidden = true;
    isWaitingNext = true;

    sessionSolved++;
    sessionTimeTotal += timeSpent;
    dailyStats.solved++;
    dailyStats.timeTotal += timeSpent;


    const outcome = res.outcome || (res.is_correct ? 'correct' : 'incorrect');
    if (outcome === 'correct') {
      sessionCorrect++;
      dailyStats.correct++;
      currentStreak++;
      feedbackTitle.textContent = '정답';
      feedbackTitle.style.color = '#27ae60';
    } else {
      currentStreak = 0;
      feedbackTitle.textContent = outcome === 'partial' ? '부분 정답' : '오답';
      feedbackTitle.style.color = outcome === 'partial' ? '#a45b10' : '#a93525';

      // 오답 노트에 추가
      addWrongNote({
        id: currentDrill.id,
        category: currentDrill.category,
        korean: currentDrill.korean,
        userText: userText,
        corrected: res.corrected_sentence,
        reason: res.short_reason,
        target_expression: currentDrill.target_expression,
        expression_id: currentDrill.expression_id,
        cefr_level: currentDrill.cefr_level,
        question_type: currentDrill.question_type
      });
    }

    correctedSentence.textContent = res.corrected_sentence || currentDrill.reference_answer;
    renderFeedbackPoints(res.feedback_points, res.short_reason, res.corrections);

    if (currentDrill.target_expression && !learnedExpressions.includes(currentDrill.target_expression)) {
      learnedExpressions.push(currentDrill.target_expression);
    }
    if (currentDrill.target_expression && !dailyStats.expressions.includes(currentDrill.target_expression)) {
      dailyStats.expressions.push(currentDrill.target_expression);
    }
    localStorage.setItem(dailyStatsKey, JSON.stringify(dailyStats));

    updateProgress();
    expandStatus.textContent = 'Enter를 누르면 다음 문제로 즉시 넘어갑니다 ➔';
    if (focusReview && currentDrill.focusReview === focusReview) {
      focusReview.solved++;
      if (outcome === 'correct') focusReview.correct++;
      if (focusReview.solved === focusReview.size) {
        const { expression, solved, correct } = focusReview;
        focusReview = null;
        expandStatus.textContent = `‘${expression}’ 복습 완료 · ${solved}문제 중 ${correct}문제 정답. Enter로 일반 연습을 이어가세요.`;
      }
      renderSettings();
    }

  }

  // 7. 다음 문제로 이동 (AI에서 새 문제 받아옴)
  function nextDrill() {
    fetchAndRenderQuestion().then(ready => { if (ready) expandInput.focus(); });
  }

  // 8. 동기부여 넛지 및 프로그레스 갱신
  function updateProgress() {
    if (localStorage.getItem('jwt')) {
      progressText.textContent = `오늘 ${dailyStats.solved}문장`;
      return;
    }
    const trial = window.practiceTrial.get('writing');
    progressText.textContent = trial ? `체험 ${trial.used}/${trial.limit}문장` : '체험 횟수 확인 중…';
  }

  function trialRequiresLogin() {
    const trial = window.practiceTrial.get('writing');
    return !localStorage.getItem('jwt') && trial && trial.used >= trial.limit;
  }

  function showPracticeGate() {
    window.practiceTrial.showGate();
  }

  function updateBadges() {
    // 오답은 자동 복습 큐에서 관리하며 별도 설정 버튼으로 표시하지 않는다.
  }

  // 9. 즐겨찾기 토글
  async function toggleFavorite() {
    if (!currentDrill) return;
    const idx = favoriteNotes.findIndex(f => f.korean === currentDrill.korean);
    let isFav = false;
    if (idx >= 0) {
      favoriteNotes.splice(idx, 1);
      renderFavoriteButton(false);
      isFav = false;
    } else {
      favoriteNotes.push({
        id: currentDrill.id,
        category: currentDrill.category,
        korean: currentDrill.korean,
        expression: currentDrill.target_expression,
        reference: currentDrill.reference_answer
      });
      renderFavoriteButton(true);
      isFav = true;
    }
    localStorage.setItem('favorite_notes', JSON.stringify(favoriteNotes));
  }

  function renderFavoriteButton(isFav) {
    btnToggleFavorite.classList.toggle('active', isFav);
    btnToggleFavorite.textContent = isFav ? '★' : '☆';
    btnToggleFavorite.setAttribute('aria-pressed', String(isFav));
    btnToggleFavorite.setAttribute('aria-label', isFav ? '즐겨찾기에서 제거' : '즐겨찾기에 보관');
    btnToggleFavorite.title = btnToggleFavorite.getAttribute('aria-label');
  }

  function renderFeedbackPoints(points, fallbackReason, corrections = []) {
    const items = Array.isArray(points) && points.length
      ? points
      : String(fallbackReason || '').split(/\n+/).filter(Boolean);
    feedbackReason.replaceChildren();
    (items.length ? items : ['교정문을 참고해 다음 문장에서 다시 시도해 보세요.']).slice(0, 3).forEach(point => {
      const item = document.createElement('p');
      item.className = 'feedback-point';
      item.textContent = point;
      feedbackReason.appendChild(item);
    });
    if (Array.isArray(corrections)) for (const correction of corrections.slice(0, 3)) {
      if (!correction || typeof correction.expression !== 'string' || typeof correction.suggested !== 'string') continue;
      const item = document.createElement('p'); item.className = 'feedback-point';
      item.textContent = `${correction.expression} → ${correction.suggested}${correction.reason ? ` · ${correction.reason}` : ''}`;
      feedbackReason.appendChild(item);
    }
  }

  // 10. 오답 노트 관리
  function addWrongNote(note) {
    if (!wrongNotes.some(w => w.korean === note.korean)) {
      wrongNotes.unshift(note);
      if (wrongNotes.length > 50) wrongNotes.pop();
      localStorage.setItem('wrong_notes', JSON.stringify(wrongNotes));
      updateBadges();
    }
  }

  function openWrongModal() {
    const container = document.querySelector('#wrongListContainer');
    container.innerHTML = '';
    if (wrongNotes.length === 0) {
      container.innerHTML = '<div style="color:var(--muted); text-align:center; padding:24px;">아직 오답 기록이 없어요! 아주 잘하고 계십니다 👏</div>';
    } else {
      wrongNotes.forEach((w, idx) => {
        const item = document.createElement('div');
        item.className = 'summary-item';
        item.style.borderLeftColor = '#e74c3c';
        item.innerHTML = `
          <div style="font-size:11px; color:#e74c3c; font-weight:700;">${escapeHtml(w.category || '')}</div>
          <div style="font-weight:700; color:var(--ink); margin:2px 0;">${escapeHtml(w.korean)}</div>
          <div style="font-size:12px; color:var(--muted); text-decoration:line-through;">내 답안: ${escapeHtml(w.userText)}</div>
          <div style="font-size:13px; color:#27ae60; font-weight:600;">모범: ${escapeHtml(w.corrected)}</div>
          <div style="font-size:11px; color:#666; margin-top:2px;">이유: ${escapeHtml(w.reason)}</div>
        `;
        container.appendChild(item);
      });
    }
    wrongModal.hidden = false;
  }

  function clearWrongNotes() {
    if (!wrongNotes.length) {
      pendingWrongClear = false;
      return;
    }
    if (!pendingWrongClear) {
      pendingWrongClear = true;
      const container = document.querySelector('#wrongListContainer');
      if (container) {
        const notice = document.createElement('div');
        notice.style.cssText = 'color:var(--danger); font-size:12px; font-weight:600; text-align:center; padding:8px 0;';
        notice.textContent = '한 번 더 누르면 오답 노트가 모두 초기화됩니다.';
        container.prepend(notice);
      }
      return;
    }
    pendingWrongClear = false;
    wrongNotes = [];
    localStorage.removeItem('wrong_notes');
    updateBadges();
    wrongModal.hidden = true;
  }

  function retryWrongNotes() {
    if (wrongNotes.length === 0) {
      const container = document.querySelector('#wrongListContainer');
      if (container) {
        container.innerHTML = '<div style="color:var(--muted); text-align:center; padding:24px;">다시 풀 오답이 없습니다.</div>';
      }
      return;
    }
    wrongModal.hidden = true;
    const targetWrong = wrongNotes[0];
    currentDrill = {
      category: `[오답 복습] ${targetWrong.category || ''}`,
      korean: targetWrong.korean,
      target_expression: '오답 복습 표현',
      reference_answer: targetWrong.corrected,
      hint: targetWrong.reason
    };
    applyDrillToUI(currentDrill);
    expandInput.focus();
  }

  // 11. 세션 종료 요약 모달
  function openSummaryModal() {
    stopTimer();
    document.querySelector('#sumTotalSolved').textContent = `${dailyStats.solved}개`;
    const acc = dailyStats.solved ? Math.round((dailyStats.correct / dailyStats.solved) * 100) : 0;
    document.querySelector('#sumAccuracy').textContent = `${acc}%`;
    const avg = dailyStats.solved ? Math.round(dailyStats.timeTotal / dailyStats.solved) : 0;
    document.querySelector('#sumAvgSpeed').textContent = `${avg}초`;

    const keyList = document.querySelector('#sumKeyExpressions');
    keyList.innerHTML = '';
    const uniqueExp = dailyStats.expressions.filter(Boolean);
    if (uniqueExp.length === 0) {
      keyList.innerHTML = '<div style="color:var(--muted); font-size:12px;">아직 완료한 문장이 없습니다.</div>';
    } else {
      uniqueExp.slice(0, 5).forEach(exp => {
        const item = document.createElement('div');
        item.className = 'summary-item';
        item.textContent = `✓ ${exp}`;
        keyList.appendChild(item);
      });
    }

    summaryModal.hidden = false;
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // 실행
  window.addEventListener('DOMContentLoaded', init);
  window.addEventListener('authchange', () => {
    if (localStorage.getItem('jwt')) {
      window.location.reload();
    } else {
      settings = { mode: 'normal', level: 'auto', topic: 'auto' };
      pendingReview = null;
      focusReview = null;
      reviewQueue = [];
      reviewIndex = 0;
      currentDrill = null;
      renderSettings();
      init();
    }
  });
  window.addEventListener('practicetrialchange', updateProgress);
  window.addEventListener('learninghistoryreset', () => window.location.reload());
  window.addEventListener('learningsettingschange', event => {
    settings = {...settings, level: event.detail.level, topic: event.detail.topic};
    renderSettings();
  });
  window.addEventListener('learningreviewrestore', event => { pendingReview = event.detail; });
  window.addEventListener('practicemodechange', event => {
    if (event.detail === 'writing' && !currentDrill && !practiceBusy) init();
    else if (event.detail !== 'writing') stopTimer();
  });
})();
