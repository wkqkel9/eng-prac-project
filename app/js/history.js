(() => {
  const navLinks = [...document.querySelectorAll('[data-learning-link]')];
  const sections = [...document.querySelectorAll('[data-learning-section]')];
  const historyList = document.querySelector('#historyList');
  const historyMessage = document.querySelector('#historyMessage');
  const filterButtons = [...document.querySelectorAll('[data-history-filter]')];
  const resetHistoryButton = document.querySelector('#btnResetHistory');
  const resetConfirmBox = document.querySelector('#historyResetConfirm');
  const confirmResetHistoryButton = document.querySelector('#btnConfirmResetHistory');
  const cancelResetHistoryButton = document.querySelector('#btnCancelResetHistory');
  const learningGroup = document.querySelector('#sidebarLearningGroup');
  const adminGroup = document.querySelector('#sidebarAdminGroup');
  const sidebarToggle = document.querySelector('#sidebarToggle');
  const sidebarClose = document.querySelector('#sidebarClose');
  const sidebarOverlay = document.querySelector('#sidebarOverlay');
  const mobileCurrentView = document.querySelector('#mobileCurrentView');

  if (!historyList || !historyMessage) return;

  let records = [];
  let activeFilter = 'all';
  let loadedToken = null;
  let isLoading = false;
  let requestGeneration = 0;

  const VIEW_LABELS = {
    writing: '영작',
    'aws-reading': 'AWS 글 읽고 번역하기',
    interview: '면접 상황 시뮬레이션',
    intro: '소개 · 사용법',
    architecture: '아키텍처',
    history: '학습 기록',
    analysis: '학습 분석',
    notebook: '오답노트',
    'admin-report': '관리자 · 운영 보고서',
    'admin-runs': '관리자 · 실행 로그',
  };

  function isLoggedIn() {
    return Boolean(localStorage.getItem('jwt'));
  }

  function setSidebarOpen(open) {
    document.body.classList.toggle('sidebar-open', open);
    if (sidebarOverlay) sidebarOverlay.hidden = !open;
    if (sidebarToggle) sidebarToggle.setAttribute('aria-expanded', String(open));
  }
  window.closeAppSidebar = () => setSidebarOpen(false);
  window.openAppSidebar = () => setSidebarOpen(true);

  sidebarToggle?.addEventListener('click', () => {
    setSidebarOpen(!document.body.classList.contains('sidebar-open'));
  });
  sidebarClose?.addEventListener('click', () => setSidebarOpen(false));
  sidebarOverlay?.addEventListener('click', () => setSidebarOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (document.querySelector('dialog[open]')) return;
      if (document.body.classList.contains('sidebar-open')) {
        setSidebarOpen(false);
        return;
      }
      const openDialog = Array.from(document.querySelectorAll('[role="dialog"]:not([hidden])')).pop();
      if (openDialog) {
        const closeBtn = openDialog.querySelector('.auth-close, [data-close-modal], button[aria-label="닫기"]');
        if (closeBtn) closeBtn.click();
      }
    }
    if (event.key === 'Tab') {
      const openDialog = Array.from(document.querySelectorAll('[role="dialog"]:not([hidden])')).pop();
      if (openDialog) {
        const focusables = Array.from(openDialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'))
          .filter(el => el.offsetParent !== null);
        if (focusables.length) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }
    if (event.key === 'Enter' && (event.target?.id === 'authUsername' || event.target?.id === 'authPwd')) {
      event.preventDefault();
      document.getElementById('authSubmit')?.click();
    }
  });

  function parseLearningRoute(hash = location.hash) {
    if (!hash || !hash.startsWith('#learning-')) return { view: null, adminSub: null, invalid: false };
    const rest = hash.slice('#learning-'.length);
    if (['history', 'analysis', 'notebook'].includes(rest)) {
      return { view: rest, adminSub: null, invalid: false };
    }
    if (rest === 'admin') return { view: 'admin', adminSub: 'report', invalid: false };
    if (rest.startsWith('admin-')) {
      const sub = rest.slice('admin-'.length);
      if (['report', 'runs'].includes(sub)) {
        return { view: 'admin', adminSub: sub, invalid: false };
      }
    }
    return { view: null, adminSub: null, invalid: true };
  }

  window.updateMobileHeaderLabel = () => {
    if (!mobileCurrentView) return;
    const loggedIn = isLoggedIn();
    const { view, adminSub } = parseLearningRoute();
    if (loggedIn && view) {
      const key = view === 'admin' ? `admin-${adminSub || 'report'}` : view;
      mobileCurrentView.textContent = VIEW_LABELS[key] || '내 학습';
      return;
    }
    const mode = window.activePracticeMode || 'intro';
    mobileCurrentView.textContent = VIEW_LABELS[mode] || '소개 · 사용법';
  };

  function setLearningView(view) {
    const loggedIn = isLoggedIn();
    const active = Boolean(loggedIn && view);
    document.body.classList.toggle('learning-view-active', active);
    if (active) {
      document.querySelectorAll('main > .practice-lead, main > .project-intro, main > .architecture, main > .mode-section').forEach((section) => {
        section.hidden = true;
      });
    } else if (typeof window.renderPracticeMode === 'function') {
      window.renderPracticeMode();
    } else {
      const hashMode = location.hash && !location.hash.startsWith('#learning-') ? location.hash.slice(1) : '';
      const validModes = ['writing', 'aws-reading', 'interview', 'intro', 'architecture'];
      const currentMode = validModes.includes(hashMode) ? hashMode : (window.activePracticeMode || 'intro');
      document.querySelectorAll('[data-practice-mode]').forEach((section) => {
        section.hidden = section.dataset.practiceMode !== currentMode;
      });
    }
    if (learningGroup) learningGroup.hidden = !loggedIn;
    if (adminGroup) adminGroup.hidden = !loggedIn || !window.masterAccess;
    for (const link of navLinks) {
      const isAdminLink = link.dataset.learningLink === 'admin';
      link.hidden = !loggedIn || (isAdminLink && !window.masterAccess);
      link.setAttribute('aria-current', active && link.dataset.learningLink === view ? 'page' : 'false');
    }
    for (const section of sections) {
      section.hidden = !active || section.dataset.learningSection !== view;
    }
    window.renderPracticeMode?.();
    window.updateMobileHeaderLabel?.();
  }
  window.setLearningView = setLearningView;

  function viewFromLocation() {
    if (location.hash === '#learning-admin-aws') {
      history.replaceState(null, '', '#learning-admin-report');
    }
    const { view, invalid } = parseLearningRoute();
    if (invalid) {
      history.replaceState(null, '', '#intro');
      window.activePracticeMode = 'intro';
    }
    setLearningView(view);
  }

  function clearLearningData() {
    records = [];
    loadedToken = null;
    historyList.replaceChildren();
    historyMessage.textContent = '';
  }

  async function loadHistory(force = false) {
    const token = localStorage.getItem('jwt');
    if (!token || (!force && token === loadedToken) || (isLoading && !force)) return;
    const generation = ++requestGeneration;
    isLoading = true;
    historyMessage.textContent = '학습 기록을 불러오는 중...';
    try {
      const response = await window.apiFetch('/api/drill_history');
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || '학습 기록을 불러오지 못했습니다.');
      if (generation !== requestGeneration || !isLoggedIn()) return;
      records = Array.isArray(payload.history) ? payload.history : [];
      loadedToken = localStorage.getItem('jwt');
      renderHistory();
    } catch (error) {
      if (generation === requestGeneration) {
        historyMessage.textContent = error.message || '학습 기록을 불러오지 못했습니다.';
      }
    } finally {
      if (generation === requestGeneration) isLoading = false;
    }
  }

  function setResetConfirmOpen(open) {
    if (!resetConfirmBox || !resetHistoryButton) return;
    resetConfirmBox.hidden = !open;
    resetHistoryButton.hidden = open;
    if (open) {
      historyMessage.textContent = '학습 기록·분석·복습 진도와 현재 난이도가 모두 초기화됩니다. 되돌릴 수 없어요.';
      cancelResetHistoryButton?.focus();
    }
  }

  function requestResetHistory() {
    if (!isLoggedIn() || !records.length) return;
    setResetConfirmOpen(true);
  }

  async function executeResetHistory() {
    if (!isLoggedIn() || !records.length) return;

    resetHistoryButton.disabled = true;
    if (confirmResetHistoryButton) confirmResetHistoryButton.disabled = true;
    if (cancelResetHistoryButton) cancelResetHistoryButton.disabled = true;
    historyMessage.textContent = '학습 기록을 초기화하는 중...';
    try {
      const response = await window.apiFetch('/api/drill_history', { method: 'DELETE' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || '학습 기록을 초기화하지 못했습니다.');

      Object.keys(localStorage).forEach((key) => {
        if (key === 'wrong_notes' || key === 'favorite_notes' || key.startsWith('training_daily_') || key.startsWith('typing_mistake_reviewed_')) {
          localStorage.removeItem(key);
        }
      });
      records = [];
      activeFilter = 'all';
      for (const filter of filterButtons) {
        filter.setAttribute('aria-pressed', String(filter.dataset.historyFilter === 'all'));
      }
      setResetConfirmOpen(false);
      renderHistory();
      historyMessage.textContent = '학습 기록을 초기화했습니다. 새로운 영작부터 다시 기록됩니다.';
      window.dispatchEvent(new Event('learninghistoryreset'));
    } catch (error) {
      setResetConfirmOpen(false);
      historyMessage.textContent = error.message || '학습 기록을 초기화하지 못했습니다.';
    } finally {
      resetHistoryButton.disabled = !records.length;
      if (confirmResetHistoryButton) confirmResetHistoryButton.disabled = false;
      if (cancelResetHistoryButton) cancelResetHistoryButton.disabled = false;
    }
  }

  function isCorrect(record) {
    return record.outcome
      ? record.outcome === 'correct'
      : record.is_correct === true || record.is_correct === 1 || record.is_correct === 'true';
  }

  function appendText(parent, tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    parent.append(element);
    return element;
  }

  function formatDate(value) {
    if (!value) return '날짜 정보 없음';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? '날짜 정보 없음'
      : new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function feedbackItems(record) {
    if (Array.isArray(record.feedback_points)) return record.feedback_points;
    if (typeof record.feedback_points === 'string') {
      try {
        const parsed = JSON.parse(record.feedback_points);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }

  function createHistoryRow(record) {
    const row = document.createElement('tr');
    const correct = isCorrect(record);
    const points = feedbackItems(record).filter((point) => String(point).trim());
    const feedbackText = points[0] || record.missed_nuance || '';

    appendText(row, 'td', 'history-date-cell', formatDate(record.created_at));
    appendText(row, 'td', 'history-situation-cell', record.korean || '상황 정보 없음');
    appendText(row, 'td', 'history-expression-cell', record.target_expression || record.category || '기록 없음');
    appendText(row, 'td', 'history-answer-cell', record.user_text || '입력 답안 없음');
    appendText(row, 'td', 'history-corrected-cell', record.corrected_sentence || '-');

    const resultLabel = record.outcome === 'partial' ? '부분 정답' : correct ? '정답' : '오답';
    const resultCell = appendText(row, 'td', 'history-result-cell', resultLabel);
    resultCell.dataset.correct = String(correct);
    if (feedbackText) resultCell.title = feedbackText;
    return row;
  }

  function renderHistory() {
    const filteredRecords = records.filter((record) => {
      if (activeFilter === 'correct') return isCorrect(record);
      if (activeFilter === 'incorrect') return !isCorrect(record);
      return true;
    });
    historyList.replaceChildren();
    setResetConfirmOpen(false);
    if (resetHistoryButton) resetHistoryButton.disabled = !records.length;
    if (!records.length) {
      historyMessage.textContent = '아직 저장된 학습 기록이 없어요. 영작을 연습하면 여기에 쌓입니다.';
      return;
    }
    historyMessage.textContent = `최근 ${records.length}회 연습 기록`;
    if (!filteredRecords.length) {
      appendText(historyList, 'p', 'analysis-detail-copy', '이 필터에 해당하는 기록이 없습니다.');
      return;
    }
    const table = document.createElement('table');
    table.className = 'history-table';
    table.setAttribute('aria-label', '학습 기록');
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    for (const label of ['날짜', '상황', '핵심 표현', '내 답', '교정문', '판정']) {
      appendText(headerRow, 'th', '', label);
    }
    thead.append(headerRow);
    table.append(thead);

    const tbody = document.createElement('tbody');
    for (const record of filteredRecords) tbody.append(createHistoryRow(record));
    for (let i = 0; i < filteredRecords.length; i++) {
      if (filteredRecords[i].id != null) tbody.children[i].id = `record-${filteredRecords[i].id}`;
    }
    table.append(tbody);
    historyList.append(table);
  }

  for (const button of filterButtons) {
    button.addEventListener('click', () => {
      activeFilter = button.dataset.historyFilter;
      for (const filter of filterButtons) {
        filter.setAttribute('aria-pressed', String(filter === button));
      }
      renderHistory();
    });
  }
  resetHistoryButton?.addEventListener('click', requestResetHistory);
  confirmResetHistoryButton?.addEventListener('click', executeResetHistory);
  cancelResetHistoryButton?.addEventListener('click', () => {
    setResetConfirmOpen(false);
    renderHistory();
    resetHistoryButton?.focus();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && resetConfirmBox && !resetConfirmBox.hidden) {
      setResetConfirmOpen(false);
      renderHistory();
      resetHistoryButton?.focus();
    }
  });

  for (const link of navLinks) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      if (!isLoggedIn()) return;
      history.pushState(null, '', link.getAttribute('href'));
      setLearningView(link.dataset.learningLink);
      setSidebarOpen(false);
      window.dispatchEvent(new Event('learningviewchange'));
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
  }

  document.querySelectorAll('.brand').forEach((brandLink) => {
    brandLink.addEventListener('click', (event) => {
      event.preventDefault();
      history.pushState(null, '', '#intro');
      window.setPracticeMode?.('intro');
      setLearningView(null);
      setSidebarOpen(false);
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
  });

  window.addEventListener('popstate', viewFromLocation);
  window.addEventListener('hashchange', viewFromLocation);
  window.addEventListener('authchange', () => {
    if (!isLoggedIn()) {
      requestGeneration++;
      isLoading = false;
      clearLearningData();
      setLearningView(null);
      return;
    }
    viewFromLocation();
    loadHistory();
  });
  window.addEventListener('learninghistorychange', () => loadHistory(true));

  viewFromLocation();
  if (isLoggedIn()) loadHistory();
})();
