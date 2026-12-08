(() => {
  const $ = id => document.getElementById(id);
  const link = document.querySelector('[data-learning-link="admin"]');
  const adminGroup = $('sidebarAdminGroup');
  const treeToggle = $('adminTreeToggle');
  const subnav = $('adminSubnav');
  const subLinks = [...document.querySelectorAll('[data-admin-sub]')];
  const subPanels = [...document.querySelectorAll('[data-admin-panel]')];
  const runFilterButtons = [...document.querySelectorAll('[data-admin-run-filter]')];
  const backToReportBtn = $('adminBackToReport');
  const message = $('adminMessage');
  const list = $('adminRuns');
  if (!link || !message || !list) return;

  const names = {reports: '학습 요약', admin_reports: '운영 보고서', grammar: '문법 검색', review: '맞춤 복습', ai_practice: '영작', interview: '면접 연습', aws_reading: 'AWS 번역'};
  const statuses = {running: '진행 중', pending: '승인 대기', success: '완료', failed: '실패', empty: '자료 없음', blocked: '차단', cancelled: '취소'};
  const guidance = {
    failed: '안내: 기존 저장 운영 보고서는 그대로 유지됩니다. 실행 로그 확인 후 다시 시도해 주세요.',
    empty: '안내: 집계할 실행 기록이 쌓인 뒤 운영 보고서를 만들어 주세요.',
    pending: '안내: 아래 저장 전 미리보기를 검토한 뒤 승인 또는 취소를 선택해 주세요.',
  };
  const date = value => value ? new Date(value).toLocaleString('ko-KR') : '시각 정보 없음';
  const node = (parent, tag, value, className = '') => {
    const element = document.createElement(tag);
    element.textContent = value;
    if (className) element.className = className;
    parent.append(element);
    return element;
  };
  let pendingReport = null, dashboardRequest = 0;
  let allRuns = [];
  let activeRunFilter = 'all';
  let activeAdminSub = 'report';
  let adminTreeOpen = true;
  let cameFromReport = false;
  window.masterAccess = false;

  function isAdminHash(hash = location.hash) {
    return hash === '#learning-admin' || hash.startsWith('#learning-admin-');
  }

  function adminSubFromHash(hash = location.hash) {
    if (hash === '#learning-admin-aws') return 'aws';
    if (hash === '#learning-admin-runs') return 'runs';
    return 'report';
  }

  function setTreeOpen(open) {
    adminTreeOpen = open;
    if (subnav) subnav.hidden = !open;
    if (treeToggle) treeToggle.setAttribute('aria-expanded', String(open));
  }

  function syncAdminSubView(sub = adminSubFromHash()) {
    activeAdminSub = ['report', 'aws', 'runs'].includes(sub) ? sub : 'report';
    const inAdmin = isAdminHash();
    for (const panel of subPanels) {
      panel.hidden = panel.dataset.adminPanel !== activeAdminSub;
    }
    for (const item of subLinks) {
      item.setAttribute('aria-current', inAdmin && item.dataset.adminSub === activeAdminSub ? 'page' : 'false');
    }
    if (inAdmin && !adminTreeOpen) setTreeOpen(true);
    if (backToReportBtn) {
      backToReportBtn.hidden = !(activeAdminSub === 'runs' && (cameFromReport || pendingReport));
    }
    window.updateMobileHeaderLabel?.();
  }

  function navigateAdminSub(sub, {fromReport = false} = {}) {
    if (!window.masterAccess) return;
    cameFromReport = fromReport;
    const targetSub = ['report', 'aws', 'runs'].includes(sub) ? sub : 'report';
    history.pushState(null, '', `#learning-admin-${targetSub}`);
    window.setLearningView?.('admin');
    syncAdminSubView(targetSub);
    window.closeAppSidebar?.();
    if (targetSub === 'aws') loadAwsReviews();
    load();
  }

  treeToggle?.addEventListener('click', () => setTreeOpen(!adminTreeOpen));

  for (const item of subLinks) {
    item.addEventListener('click', (event) => {
      event.preventDefault();
      navigateAdminSub(item.dataset.adminSub);
      window.scrollTo({top: 0, behavior: 'auto'});
    });
  }

  backToReportBtn?.addEventListener('click', () => {
    navigateAdminSub('report');
    window.scrollTo({top: 0, behavior: 'auto'});
  });

  async function adminApi(path, body) {
    let response;
    try {
      response = await window.apiFetch(`/api/admin/${path}`, body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    } catch {
      throw new Error('서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
    let data;
    try { data = await response.json(); }
    catch { throw new Error('서버 응답을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    if (!response.ok) throw new Error(data.error || '관리자 요청을 처리하지 못했습니다.');
    return data;
  }

  const reviewForm = $('awsReviewForm');
  const reviewDate = $('awsReviewDate');
  const reviewArticles = $('awsReviewArticles');
  const reviewStatus = $('awsReviewMessage');
  const reviewRefresh = $('btnRefreshAwsReviews');
  const reviewSubmit = $('btnSubmitAwsReview');
  const reviewRecollect = $('btnRecollectAwsReview');
  let reviewRequest = 0;
  let reviewTimer, reviewBatch, currentReview, reviewDay, recollection, publishedRevision;
  const reviewDrafts = new Map();

  function reviewLink(parent, article, label) {
    const a = node(parent, 'a', label);
    a.href = article.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }

  function selectedArticles() {
    return [...reviewArticles.querySelectorAll('input:checked')].map(input => Number(input.value));
  }

  function updateReviewCount() {
    const count = selectedArticles().length;
    $('awsReviewCount').textContent = count ? `${count}개 선택` : '선택 없음 · 그대로 제출하면 선정 0개';
  }

  function renderAwsReviews({pending, batch, latest, today, current, today_publication}) {
    reviewBatch = batch;
    currentReview = current;
    reviewDay = today;
    const revision = today_publication ? `${today_publication.execution}:${today_publication.selected.join(',')}` : null;
    if (revision !== publishedRevision && revision) window.dispatchEvent(new Event('awsdailychange'));
    publishedRevision = revision;
    reviewRecollect.textContent = current ? '다시 가져오기' : '지금 가져오기';
    reviewRecollect.disabled = !today || Boolean(recollection || current?.discord_review || (current?.selected != null && !current.completed_at));
    reviewDate.replaceChildren();
    for (const entry of pending) {
      const option = node(reviewDate, 'option', `${entry.day} · ${entry.submitted ? '처리 중' : '검토 대기'}`);
      option.value = entry.day;
    }
    $('awsReviewDateField').hidden = !pending.length;
    if (batch) reviewDate.value = batch.day;
    reviewForm.hidden = !batch || batch.discord_review || batch.completed_at !== null;
    reviewArticles.querySelectorAll('.aws-review-row').forEach(row => row.remove());
    const replacingBatch = Boolean(recollection && batch?.day === recollection.day);
    reviewArticles.disabled = replacingBatch || Boolean(batch?.discord_review) || batch?.selected != null;
    reviewSubmit.disabled = reviewForm.hidden || reviewArticles.disabled;
    if (batch && !reviewForm.hidden) {
      const checked = batch.selected || reviewDrafts.get(batch.execution) || [];
      batch.articles.forEach((article, index) => {
        const row = node(reviewArticles, 'div', '', 'aws-review-row');
        const input = node(row, 'input', '');
        input.type = 'checkbox';
        input.id = `aws-review-article-${index}`;
        input.value = index;
        input.checked = checked.includes(index);
        node(row, 'label', article.title).htmlFor = input.id;
        if (article.summary) node(row, 'p', article.summary);
        reviewLink(row, article, '원문 보기 ↗');
      });
      updateReviewCount();
    }
    const result = $('awsReviewLatest');
    result.replaceChildren();
    result.hidden = !latest;
    if (latest) {
      node(result, 'h3', `${latest.day} 검토 결과 · ${latest.selected.length}개 선정`);
      if (latest.selected.length) {
        const articles = node(result, 'ul', '');
        for (const index of latest.selected) {
          const article = latest.articles[index];
          reviewLink(node(articles, 'li', ''), article, article.title);
        }
      } else {
        node(result, 'p', '선정한 글이 없습니다.');
      }
    }
    if (recollection) reviewStatus.textContent = 'AWS 글을 가져오는 중입니다…';
    else if (batch?.discord_review && !batch.completed_at) reviewStatus.textContent = 'Discord 검토 채널에서 교체 요청이나 목록 반영을 기다리고 있습니다.';
    else if (batch?.selected != null && !batch.completed_at) reviewStatus.textContent = '검토를 제출했습니다. n8n에서 결과를 확정하는 중입니다.';
    else reviewStatus.textContent = pending.length ? `검토 대기 목록 ${pending.length}건` : '검토할 목록이 없습니다.';
  }

  async function loadAwsReviews(day = reviewDate?.value, quiet = false) {
    if (!reviewForm || !window.masterAccess) return;
    const token = localStorage.getItem('jwt');
    const request = ++reviewRequest;
    const isCurrent = () => request === reviewRequest && token === localStorage.getItem('jwt');
    clearTimeout(reviewTimer);
    if (!quiet) reviewStatus.textContent = 'AWS 글을 불러오는 중…';
    reviewRefresh.disabled = reviewSubmit.disabled = reviewRecollect.disabled = true;
    let waitForResult = quiet;
    try {
      let data = await adminApi('aws-reviews' + (day ? `?day=${encodeURIComponent(day)}` : ''));
      if (!isCurrent()) return;
      if (day && (!data.batch || data.batch.completed_at) && data.pending.length) {
        data = await adminApi('aws-reviews');
        if (!isCurrent()) return;
      }
      let collectionExpired = false;
      if (recollection) {
        if (data.today === recollection.day && data.current && data.current.execution !== recollection.revision) {
          reviewDrafts.delete(recollection.revision);
          recollection = null;
          data.batch = data.current;
        } else if (Date.now() >= recollection.deadline || data.today !== recollection.day) {
          recollection = null;
          collectionExpired = true;
        }
      }
      renderAwsReviews(data);
      if (collectionExpired) reviewStatus.textContent = '새 목록을 아직 확인하지 못했습니다. 새로고침하거나 다시 가져와 주세요.';
      waitForResult = Boolean(recollection || data.batch?.discord_review && !data.batch.completed_at) || data.pending.some(batch => batch.submitted);
    } catch (error) {
      if (isCurrent()) {
        reviewStatus.textContent = error.message;
        reviewSubmit.disabled = reviewArticles.disabled || reviewDate.value !== day;
        if (recollection && Date.now() >= recollection.deadline) {
          recollection = null;
          waitForResult = false;
        }
        reviewRecollect.disabled = !reviewDay || Boolean(recollection || currentReview?.discord_review);
      }
    } finally {
      if (isCurrent()) {
        reviewRefresh.disabled = false;
        if (waitForResult && !document.hidden && isAdminHash() && activeAdminSub === 'aws') {
          reviewTimer = setTimeout(() => loadAwsReviews(reviewDate.value, true), 3500);
        }
      }
    }
  }

  reviewRefresh?.addEventListener('click', () => loadAwsReviews());
  reviewRecollect?.addEventListener('click', async () => {
    if (reviewRecollect.disabled) return;
    const token = localStorage.getItem('jwt');
    const revision = currentReview?.execution || null;
    recollection = {day: reviewDay, revision, deadline: Date.now() + 65000};
    ++reviewRequest;
    clearTimeout(reviewTimer);
    reviewRecollect.disabled = reviewRefresh.disabled = true;
    if (reviewBatch?.day === reviewDay) reviewArticles.disabled = reviewSubmit.disabled = true;
    reviewStatus.textContent = 'AWS 글을 가져오는 중입니다…';
    try {
      await adminApi('aws-reviews/recollect', {revision});
      if (token === localStorage.getItem('jwt')) await loadAwsReviews('', true);
    } catch (error) {
      if (token !== localStorage.getItem('jwt')) return;
      recollection = null;
      reviewStatus.textContent = error.message;
      reviewRecollect.disabled = reviewRefresh.disabled = false;
      reviewArticles.disabled = reviewBatch?.selected != null;
      reviewSubmit.disabled = !reviewBatch || reviewArticles.disabled;
    }
  });
  reviewDate?.addEventListener('change', () => {
    reviewForm.hidden = true;
    loadAwsReviews(reviewDate.value);
  });
  reviewForm?.addEventListener('change', () => {
    if (reviewBatch) reviewDrafts.set(reviewBatch.execution, selectedArticles());
    updateReviewCount();
  });
  reviewForm?.addEventListener('submit', async event => {
    event.preventDefault();
    if (reviewSubmit.disabled || !reviewBatch) return;
    const token = localStorage.getItem('jwt');
    const {day, execution: revision} = reviewBatch;
    const selected = selectedArticles();
    ++reviewRequest;
    clearTimeout(reviewTimer);
    reviewSubmit.disabled = reviewArticles.disabled = reviewDate.disabled = reviewRefresh.disabled = reviewRecollect.disabled = true;
    reviewStatus.textContent = '검토 결과를 제출하는 중…';
    try {
      await adminApi('aws-reviews/submit', {day, selected, revision});
      if (token !== localStorage.getItem('jwt')) return;
      reviewDrafts.delete(revision);
      await loadAwsReviews(day, true);
    } catch (error) {
      if (token !== localStorage.getItem('jwt')) return;
      reviewStatus.textContent = error.message;
      reviewSubmit.disabled = reviewArticles.disabled = reviewRefresh.disabled = false;
      reviewRecollect.disabled = !reviewDay || Boolean(recollection);
    } finally {
      if (token === localStorage.getItem('jwt')) reviewDate.disabled = false;
    }
  });

  function createRunRow(run) {
    const tr = document.createElement('tr');
    tr.className = 'admin-run-row';
    if (run.id) tr.id = `admin-run-${run.id}`;

    const featureLabel = names[run.feature] || '학습 작업';
    const statusLabel = statuses[run.status] || '상태 확인 중';

    const statusTd = document.createElement('td');
    statusTd.className = 'admin-run-status-cell';
    node(statusTd, 'span', statusLabel, `admin-status-pill is-${run.status || 'unknown'}`);

    const featureTd = document.createElement('td');
    featureTd.className = 'admin-run-feature-cell';
    node(featureTd, 'strong', `${featureLabel} · ${statusLabel}`);

    const timeTd = document.createElement('td');
    timeTd.className = 'admin-run-time-cell';
    node(timeTd, 'div', date(run.created_at), 'admin-run-time');
    node(timeTd, 'div', `계정 ${run.user_id || '확인 불가'}`, 'admin-run-meta');

    const detailTd = document.createElement('td');
    detailTd.className = 'admin-run-detail-cell';
    node(detailTd, 'div', run.reason || '처리 상태가 기록되었습니다.', 'admin-run-reason');
    node(detailTd, 'div', `단계 ${run.stage || '기록 없음'} · 외부 요청 ${Number(run.external_calls) || 0}회`, 'admin-run-meta');

    tr.append(statusTd, featureTd, timeTd, detailTd);
    return tr;
  }

  function renderRunsTable() {
    list.replaceChildren();
    if (!allRuns.length) {
      node(list, 'p', '아직 기록된 작업이 없습니다.', 'analysis-detail-copy');
      return;
    }
    const filtered = activeRunFilter === 'all'
      ? allRuns
      : allRuns.filter(run => run.status === activeRunFilter);
    if (!filtered.length) {
      node(list, 'p', '선택한 상태에 해당하는 실행 로그가 없습니다.', 'analysis-detail-copy');
      return;
    }
    const table = document.createElement('table');
    table.className = 'admin-runs-table';
    table.setAttribute('aria-label', '관리자 실행 로그');
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const label of ['상태', '기능', '시각 · 계정', '사유 · 단계 · 외부 요청']) {
      node(headRow, 'th', label);
    }
    thead.append(headRow);
    table.append(thead);

    const tbody = document.createElement('tbody');
    tbody.id = 'adminRunsBody';
    for (const run of filtered) tbody.append(createRunRow(run));
    table.append(tbody);
    list.append(table);
  }

  for (const btn of runFilterButtons) {
    btn.addEventListener('click', () => {
      activeRunFilter = btn.dataset.adminRunFilter;
      for (const item of runFilterButtons) {
        item.setAttribute('aria-pressed', String(item === btn));
      }
      renderRunsTable();
    });
  }

  async function highlightRun(id) {
    const token = localStorage.getItem('jwt');
    if (activeRunFilter !== 'all') {
      activeRunFilter = 'all';
      for (const item of runFilterButtons) {
        item.setAttribute('aria-pressed', String(item.dataset.adminRunFilter === 'all'));
      }
      renderRunsTable();
    }
    if (activeAdminSub !== 'runs') {
      cameFromReport = true;
      history.pushState(null, '', '#learning-admin-runs');
      window.setLearningView?.('admin');
      syncAdminSubView('runs');
    }
    let row = $(`admin-run-${id}`);
    if (!row) {
      try {
        const { run } = await adminApi(`run?id=${encodeURIComponent(id)}`);
        if (token !== localStorage.getItem('jwt')) return;
        row = $(`admin-run-${id}`);
        if (!row && run) {
          if (!allRuns.some(item => String(item.id) === String(run.id))) {
            allRuns = [run, ...allRuns];
          }
          const tbody = $('adminRunsBody');
          if (tbody) {
            row = createRunRow(run);
            tbody.prepend(row);
          } else {
            renderRunsTable();
            row = $(`admin-run-${id}`);
          }
        }
      } catch (error) {
        if (token === localStorage.getItem('jwt')) $('adminReportMessage').textContent = error.message;
        return;
      }
    }
    if (!row) return;
    document.querySelectorAll('.source-highlight').forEach(el => el.classList.remove('source-highlight'));
    row.scrollIntoView({block: 'center', behavior: 'smooth'});
    row.classList.add('source-highlight');
  }

  function renderEvidence(container, label, ids) {
    const sources = document.createElement('details');
    sources.className = 'analysis-sources-drawer';
    node(sources, 'summary', label);
    const wrap = document.createElement('div');
    wrap.className = 'source-link-grid';
    sources.addEventListener('toggle', () => {
      if (!sources.open || wrap.childElementCount > 0) return;
      for (const id of ids) {
        const button = node(wrap, 'button', `실행 기록 #${id} 보기`, 'source-link analysis-evidence-chip');
        button.type = 'button';
        button.addEventListener('click', () => highlightRun(String(id)));
      }
    });
    sources.append(wrap);
    container.append(sources);
  }

  function renderFailureComparison(container, comparison) {
    const section = node(container, 'section', '', 'admin-comparison-block');
    node(section, 'h4', '최근 7일과 직전 7일 실패 비교');
    node(section, 'p', `최근 7일 ${comparison.recent}건 · 직전 7일 ${comparison.previous}건`, 'analysis-detail-copy');
    if (!comparison.increasing.length) {
      node(section, 'p', '실패가 늘어난 기능이 없습니다.', 'analysis-detail-copy');
      return;
    }
    for (const feature of comparison.increasing) {
      const label = names[feature.feature] || '학습 작업';
      renderEvidence(section, `${label} · ${feature.previous}건 → ${feature.recent}건 (+${feature.recent - feature.previous})`, feature.source_ids);
    }
  }

  function renderAdminReport(container, report, title) {
    if (!container) return;
    container.replaceChildren();
    if (!report) {
      node(container, 'p', '아직 저장한 운영 보고서가 없습니다. 상단의 ‘운영 보고서 만들기’로 실행 기록을 집계해 미리보고 승인하세요.', 'analysis-detail-copy');
      return;
    }
    node(container, 'h3', title, 'admin-report-heading');
    const metaBar = document.createElement('div');
    metaBar.className = 'analysis-summary-meta';
    node(metaBar, 'span', report.mode === 'ai' ? 'AI 초안 · 원본 대조 완료' : '기본 집계 보고서 · 원본 대조 완료', 'analysis-verify-pill');
    node(metaBar, 'span', `집계 기준: ${date(report.basis_at)}`, 'analysis-basis-time');
    container.append(metaBar);
    node(container, 'p', report.text, 'analysis-summary-text');
    const comparison = report.draft?.metrics?.failure_comparison;
    if (comparison) renderFailureComparison(container, comparison);
    const ids = report.draft?.source_ids || [];
    renderEvidence(container, `사용한 원본 실행 기록 ${ids.length}개`, ids);
  }

  function renderAdminRunStatus(run) {
    const box = $('adminReportRunStatus');
    if (!box) return;
    box.replaceChildren();
    if (!run) { box.hidden = true; return; }
    box.hidden = false;
    box.dataset.status = run.status || 'unknown';
    const status = statuses[run.status] || run.status || '상태 확인';
    const line = document.createElement('div');
    line.className = 'analysis-run-line';
    node(line, 'span', status, `analysis-run-pill analysis-run-${run.status || 'unknown'}`);
    node(line, 'span', `최근 운영 보고서 실행 · ${date(run.created_at)}${run.reason ? ` — ${run.reason}` : ''}`, 'analysis-run-detail');
    box.append(line);
    if (guidance[run.status]) node(box, 'p', guidance[run.status], 'analysis-run-guidance');
  }

  function renderReportArea(data) {
    renderAdminReport($('adminSavedReport'), data.report, '마지막으로 저장한 운영 보고서');
    renderAdminRunStatus(data.latest_report_run);
    pendingReport = data.pending || null;
    if ($('adminReportPreviewSection')) $('adminReportPreviewSection').hidden = !pendingReport;
    if ($('adminReportPreview')) $('adminReportPreview').hidden = !pendingReport;
    if ($('adminReportDecisions')) $('adminReportDecisions').hidden = !pendingReport;
    if (pendingReport) renderAdminReport($('adminReportPreview'), pendingReport, '저장 전 미리보기');
    if (backToReportBtn) {
      backToReportBtn.hidden = !(activeAdminSub === 'runs' && (cameFromReport || pendingReport));
    }
  }

  async function load() {
    const request = ++dashboardRequest;
    const token = localStorage.getItem('jwt');
    if (!token) {
      window.masterAccess = false;
      link.hidden = true;
      if (adminGroup) adminGroup.hidden = true;
      return;
    }
    try {
      const response = await window.apiFetch('/api/admin/dashboard');
      const data = await response.json();
      if (request !== dashboardRequest || token !== localStorage.getItem('jwt')) return;
      if (response.status === 401 || response.status === 403) {
        window.masterAccess = false;
        link.hidden = true;
        if (adminGroup) adminGroup.hidden = true;
        if (isAdminHash()) { location.hash = '#writing'; }
        return;
      }
      if (!response.ok) throw new Error(data.error || '관리자 작업 현황을 불러오지 못했습니다.');
      window.masterAccess = true;
      link.hidden = false;
      if (adminGroup) adminGroup.hidden = false;
      syncAdminSubView();
      if (isAdminHash() && activeAdminSub === 'aws') loadAwsReviews();
      renderReportArea(data);
      allRuns = Array.isArray(data.runs) ? data.runs : [];
      renderRunsTable();
      message.textContent = `최근 실행 로그 ${allRuns.length}건`;
    } catch (error) {
      if (request === dashboardRequest && token === localStorage.getItem('jwt')) {
        message.textContent = error.message || '관리자 작업 현황을 불러오지 못했습니다.';
      }
    }
  }

  $('btnGenerateAdminReport')?.addEventListener('click', async () => {
    const button = $('btnGenerateAdminReport');
    if (button.disabled) return;
    button.disabled = true;
    $('adminReportMessage').textContent = '운영 실행 메타데이터를 집계하고 원본과 대조하는 중입니다…';
    try {
      const result = await adminApi('report', {request_id: crypto.randomUUID()});
      $('adminReportMessage').textContent = result.run.reason;
      await load();
    } catch (error) {
      $('adminReportMessage').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  for (const [id, approved] of [['btnApproveAdminReport', true], ['btnRejectAdminReport', false]]) {
    $(id)?.addEventListener('click', async () => {
      if (!pendingReport || $('btnApproveAdminReport').disabled) return;
      $('btnApproveAdminReport').disabled = $('btnRejectAdminReport').disabled = true;
      try {
        await adminApi('report/decision', {id: pendingReport.id, approved});
        $('adminReportMessage').textContent = approved ? '확인한 운영 보고서를 저장했습니다.' : '저장하지 않고 취소했습니다.';
        cameFromReport = false;
        await load();
      } catch (error) {
        $('adminReportMessage').textContent = error.message;
      } finally {
        $('btnApproveAdminReport').disabled = $('btnRejectAdminReport').disabled = false;
      }
    });
  }

  link.addEventListener('click', () => {
    setTreeOpen(true);
    syncAdminSubView('report');
    load();
  });
  window.addEventListener('hashchange', () => {
    if (isAdminHash()) {
      syncAdminSubView();
      if (activeAdminSub === 'aws') loadAwsReviews();
      load();
    } else {
      syncAdminSubView();
    }
  });
  window.addEventListener('popstate', () => {
    if (isAdminHash()) {
      syncAdminSubView();
      if (activeAdminSub === 'aws') loadAwsReviews();
      load();
    } else {
      syncAdminSubView();
    }
  });
  window.addEventListener('learningviewchange', () => {
    syncAdminSubView();
    if (isAdminHash()) {
      if (activeAdminSub === 'aws') loadAwsReviews();
      load();
    }
  });
  window.addEventListener('authchange', () => {
    window.masterAccess = false;
    link.hidden = true;
    if (adminGroup) adminGroup.hidden = true;
    pendingReport = null;
    allRuns = [];
    cameFromReport = false;
    activeRunFilter = 'all';
    for (const item of runFilterButtons) {
      item.setAttribute('aria-pressed', String(item.dataset.adminRunFilter === 'all'));
    }
    ++reviewRequest;
    clearTimeout(reviewTimer);
    reviewDrafts.clear();
    recollection = null; publishedRevision = null;
    if (reviewForm) {
      reviewDate.disabled = reviewRefresh.disabled = false;
      renderAwsReviews({pending: [], batch: null, latest: null});
      reviewStatus.textContent = '';
    }
    list.replaceChildren(); message.textContent = '';
    for (const id of ['adminSavedReport', 'adminReportPreview', 'adminReportRunStatus']) $(id)?.replaceChildren();
    if ($('adminReportRunStatus')) $('adminReportRunStatus').hidden = true;
    if ($('adminReportPreviewSection')) $('adminReportPreviewSection').hidden = true;
    if ($('adminReportPreview')) $('adminReportPreview').hidden = true;
    if ($('adminReportDecisions')) $('adminReportDecisions').hidden = true;
    if ($('adminReportMessage')) $('adminReportMessage').textContent = '';
    load();
  });
  setTreeOpen(true);
  if (localStorage.getItem('jwt')) load();
})();
