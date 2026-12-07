(() => {
  const $ = id => document.getElementById(id);
  if (!$('savedReport')) return;
  let savedSettings = {goal: '일상에서 자연스럽게 표현하기', topic: 'auto', level: 'auto'};
  function applySettings(settings) {
    savedSettings = settings;
    window.dispatchEvent(new CustomEvent('learningsettingschange', {detail: settings}));
  }
  let accountGeneration = 0, dashboardRequest = 0;
  let currentActive = null;
  let currentReport = null;
  const notebookState = {
    filter: 'all',
    sort: 'count',
    query: '',
    recallMode: false,
    selectedExpression: null,
    revealed: new Set(),
  };

  const loggedIn = () => Boolean(localStorage.getItem('jwt'));
  const date = value => value ? new Date(value).toLocaleString('ko-KR') : '기록 시각 없음';
  const shortDate = value => value ? new Date(value).toLocaleDateString('ko-KR', {month: 'short', day: 'numeric'}) : '';
  const modeLabels = {writing: '영작', interview: '면접 답변', translation: 'AWS 번역'};
  const modeShortLabels = {writing: '영작', interview: '면접', translation: 'AWS 번역'};
  const runStatuses = {running: '진행 중', pending: '승인 대기', success: '완료', failed: '실패', empty: '자료 없음', blocked: '차단', cancelled: '취소'};
  const runGuidance = {
    failed: '기존 검증 요약은 그대로 유지됩니다. 잠시 후 다시 시도해 주세요.',
    empty: '영작·면접·AWS 번역 중 하나 이상 학습한 뒤 요약을 갱신해 주세요.',
    blocked: '이 계정의 요약 생성 권한이 제한되어 있습니다. 관리자 권한 설정을 확인해 주세요.',
    pending: '학습 요약을 다시 생성하면 원본 검토 후 바로 표시됩니다.',
  };

  function accountKeySuffix() {
    const token = localStorage.getItem('jwt') || '';
    if (!token) return 'guest';
    try {
      const parts = token.split('.');
      if (parts.length >= 2) {
        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload?.sub) return String(payload.sub).slice(0, 24);
      }
    } catch {}
    return token.slice(0, 16);
  }
  function reviewStorageKey() {
    return `typing_mistake_reviewed_${accountKeySuffix()}`;
  }
  function loadReviewedMap() {
    try {
      const raw = JSON.parse(localStorage.getItem(reviewStorageKey()) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch { return {}; }
  }
  function saveReviewedMap(map) {
    try { localStorage.setItem(reviewStorageKey(), JSON.stringify(map)); } catch {}
  }
  function itemReviewSignature(item) {
    return `${item.count || 0}|${item.latest_at || ''}`;
  }
  function isItemReviewed(item, reviewedMap = loadReviewedMap()) {
    const saved = reviewedMap[item.expression];
    return Boolean(saved && saved === itemReviewSignature(item));
  }
  function setItemReviewed(item, checked) {
    const map = loadReviewedMap();
    if (checked) map[item.expression] = itemReviewSignature(item);
    else delete map[item.expression];
    saveReviewedMap(map);
  }

  async function api(path, body) {
    let response;
    try { response = await window.apiFetch(`/api/learning/${path}`, body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}); }
    catch { throw new Error('서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    let data;
    try { data = await response.json(); }
    catch { throw new Error('서버 응답을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    if (!response.ok) throw new Error(data.error || '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    return data;
  }
  function text(parent, tag, value, className) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.textContent = value;
    parent.append(element);
    return element;
  }
  function openView(view) {
    const link = document.querySelector(`[data-learning-link="${view}"]`);
    if (link) {
      link.click();
      return;
    }
    history.pushState(null, '', `#learning-${view}`);
    window.setLearningView?.(view);
    window.dispatchEvent(new Event('learningviewchange'));
  }
  function sourceLabel(id) {
    if (id.startsWith('interview:')) {
      const turn = Number(id.split(':')[2]);
      return Number.isInteger(turn) ? `면접 답변 기록 #${turn + 1} 열기` : '면접 기록 열기';
    }
    if (id.startsWith('translation:')) return 'AWS 번역 기록 열기';
    return `학습 기록 #${id} 열기`;
  }
  function compactSourceLabel(id) {
    if (id.startsWith('interview:')) {
      const turn = Number(id.split(':')[2]);
      return Number.isInteger(turn) ? `면접 #${turn + 1} 열기` : '면접 열기';
    }
    if (id.startsWith('translation:')) return 'AWS 번역 열기';
    return `기록 #${id} 열기`;
  }
  function clearHighlights() {
    document.querySelectorAll('.source-highlight').forEach(el => el.classList.remove('source-highlight'));
  }
  async function openSourceRecord(id) {
    const key = String(id);
    clearHighlights();
    if (key.startsWith('interview:') || key.startsWith('translation:')) {
      await window.openPracticeSource?.(key);
      return;
    }
    openView('history');
    const row = $(`record-${key}`);
    if (row) { row.scrollIntoView({block: 'center', behavior: 'smooth'}); row.classList.add('source-highlight'); }
    else $('historyMessage').textContent = '최근 목록에서 이 기록을 찾지 못했습니다. 보고서의 기준 시각과 현재 조회 범위를 확인해 주세요.';
  }
  function makeSourceButton(id, label, extraClass = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `source-link${extraClass ? ` ${extraClass}` : ''}`;
    button.textContent = label || sourceLabel(String(id));
    button.addEventListener('click', () => openSourceRecord(id));
    return button;
  }
  function fallbackEvidence(draft) {
    const metrics = draft?.metrics || {};
    const activity = metrics.activity || {writing: metrics.writing_total ?? metrics.total ?? 0};
    const corrections = metrics.corrections || {};
    const sourceIds = Array.isArray(draft?.source_ids) ? draft.source_ids.map(String) : [];
    const byMode = {
      writing: {activity_count: activity.writing || 0, correction_count: corrections.writing || 0, source_ids: [], correction_source_ids: []},
      interview: {activity_count: activity.interview || 0, correction_count: corrections.interview || 0, source_ids: [], correction_source_ids: []},
      translation: {activity_count: activity.translation || 0, correction_count: corrections.translation || 0, source_ids: [], correction_source_ids: []},
    };
    for (const id of sourceIds) {
      const mode = id.startsWith('interview:') ? 'interview' : id.startsWith('translation:') ? 'translation' : 'writing';
      byMode[mode].source_ids.push(id);
    }
    const weakItems = draft?.focus_expression
      ? [{expression: draft.focus_expression, count: Math.max(1, Object.values(corrections).reduce((a, b) => a + b, 0)), modes: Object.keys(byMode).filter(m => byMode[m].correction_count > 0), source_ids: sourceIds.slice(0, 2), examples: [], overcome: false}]
      : [];
    return {
      by_mode: byMode,
      weak_items: weakItems,
      overcome_items: [],
      recent_trend: {ready: false, writing_count: metrics.writing_total || 0, needed: 10},
    };
  }
  function selectActiveAnalysis(data) {
    const report = data.report;
    const overview = data.overview;
    const sameIds = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => String(v) === String(b[i]));
    if (report?.draft?.metrics) {
      const overviewHasNewer = overview?.metrics?.total > 0 && !sameIds(report.draft.source_ids, overview.source_ids);
      if (overviewHasNewer) {
        return {
          ...overview,
          evidence: overview.evidence || fallbackEvidence(overview),
          badge: '새 기록 반영 · 요약 갱신 가능',
          badgeTone: 'live',
        };
      }
      const sameLiveEvidence = overview?.evidence && sameIds(report.draft.source_ids, overview.source_ids) ? overview.evidence : null;
      return {
        metrics: report.draft.metrics,
        source_ids: report.draft.source_ids || [],
        focus_expression: report.draft.focus_expression || null,
        basis_at: report.basis_at,
        evidence: sameLiveEvidence || report.evidence || fallbackEvidence(report.draft),
        badge: '원본 대조 완료',
        badgeTone: 'verified',
      };
    }
    if (overview?.metrics?.total > 0) {
      return {
        ...overview,
        evidence: overview.evidence || fallbackEvidence(overview),
        badge: '실시간 3종 집계',
        badgeTone: 'live',
      };
    }
    return null;
  }

  function renderSidebarBadges(active) {
    const badge = $('sidebarNotebookBadge');
    if (!badge) return;
    const items = active?.evidence?.weak_items || [];
    if (!items.length) {
      badge.textContent = '';
      badge.hidden = true;
      return;
    }
    const reviewedMap = loadReviewedMap();
    const pending = items.filter(item => !item.overcome && !isItemReviewed(item, reviewedMap)).length;
    if (pending > 0) {
      badge.textContent = String(pending);
      badge.dataset.tone = 'pending';
      badge.hidden = false;
    } else {
      badge.textContent = '완료';
      badge.dataset.tone = 'done';
      badge.hidden = false;
    }
  }

  function openNotebookExpression(expression, options = {}) {
    if (expression) {
      notebookState.selectedExpression = expression;
      const items = currentActive?.evidence?.weak_items || [];
      const target = items.find(item => item.expression === expression);
      if (target) {
        const reviewedMap = loadReviewedMap();
        const visible = matchesFilter(target, notebookState.filter, reviewedMap) && matchesQuery(target, notebookState.query);
        if (!visible) {
          notebookState.filter = 'all';
          notebookState.query = '';
          if ($('notebookSearch')) $('notebookSearch').value = '';
        }
      }
    }
    openView('notebook');
    renderNotebookSection(currentActive);
    if (options.focusRewrite) {
      requestAnimationFrame(() => {
        const input = document.querySelector('#weakExpressions .mistake-rewrite-input');
        input?.focus();
      });
    }
  }

  function renderStats(active) {
    const container = $('analysisStats');
    if (!container) return;
    container.replaceChildren();
    if (!active?.metrics) {
      const empty = document.createElement('div');
      empty.className = 'analysis-empty-banner';
      text(empty, 'p', '분석할 학습 기록이 아직 없습니다. 영작·면접·AWS 번역 중 하나를 연습하면 지표와 오답노트가 자동으로 채워집니다.', 'analysis-detail-copy');
      container.append(empty);
      return;
    }
    const m = active.metrics;
    const activity = m.activity || {writing: m.writing_total ?? m.total ?? 0};
    const corrections = m.corrections || {};
    const totalCorrections = Object.values(corrections).reduce((sum, count) => sum + Number(count || 0), 0);
    const writingTotal = m.writing_total ?? activity.writing ?? 0;
    const weakItems = active.evidence?.weak_items || [];
    const overcomeItems = active.evidence?.overcome_items || [];
    const reviewedMap = loadReviewedMap();
    const pendingCount = weakItems.filter(item => !item.overcome && !isItemReviewed(item, reviewedMap)).length;
    const items = [
      {
        label: '전체 학습 활동',
        value: `${m.total || 0}회`,
        sub: `영작 ${writingTotal} · 면접 ${activity.interview || 0} · 번역 ${activity.translation || 0}`,
      },
      {
        label: '영작 정답률',
        value: writingTotal ? `${m.accuracy || 0}%` : '—',
        sub: writingTotal ? `${m.correct || 0} / ${writingTotal}문장 정답` : '영작 기록 없음',
      },
      {
        label: '교정 표현 · 극복',
        value: `${totalCorrections}건`,
        sub: weakItems.length
          ? `오답노트 대기 ${pendingCount}개 · 극복 ${overcomeItems.length}개`
          : (overcomeItems.length ? `극복한 표현 ${overcomeItems.length}개` : '교정 기록 없음'),
        openNotebook: weakItems.length > 0,
      },
      {
        label: active.focus_expression ? '우선 복습 표현' : '평균 답변 시간',
        value: active.focus_expression || (m.average_seconds == null ? '—' : `${m.average_seconds}초`),
        sub: active.focus_expression
          ? (m.average_seconds == null ? '오답노트에서 바로 복습' : `영작 평균 ${m.average_seconds}초`)
          : '영작 기준',
        accent: Boolean(active.focus_expression),
        openNotebook: Boolean(active.focus_expression && weakItems.length > 0),
        focusExpression: active.focus_expression || '',
      },
    ];
    for (const item of items) {
      const stat = document.createElement('div');
      stat.className = `analysis-stat${item.accent ? ' analysis-stat-accent' : ''}${item.openNotebook ? ' analysis-stat-interactive' : ''}`;
      const labelRow = document.createElement('div');
      labelRow.className = 'analysis-stat-label';
      text(labelRow, 'span', item.label);
      if (item.openNotebook) {
        text(labelRow, 'span', '오답노트 →', 'analysis-stat-cue');
        stat.setAttribute('role', 'button');
        stat.tabIndex = 0;
        const go = () => openNotebookExpression(item.focusExpression || null);
        stat.addEventListener('click', go);
        stat.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            go();
          }
        });
      }
      stat.append(labelRow);
      text(stat, 'div', item.value, 'analysis-stat-value');
      text(stat, 'div', item.sub, 'analysis-stat-sub');
      container.append(stat);
    }
  }

  function renderReviewProgress(active) {
    const strip = $('reviewProgressStrip');
    if (!strip) return;
    strip.replaceChildren();
    const items = active?.evidence?.weak_items || [];
    if (!items.length) {
      strip.hidden = true;
      return;
    }
    strip.hidden = false;
    const reviewedMap = loadReviewedMap();
    const done = items.filter(item => item.overcome || isItemReviewed(item, reviewedMap)).length;
    const total = items.length;
    const pct = Math.round((done * 100) / total);
    const remaining = total - done;

    const head = document.createElement('div');
    head.className = 'review-progress-head';
    text(head, 'span', '복습 진행률', 'review-progress-title');
    text(head, 'span', `${done} / ${total}개 완료 (${pct}%)`, 'review-progress-count');

    const track = document.createElement('div');
    track.className = 'review-progress-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', `오답노트 복습 진행률 ${pct}%`);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(total));
    track.setAttribute('aria-valuenow', String(done));
    const fill = document.createElement('div');
    fill.className = 'review-progress-fill';
    fill.style.width = `${pct}%`;
    track.append(fill);

    const subText = remaining === 0
      ? '모든 오답 표현을 복습하거나 극복했어요! 새 영작·면접·번역 연습으로 이어가 보세요.'
      : `복습 대기 중인 표현 ${remaining}개 · 오른쪽 작업창에서 바로 다시 써 보고 복습 완료를 체크해 보세요.`;
    strip.append(head, track, text(document.createElement('div'), 'p', subText, 'review-progress-sub'));
  }

  function normalizeForMatch(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/[^a-z0-9가-힣'\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function evaluateRewrite(userInput, targetText) {
    const cleanInput = normalizeForMatch(userInput);
    const cleanTarget = normalizeForMatch(targetText);
    const targetWords = cleanTarget ? cleanTarget.split(' ') : [];
    const inputWords = cleanInput ? cleanInput.split(' ') : [];
    if (!targetWords.length) return {pct: 0, tokens: [], pass: false};
    const inputBag = new Map();
    for (const w of inputWords) inputBag.set(w, (inputBag.get(w) || 0) + 1);
    let matched = 0;
    const tokens = targetWords.map(word => {
      const left = inputBag.get(word) || 0;
      if (left > 0) {
        inputBag.set(word, left - 1);
        matched++;
        return {word, ok: true};
      }
      return {word, ok: false};
    });
    const pct = Math.round((matched * 100) / targetWords.length);
    return {pct, tokens, pass: cleanInput === cleanTarget || pct >= 80};
  }

  function matchesFilter(item, filter, reviewedMap) {
    const done = Boolean(item.overcome || isItemReviewed(item, reviewedMap));
    if (filter === 'pending') return !done;
    if (filter === 'done') return done;
    if (filter === 'writing' || filter === 'interview' || filter === 'translation') {
      return Array.isArray(item.modes) && item.modes.includes(filter);
    }
    return true;
  }
  function matchesQuery(item, query) {
    if (!query) return true;
    const q = query.toLowerCase();
    const ex = item.latest_example || {};
    const fields = [
      item.expression,
      ex.prompt,
      ex.before,
      ex.user_text,
      ex.suggested,
      ex.corrected_sentence,
      ex.reason,
      ex.title,
    ];
    return fields.some(val => typeof val === 'string' && val.toLowerCase().includes(q));
  }

  function renderNotebookToolbar(active) {
    const toolbar = $('notebookToolbar');
    const tabsContainer = $('notebookModeTabs');
    if (!toolbar || !tabsContainer) return;
    const items = active?.evidence?.weak_items || [];
    if (!items.length) {
      toolbar.hidden = true;
      return;
    }
    toolbar.hidden = false;
    tabsContainer.replaceChildren();
    const reviewedMap = loadReviewedMap();
    const tabs = [
      {id: 'all', label: '전체', count: items.length},
      {id: 'pending', label: '복습 대기', count: items.filter(i => !i.overcome && !isItemReviewed(i, reviewedMap)).length},
      {id: 'writing', label: '영작', count: items.filter(i => i.modes?.includes('writing')).length},
      {id: 'interview', label: '면접', count: items.filter(i => i.modes?.includes('interview')).length},
      {id: 'translation', label: 'AWS 번역', count: items.filter(i => i.modes?.includes('translation')).length},
      {id: 'done', label: '완료·극복', count: items.filter(i => i.overcome || isItemReviewed(i, reviewedMap)).length},
    ];
    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = 'notebook-tab';
      btn.setAttribute('aria-selected', String(notebookState.filter === tab.id));
      text(btn, 'span', tab.label);
      text(btn, 'span', String(tab.count), 'notebook-tab-count');
      btn.addEventListener('click', () => {
        notebookState.filter = tab.id;
        renderNotebookSection(currentActive);
      });
      tabsContainer.append(btn);
    }
    const recallBtn = $('btnRecallMode');
    if (recallBtn) {
      recallBtn.setAttribute('aria-pressed', String(notebookState.recallMode));
    }
  }

  function renderNotebookSection(active) {
    renderSidebarBadges(active);
    renderReviewProgress(active);
    renderNotebookToolbar(active);
    renderWeakExpressions(active);
  }

  function renderMistakeDetail(detailHost, item, active, reviewedMap) {
    detailHost.replaceChildren();
    if (!item) {
      text(detailHost, 'p', '왼쪽 목록에서 복습할 표현을 선택해 주세요.', 'analysis-detail-copy');
      return;
    }
    const ex = item.latest_example || {};
    const primaryMode = ex.mode || item.modes?.[0] || 'writing';
    const isFocus = Boolean(active.focus_expression && item.expression === active.focus_expression);
    const isOvercome = Boolean(item.overcome);
    const isReviewed = isItemReviewed(item, reviewedMap);
    const isMasked = notebookState.recallMode && !notebookState.revealed.has(item.expression);

    const detail = document.createElement('article');
    detail.className = 'notebook-detail-article';
    detail.dataset.expression = item.expression;

    // 1. Header
    const top = document.createElement('div');
    top.className = 'mistake-detail-top';
    const titleGroup = document.createElement('div');
    titleGroup.className = 'mistake-card-title-group';
    const titleRow = document.createElement('div');
    titleRow.className = 'mistake-title-row';
    text(titleRow, 'h2', item.expression, 'weak-phrase');
    if (isFocus && !isOvercome) text(titleRow, 'span', '우선 복습', 'weak-focus-badge');
    if (isOvercome) {
      text(titleRow, 'span', '극복 완료', 'mistake-status-pill mistake-status-overcome');
    } else if (isReviewed) {
      text(titleRow, 'span', '복습 체크됨', 'mistake-status-pill mistake-status-reviewed');
    } else {
      text(titleRow, 'span', '복습 필요', 'mistake-status-pill mistake-status-need');
    }
    titleGroup.append(titleRow);

    const meta = document.createElement('div');
    meta.className = 'weak-evidence-meta';
    for (const mode of item.modes || []) {
      text(meta, 'span', modeShortLabels[mode] || mode, `weak-mode-tag weak-mode-${mode}`);
    }
    const statParts = [`교정 ${item.count}회`];
    if (item.writing_attempts) {
      statParts.push(`영작 ${item.writing_misses || 0}/${item.writing_attempts}회 오답`);
    }
    if (item.latest_at) {
      statParts.push(`최근 ${shortDate(item.latest_at)}`);
    }
    text(meta, 'span', statParts.join(' · '), 'weak-count-text');
    titleGroup.append(meta);

    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'mistake-check-btn';
    checkBtn.setAttribute('aria-pressed', String(isReviewed));
    checkBtn.textContent = isReviewed ? '✓ 복습 완료' : '○ 복습 체크';
    checkBtn.addEventListener('click', () => {
      setItemReviewed(item, !isReviewed);
      renderStats(currentActive);
      renderNotebookSection(currentActive);
    });
    top.append(titleGroup, checkBtn);
    detail.append(top);

    // 2. Context prompt
    if (ex.prompt) {
      const promptRow = document.createElement('div');
      promptRow.className = 'mistake-prompt-row';
      const promptTagLabel = primaryMode === 'interview' ? '면접 질문' : primaryMode === 'translation' ? 'AWS 문서' : '영작 문제';
      text(promptRow, 'span', promptTagLabel, 'mistake-prompt-tag');
      const promptText = text(promptRow, 'span', ex.prompt, 'mistake-prompt-text');
      if (primaryMode === 'interview') promptText.lang = 'en';
      detail.append(promptRow);
    }

    // 3. Flat Before -> After comparison
    const beforeText = ex.before || ex.user_text || '';
    const afterText = ex.suggested || ex.corrected_sentence || '';
    if (beforeText || afterText) {
      const diffGrid = document.createElement('div');
      diffGrid.className = 'mistake-diff-grid';

      const beforeBox = document.createElement('div');
      beforeBox.className = 'mistake-diff-col mistake-diff-before';
      const beforeLabelWrap = document.createElement('div');
      beforeLabelWrap.className = 'mistake-diff-label';
      const beforeLabel = primaryMode === 'translation'
        ? '원문 핵심 표현'
        : (ex.is_target_fallback ? '내가 쓴 문장' : '교정 전 표현');
      text(beforeLabelWrap, 'span', beforeLabel);
      beforeBox.append(beforeLabelWrap);
      const beforeValue = text(beforeBox, 'p', beforeText || '원본 기록에서 확인하세요.', 'mistake-diff-text');
      if (primaryMode !== 'translation' || /^[A-Za-z]/.test(beforeText)) beforeValue.lang = 'en';
      if (primaryMode === 'translation' && ex.user_text && ex.user_text !== beforeText) {
        text(beforeBox, 'p', `내 번역: ${ex.user_text}`, 'analysis-stat-sub');
      }

      const afterBox = document.createElement('div');
      afterBox.className = 'mistake-diff-col mistake-diff-after';
      const afterLabelWrap = document.createElement('div');
      afterLabelWrap.className = 'mistake-diff-label';
      const afterLabel = primaryMode === 'translation' ? '추천 한국어 번역' : '추천 교정';
      text(afterLabelWrap, 'span', afterLabel);
      if (afterText && !isMasked) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'mistake-copy-btn';
        copyBtn.textContent = '복사';
        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard?.writeText(afterText);
            copyBtn.textContent = '복사됨';
            setTimeout(() => { copyBtn.textContent = '복사'; }, 1400);
          } catch {
            copyBtn.textContent = '선택 복사';
          }
        });
        afterLabelWrap.append(copyBtn);
      }
      afterBox.append(afterLabelWrap);

      if (isMasked && afterText) {
        const revealBtn = document.createElement('button');
        revealBtn.type = 'button';
        revealBtn.className = 'recall-mask-btn';
        revealBtn.textContent = '추천 교정 떠올린 뒤 클릭해서 확인';
        revealBtn.addEventListener('click', () => {
          notebookState.revealed.add(item.expression);
          renderWeakExpressions(currentActive);
        });
        afterBox.append(revealBtn);
      } else {
        const afterValue = text(afterBox, 'p', afterText || '원본 기록에서 교정 문장을 확인해 주세요.', 'mistake-diff-text');
        if (primaryMode !== 'translation') afterValue.lang = 'en';
      }
      diffGrid.append(beforeBox, afterBox);
      detail.append(diffGrid);
    }

    if (ex.corrected_sentence && ex.corrected_sentence !== afterText && !isMasked) {
      if (primaryMode === 'translation' && ex.corrected_sentence.length > 130) {
        const refDetails = document.createElement('details');
        refDetails.className = 'mistake-more-drawer';
        text(refDetails, 'summary', '전체 참고 번역 펼치기');
        text(refDetails, 'p', ex.corrected_sentence, 'mistake-full-sentence');
        detail.append(refDetails);
      } else {
        const full = document.createElement('p');
        full.className = 'mistake-full-sentence';
        const fullLabel = primaryMode === 'interview' ? '추천 답변 예시 · ' : primaryMode === 'translation' ? '참고 번역 · ' : '완성 추천 문장 · ';
        text(full, 'strong', fullLabel);
        const span = text(full, 'span', ex.corrected_sentence, primaryMode !== 'translation' ? 'en-sentence' : '');
        if (primaryMode !== 'translation') span.lang = 'en';
        detail.append(full);
      }
    }

    // 4. Coach reason callout
    if (ex.reason) {
      const reasonBox = document.createElement('div');
      reasonBox.className = 'mistake-reason-box';
      text(reasonBox, 'span', '교정 이유', 'mistake-reason-tag');
      text(reasonBox, 'p', ex.reason, 'mistake-reason-text');
      detail.append(reasonBox);
    }

    // 5. Built-in Quick Rewrite Practice (directly ready in the detail pane)
    const targetForRewrite = afterText || ex.corrected_sentence || item.expression;
    const drawer = document.createElement('div');
    drawer.className = 'mistake-rewrite-drawer';
    const dHead = document.createElement('div');
    dHead.className = 'mistake-rewrite-head';
    text(dHead, 'strong', primaryMode === 'translation' ? '바로 다시 번역해 보기' : '바로 다시 써 보기');
    const hintBtn = document.createElement('button');
    hintBtn.type = 'button';
    hintBtn.className = 'mistake-rewrite-hint-btn';
    hintBtn.textContent = '힌트 보기';
    dHead.append(hintBtn);
    drawer.append(dHead);

    const hintBox = text(drawer, 'p', '', 'mistake-rewrite-hint');
    hintBox.hidden = true;
    hintBtn.addEventListener('click', () => {
      hintBox.hidden = !hintBox.hidden;
      const words = targetForRewrite.split(/\s+/);
      const preview = words.length > 3 ? `${words.slice(0, Math.ceil(words.length / 2)).join(' ')} …` : targetForRewrite;
      hintBox.textContent = `힌트: ${preview}`;
      hintBtn.textContent = hintBox.hidden ? '힌트 보기' : '힌트 숨기기';
    });

    const form = document.createElement('form');
    form.className = 'mistake-rewrite-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'mistake-rewrite-input';
    input.autocomplete = 'off';
    input.maxLength = 400;
    input.placeholder = primaryMode === 'translation' ? '자연스러운 한국어 번역을 입력해 보세요' : '자연스러운 영어 표현/문장을 입력해 보세요';
    if (primaryMode !== 'translation') input.lang = 'en';
    const submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'mistake-rewrite-submit';
    submitBtn.textContent = '바로 확인';
    form.append(input, submitBtn);
    drawer.append(form);

    const resultBox = document.createElement('div');
    resultBox.className = 'mistake-rewrite-result';
    resultBox.hidden = true;
    drawer.append(resultBox);

    form.addEventListener('submit', event => {
      event.preventDefault();
      const attempt = input.value.trim();
      if (!attempt) return;
      const evalRes = evaluateRewrite(attempt, targetForRewrite);
      resultBox.replaceChildren();
      resultBox.hidden = false;

      const scoreRow = document.createElement('div');
      scoreRow.className = `mistake-rewrite-score ${evalRes.pass ? 'is-pass' : 'is-retry'}`;
      text(scoreRow, 'span', evalRes.pass
        ? `잘 썼어요! 핵심 일치율 ${evalRes.pct}%`
        : `조금만 더 다듬어 보세요 · 핵심 일치율 ${evalRes.pct}%`);
      if (evalRes.pass && !isReviewed) {
        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'analysis-inline-link';
        doneBtn.textContent = '복습 완료로 체크하기';
        doneBtn.addEventListener('click', () => {
          setItemReviewed(item, true);
          renderStats(currentActive);
          renderNotebookSection(currentActive);
        });
        scoreRow.append(doneBtn);
      }
      resultBox.append(scoreRow);

      const tokenRow = document.createElement('div');
      tokenRow.className = 'rewrite-token-row';
      for (const tok of evalRes.tokens) {
        text(tokenRow, 'span', tok.word, `rewrite-tok ${tok.ok ? 'rewrite-tok-ok' : 'rewrite-tok-miss'}`);
      }
      resultBox.append(tokenRow);
      text(resultBox, 'p', `추천 답안: ${targetForRewrite}`, 'analysis-stat-sub');
    });
    detail.append(drawer);

    // 6. More examples
    const moreExamples = (item.examples || []).slice(1);
    if (moreExamples.length) {
      const moreDetails = document.createElement('details');
      moreDetails.className = 'mistake-more-drawer';
      text(moreDetails, 'summary', `이 표현의 다른 교정 사례 ${moreExamples.length}건 더 보기`);
      const moreList = document.createElement('div');
      moreList.className = 'mistake-more-list';
      for (const extra of moreExamples) {
        const row = document.createElement('div');
        row.className = 'mistake-more-item';
        const tag = `${modeShortLabels[extra.mode] || extra.mode}${extra.created_at ? ` · ${shortDate(extra.created_at)}` : ''}`;
        text(row, 'strong', tag);
        if (extra.before || extra.suggested) {
          text(row, 'span', `${extra.before || extra.user_text || ''} → ${extra.suggested || extra.corrected_sentence || ''}`);
        }
        if (extra.reason) text(row, 'span', extra.reason, 'analysis-stat-sub');
        moreList.append(row);
      }
      moreDetails.append(moreList);
      detail.append(moreDetails);
    }

    // 7. Footer actions + source evidence links
    const footer = document.createElement('div');
    footer.className = 'mistake-card-footer';
    const primaryActions = document.createElement('div');
    primaryActions.className = 'mistake-primary-actions';

    if (primaryMode === 'writing' && ex.prompt && window.startMistakeDrill) {
      const drillBtn = document.createElement('button');
      drillBtn.type = 'button';
      drillBtn.className = 'mistake-action-btn';
      drillBtn.textContent = '영작에서 바로 풀기';
      drillBtn.addEventListener('click', () => {
        window.startMistakeDrill({
          korean: ex.prompt,
          corrected_sentence: ex.corrected_sentence || ex.suggested || '',
          target_expression: ex.target_expression || item.expression,
          expression_id: ex.expression_id || '',
          category: ex.category || '오답 복습',
        });
      });
      primaryActions.append(drillBtn);
    } else if ((primaryMode === 'interview' || primaryMode === 'translation') && window.startPracticeFromMistake) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'mistake-action-btn';
      jumpBtn.textContent = primaryMode === 'interview' ? '면접 다시 연습' : 'AWS 글 다시 번역';
      jumpBtn.addEventListener('click', () => {
        window.startPracticeFromMistake({
          mode: primaryMode,
          scenario: ex.scenario || '',
          article_id: ex.article_id || '',
          title: ex.title || '',
          expression: item.expression,
        });
      });
      primaryActions.append(jumpBtn);
    }

    const sourceActions = document.createElement('div');
    sourceActions.className = 'weak-evidence-actions';
    for (const sourceId of item.source_ids || []) {
      sourceActions.append(makeSourceButton(sourceId, sourceLabel(String(sourceId)), 'analysis-evidence-chip'));
    }
    footer.append(primaryActions, sourceActions);
    detail.append(footer);
    detailHost.append(detail);
  }

  function renderWeakExpressions(active) {
    const container = $('weakExpressions');
    if (!container) return;
    container.replaceChildren();
    const allItems = active?.evidence?.weak_items || [];
    if (!allItems.length) {
      text(container, 'p', '아직 교정이 기록된 표현이 없습니다. 영작·면접·AWS 번역에서 교정이 쌓이면 오답노트에 자동으로 정리돼요.', 'analysis-detail-copy');
      return;
    }
    const reviewedMap = loadReviewedMap();
    let filtered = allItems.filter(item => matchesFilter(item, notebookState.filter, reviewedMap) && matchesQuery(item, notebookState.query));
    if (notebookState.sort === 'recent') {
      filtered = [...filtered].sort((a, b) => String(b.latest_at || '').localeCompare(String(a.latest_at || '')) || b.count - a.count);
    } else {
      filtered = [...filtered].sort((a, b) => b.count - a.count || a.expression.localeCompare(b.expression));
    }

    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'overcome-empty';
      text(empty, 'p', '선택한 필터나 검색어에 해당하는 오답 표현이 없어요. 필터를 ‘전체’로 바꾸거나 검색어를 지워 보세요.');
      container.append(empty);
      return;
    }

    let selectedItem = filtered.find(item => item.expression === notebookState.selectedExpression);
    if (!selectedItem) {
      selectedItem = filtered[0];
      notebookState.selectedExpression = selectedItem.expression;
    }

    const split = document.createElement('div');
    split.className = 'notebook-split';

    const master = document.createElement('div');
    master.className = 'notebook-master';
    master.setAttribute('role', 'listbox');
    master.setAttribute('aria-label', '오답 표현 목록');

    const detailHost = document.createElement('div');
    detailHost.className = 'notebook-detail';

    for (const item of filtered) {
      const isSelected = item.expression === selectedItem.expression;
      const isFocus = Boolean(active.focus_expression && item.expression === active.focus_expression);
      const isOvercome = Boolean(item.overcome);
      const isReviewed = isItemReviewed(item, reviewedMap);

      const rowBtn = document.createElement('button');
      rowBtn.type = 'button';
      rowBtn.className = `notebook-list-item${isSelected ? ' is-selected' : ''}${isOvercome ? ' is-overcome' : ''}${isReviewed && !isOvercome ? ' is-reviewed' : ''}`;
      rowBtn.dataset.expression = item.expression;
      rowBtn.setAttribute('role', 'option');
      rowBtn.setAttribute('aria-selected', String(isSelected));

      const topLine = document.createElement('div');
      topLine.className = 'notebook-list-top';
      const dot = document.createElement('span');
      dot.className = `notebook-status-dot ${isOvercome ? 'is-overcome' : isReviewed ? 'is-reviewed' : 'is-need'}`;
      dot.setAttribute('aria-hidden', 'true');
      topLine.append(dot);
      text(topLine, 'strong', item.expression, 'notebook-list-phrase');
      if (isFocus && !isOvercome) text(topLine, 'span', '우선', 'weak-focus-badge');
      rowBtn.append(topLine);

      const subLine = document.createElement('div');
      subLine.className = 'notebook-list-meta';
      const modesText = (item.modes || []).map(m => modeShortLabels[m] || m).join(' · ');
      text(subLine, 'span', `${modesText}${modesText ? ' · ' : ''}교정 ${item.count}회`);
      text(subLine, 'span', isOvercome ? '극복' : isReviewed ? '완료' : '대기', 'notebook-list-state');
      rowBtn.append(subLine);

      rowBtn.addEventListener('click', () => {
        notebookState.selectedExpression = item.expression;
        renderWeakExpressions(currentActive);
      });
      master.append(rowBtn);
    }

    renderMistakeDetail(detailHost, selectedItem, active, reviewedMap);
    split.append(master, detailHost);
    container.append(split);
  }

  function renderOvercome(active) {
    const container = $('overcomeExpressions');
    if (!container) return;
    container.replaceChildren();
    const items = active?.evidence?.overcome_items || [];
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'overcome-empty';
      text(empty, 'p', '아직 극복한 표현이 기록되지 않았어요. 오답노트에 올라온 영작 표현을 다시 풀어 정답을 맞히면 여기에 ‘극복 완료’ 기록이 자동으로 쌓입니다.');
      container.append(empty);
      return;
    }
    const list = document.createElement('div');
    list.className = 'overcome-list';
    for (const item of items) {
      const row = document.createElement('article');
      row.className = 'overcome-row';

      const head = document.createElement('div');
      head.className = 'overcome-row-head';
      const left = document.createElement('div');
      left.className = 'overcome-row-title';
      text(left, 'strong', item.expression, 'overcome-phrase');
      text(left, 'span', '극복 완료', 'overcome-badge');
      head.append(left);
      const right = document.createElement('div');
      right.className = 'overcome-foot';
      text(right, 'span', `오답 ${item.miss_count}회 → 정답 ${item.correct_count}회`);
      if (item.overcome_source_id) {
        right.append(makeSourceButton(item.overcome_source_id, `극복 기록 #${item.overcome_source_id} 열기`, 'analysis-inline-link'));
      }
      head.append(right);
      row.append(head);

      const compare = document.createElement('div');
      compare.className = 'overcome-compare';
      if (item.before_sentence) {
        const bRow = document.createElement('div');
        bRow.className = 'overcome-line';
        text(bRow, 'span', '예전 오답 · ', 'overcome-label');
        const bText = text(bRow, 'span', item.before_sentence, 'overcome-before');
        bText.lang = 'en';
        compare.append(bRow);
      }
      if (item.after_sentence) {
        const aRow = document.createElement('div');
        aRow.className = 'overcome-line';
        text(aRow, 'span', '최근 정답 · ', 'overcome-label');
        const aText = text(aRow, 'span', item.after_sentence, 'overcome-after');
        aText.lang = 'en';
        compare.append(aRow);
      }
      row.append(compare);
      list.append(row);
    }
    container.append(list);
  }

  function renderCharts(active) {
    const container = $('reportCharts');
    const badge = $('analysisBasisBadge');
    if (badge) {
      if (active?.badge) {
        badge.textContent = active.badge;
        badge.dataset.tone = active.badgeTone || 'verified';
        badge.hidden = false;
      } else {
        badge.hidden = true;
      }
    }
    container.replaceChildren();
    if (!active?.metrics) {
      text(container, 'p', '영작·면접·AWS 번역 기록이 쌓이면 유형별 활동과 교정 분포를 차트로 볼 수 있어요.', 'analysis-detail-copy');
      return;
    }
    const metrics = active.metrics;
    const activity = metrics.activity || {writing: metrics.writing_total ?? metrics.total ?? 0};
    const corrections = metrics.corrections || {};
    const byMode = active.evidence?.by_mode || {};
    const panels = [
      {
        title: '유형별 학습 활동',
        unit: '회',
        tone: 'activity',
        items: ['writing', 'interview', 'translation'].map(mode => ({
          mode,
          label: modeLabels[mode],
          value: mode === 'writing' ? (activity.writing ?? metrics.writing_total ?? 0) : (activity[mode] || 0),
          sourceId: byMode[mode]?.source_ids?.[0] || null,
          sourceText: byMode[mode]?.source_ids?.[0] ? compactSourceLabel(byMode[mode].source_ids[0]) : null,
        })),
      },
      {
        title: '유형별 교정 표현',
        unit: '건',
        tone: 'correction',
        items: ['writing', 'interview', 'translation'].map(mode => ({
          mode,
          label: modeLabels[mode],
          value: corrections[mode] || 0,
          sourceId: byMode[mode]?.correction_source_ids?.[0] || null,
          sourceText: byMode[mode]?.correction_source_ids?.[0] ? `교정 ${compactSourceLabel(byMode[mode].correction_source_ids[0])}` : null,
        })),
      },
    ];
    for (const panel of panels) {
      const group = document.createElement('section');
      group.className = `report-chart report-chart-${panel.tone}`;
      text(group, 'h3', panel.title);
      const maximum = Math.max(1, ...panel.items.map(item => item.value));
      for (const item of panel.items) {
        const row = document.createElement('div');
        row.className = 'analysis-bar-row';
        const head = document.createElement('div');
        head.className = 'analysis-bar-head';
        const labelWrap = document.createElement('div');
        labelWrap.className = 'analysis-bar-label-wrap';
        text(labelWrap, 'span', item.label, 'analysis-bar-label');
        text(labelWrap, 'strong', `${item.value}${panel.unit}`, 'analysis-bar-value');
        head.append(labelWrap);
        if (item.value > 0 && item.sourceId) {
          head.append(makeSourceButton(item.sourceId, item.sourceText, 'analysis-inline-link'));
        }
        const track = document.createElement('div');
        track.className = 'analysis-bar-track';
        track.setAttribute('role', 'progressbar');
        track.setAttribute('aria-label', `${panel.title} ${item.label}: ${item.value}${panel.unit}`);
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', String(maximum));
        track.setAttribute('aria-valuenow', String(item.value));
        const fill = document.createElement('div');
        fill.className = `analysis-bar-fill analysis-bar-fill-${panel.tone}`;
        fill.style.width = item.value > 0 ? `${Math.max(8, Math.round((item.value / maximum) * 100))}%` : '0%';
        track.append(fill);
        row.append(head, track);
        group.append(row);
      }
      container.append(group);
    }
  }

  function renderTrend(active) {
    const container = $('recentTrend');
    if (!container) return;
    container.replaceChildren();
    const trend = active?.evidence?.recent_trend;
    if (!trend) {
      container.hidden = true;
      return;
    }
    container.hidden = false;
    const head = document.createElement('div');
    head.className = 'analysis-trend-head';
    text(head, 'strong', '최근 영작 정답률 흐름');
    if (trend.ready) {
      const sign = trend.diff > 0 ? '+' : '';
      const tone = trend.diff > 0 ? 'up' : trend.diff < 0 ? 'down' : 'flat';
      const badge = text(head, 'span', trend.diff === 0 ? '변화 없음' : `${sign}${trend.diff}%p`, `analysis-trend-pill analysis-trend-${tone}`);
      badge.setAttribute('aria-label', `정답률 변화 ${badge.textContent}`);
      container.append(head);
      const body = document.createElement('div');
      body.className = 'analysis-trend-body';
      const direction = trend.diff > 0 ? '올랐어요' : trend.diff < 0 ? '내려갔어요' : '같아요';
      text(body, 'p', `최근 5회 정답률은 ${trend.recent_rate}%, 직전 5회는 ${trend.previous_rate}%예요. (${Math.abs(trend.diff)}%p ${direction})`, 'analysis-detail-copy');
      if (trend.recent_source_ids?.[0]) {
        body.append(makeSourceButton(trend.recent_source_ids[0], `최근 영작 #${trend.recent_source_ids[0]} 열기`, 'analysis-inline-link'));
      }
      container.append(body);
    } else {
      text(head, 'span', `${trend.writing_count || 0} / ${trend.needed || 10}회`, 'analysis-trend-count');
      container.append(head);
      text(container, 'p', '영작 기록이 10회 이상 쌓이면 최근 5회와 직전 5회의 정답률 변화를 비교해 보여드려요.', 'analysis-detail-copy');
    }
  }

  function renderReport(container, report) {
    container.replaceChildren();
    if (!report) {
      text(container, 'p', '아직 검증 저장된 학습 요약이 없습니다. 상단의 ‘내 학습 요약 보기’를 누르면 세 가지 학습 기록을 원본과 대조해 요약으로 저장합니다.', 'analysis-detail-copy');
      return;
    }
    const metaBar = document.createElement('div');
    metaBar.className = 'analysis-summary-meta';
    text(metaBar, 'span', report.mode === 'ai' ? 'AI 작성 · 원본 검토 완료' : '기본 집계 · 원본 검토 완료', 'analysis-verify-pill');
    text(metaBar, 'span', `학습 기준: ${date(report.basis_at)}`, 'analysis-basis-time');
    container.append(metaBar);

    text(container, 'p', report.text, 'analysis-summary-text');

    const sources = document.createElement('details');
    sources.className = 'analysis-sources-drawer';
    text(sources, 'summary', `사용한 원본 기록 ${report.draft.source_ids.length}개`);
    const grid = document.createElement('div');
    grid.className = 'source-link-grid';
    for (const id of report.draft.source_ids) {
      grid.append(makeSourceButton(String(id), sourceLabel(String(id)), 'analysis-evidence-chip'));
    }
    sources.append(grid);
    container.append(sources);
  }

  function renderRunStatus(run) {
    const box = $('reportRunStatus');
    if (!box) return;
    box.replaceChildren();
    if (!run) { box.hidden = true; return; }
    box.hidden = false;
    box.dataset.status = run.status || 'unknown';
    const status = runStatuses[run.status] || run.status || '상태 확인';
    const line = document.createElement('div');
    line.className = 'analysis-run-line';
    text(line, 'span', status, `analysis-run-pill analysis-run-${run.status || 'unknown'}`);
    const currentMessage = $('reportMessage')?.textContent?.trim();
    const showReason = run.reason && run.reason !== currentMessage;
    text(line, 'span', `${date(run.created_at)}${showReason ? ` · ${run.reason}` : ''}`, 'analysis-run-detail');
    box.append(line);
    if (runGuidance[run.status]) {
      text(box, 'p', runGuidance[run.status], 'analysis-run-guidance');
    }
  }

  function renderDashboard(data) {
    const active = selectActiveAnalysis(data);
    currentActive = active;
    currentReport = data.report || null;
    renderStats(active);
    renderNotebookSection(active);
    renderOvercome(active);
    renderCharts(active);
    renderTrend(active);
    renderReport($('savedReport'), data.report);
    renderRunStatus(data.latest_report_run);
  }

  $('btnGoNotebook')?.addEventListener('click', () => openView('notebook'));
  $('notebookSearch')?.addEventListener('input', event => {
    notebookState.query = event.target.value.trim();
    renderWeakExpressions(currentActive);
  });
  $('notebookSort')?.addEventListener('change', event => {
    notebookState.sort = event.target.value;
    renderWeakExpressions(currentActive);
  });
  $('btnRecallMode')?.addEventListener('click', () => {
    notebookState.recallMode = !notebookState.recallMode;
    notebookState.revealed.clear();
    renderNotebookSection(currentActive);
  });

  async function loadDashboard() {
    if (!loggedIn()) return;
    const generation = accountGeneration;
    const request = ++dashboardRequest;
    try { const data = await api('dashboard'); if (generation === accountGeneration && request === dashboardRequest) renderDashboard(data); }
    catch (error) { if (generation === accountGeneration) $('reportMessage').textContent = error.message; }
  }
  async function loadSettings() {
    if (!loggedIn()) {
      try {
        const values = JSON.parse(localStorage.getItem('writing_preferences') || 'null');
        if (values && typeof values.topic === 'string' && ['auto', 'A2', 'B1', 'B1+', 'B2', 'B2+'].includes(values.level)) applySettings({...savedSettings, ...values});
      } catch {}
      return;
    }
    const generation = accountGeneration;
    try {
      const {settings} = await api('settings');
      if (generation !== accountGeneration) return;
      applySettings(settings);
      return settings;
    } catch (error) { if (generation === accountGeneration && $('writingSettingsMessage')) $('writingSettingsMessage').textContent = error.message; }
  }
  window.saveLearningSettings = async values => {
    const generation = accountGeneration;
    const {settings} = await api('settings', values);
    if (generation !== accountGeneration) throw new Error('계정이 변경됐습니다. 현재 계정에서 다시 저장해 주세요.');
    applySettings(settings);
    return settings;
  };
  window.persistTrainingSettings = async values => {
    if (!loggedIn()) {
      const settings = {...savedSettings, topic: values.topic, level: values.level};
      localStorage.setItem('writing_preferences', JSON.stringify({topic: settings.topic, level: settings.level}));
      applySettings(settings);
      return;
    }
    await window.saveLearningSettings({...savedSettings, topic: values.topic, level: values.level});
  };

  async function generateReport() {
    if ($('btnGenerateReport').disabled) return;
    $('btnGenerateReport').disabled = true;
    const generation = accountGeneration;
    $('reportMessage').textContent = '기록을 집계하고 원본과 대조하는 중입니다…';
    try {
      const result = await api('report', {request_id: crypto.randomUUID(), auto_approve: true});
      if (generation !== accountGeneration) return;
      $('reportMessage').textContent = result.run.reason;
    } catch (error) { if (generation === accountGeneration) $('reportMessage').textContent = error.message; }
    finally {
      if (generation === accountGeneration) await loadDashboard();
      $('btnGenerateReport').disabled = false;
    }
  }
  $('btnGenerateReport').addEventListener('click', generateReport);

  function pickPriorityMistake(active) {
    const items = active?.evidence?.weak_items || [];
    if (!items.length) return null;
    const reviewedMap = loadReviewedMap();
    const isPending = item => !item.overcome && !isItemReviewed(item, reviewedMap);
    const focusExpr = active?.focus_expression;
    if (focusExpr) {
      const focusPending = items.find(item => item.expression === focusExpr && isPending(item));
      if (focusPending) return {item: focusPending, allDone: false};
    }
    const pendingSorted = items
      .filter(isPending)
      .sort((a, b) => b.count - a.count || a.expression.localeCompare(b.expression));
    if (pendingSorted.length) return {item: pendingSorted[0], allDone: false};
    const focusAny = focusExpr ? items.find(item => item.expression === focusExpr) : null;
    return {item: focusAny || items[0], allDone: true};
  }

  async function openPriorityMistakeReview() {
    const msgEl = $('notebookMessage') || $('reportMessage');
    if (!loggedIn()) {
      if (msgEl) msgEl.textContent = '로그인하면 오답노트에서 우선 복습 표현을 바로 열어 연습할 수 있어요.';
      return;
    }
    const generation = accountGeneration;
    if (!currentActive) await loadDashboard();
    if (generation !== accountGeneration) return;
    const picked = pickPriorityMistake(currentActive);
    if (!picked) {
      openView('notebook');
      if (msgEl) msgEl.textContent = '아직 복습할 오답 표현이 없습니다. 영작·면접·AWS 번역에서 교정이 쌓이면 오답노트에서 바로 복습할 수 있어요.';
      return;
    }
    const {item, allDone} = picked;
    openNotebookExpression(item.expression, {focusRewrite: true});
    if (msgEl) {
      msgEl.textContent = allDone
        ? `모든 오답 표현을 이미 복습했어요! 대표 표현 ‘${item.expression}’을 다시 써 볼 수 있게 열었어요.`
        : `우선 복습 표현 ‘${item.expression}’을 열었어요. 오른쪽 입력창에서 바로 다시 써 보거나 복습 체크해 보세요.`;
    }
  }

  $('btnReportReview')?.addEventListener('click', async () => {
    $('btnReportReview').disabled = true;
    try {
      await openPriorityMistakeReview();
    } finally { $('btnReportReview').disabled = false; }
  });
  window.runLearningRequest = async action => {
    if (action.learning_report) { openView('analysis'); await generateReport(); return '학습 분석에서 세 가지 연습의 요약과 분포를 확인해 주세요.'; }
  };
  window.learningSettingsReady = loadSettings();
  async function restoreReview() {
    if (!loggedIn()) return;
    const generation = accountGeneration;
    try {
      const {plan} = await api('review');
      if (plan && generation === accountGeneration) {
        window.dispatchEvent(new CustomEvent('learningreviewrestore', {detail: plan}));
        $('reportMessage').textContent = `이어 할 복습 계획: ‘${plan.expression}’ ${plan.size}문장. 도우미에서 “시작” 또는 “취소”라고 답해 주세요.`;
      }
    } catch { /* Dashboard and normal practice remain available without a pending plan. */ }
  }
  restoreReview();
  loadDashboard();
  window.addEventListener('learningviewchange', loadDashboard);
  window.addEventListener('learninghistorychange', loadDashboard);
  window.addEventListener('learninghistoryreset', loadDashboard);
  window.addEventListener('authchange', () => {
    accountGeneration++;
    currentActive = null;
    currentReport = null;
    if ($('sidebarNotebookBadge')) { $('sidebarNotebookBadge').textContent = ''; $('sidebarNotebookBadge').hidden = true; }
    notebookState.filter = 'all';
    notebookState.query = '';
    notebookState.recallMode = false;
    notebookState.selectedExpression = null;
    notebookState.revealed.clear();
    if ($('notebookSearch')) $('notebookSearch').value = '';
    for (const id of ['analysisStats', 'reviewProgressStrip', 'reportCharts', 'weakExpressions', 'overcomeExpressions', 'recentTrend', 'savedReport', 'reportRunStatus']) $(id)?.replaceChildren();
    if ($('reportRunStatus')) $('reportRunStatus').hidden = true;
    if ($('reviewProgressStrip')) $('reviewProgressStrip').hidden = true;
    if ($('notebookToolbar')) $('notebookToolbar').hidden = true;
    if ($('analysisBasisBadge')) $('analysisBasisBadge').hidden = true;
    savedSettings = {goal: '일상에서 자연스럽게 표현하기', topic: 'auto', level: 'auto'};
    if ($('reportMessage')) $('reportMessage').textContent = '';
    if ($('notebookMessage')) $('notebookMessage').textContent = '';
    window.learningSettingsReady = loadSettings();
    if (loggedIn()) { loadDashboard(); restoreReview(); }
  });
})();
