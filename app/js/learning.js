(() => {
  const $ = id => document.getElementById(id);
  if (!$('savedReport')) return;
  let savedSettings = {goal: '일상에서 자연스럽게 표현하기', topic: 'auto', level: 'auto'};
  function applySettings(settings) {
    savedSettings = settings;
    $('writingTopic').value = settings.topic; $('writingLevel').value = settings.level;
    window.dispatchEvent(new CustomEvent('learningsettingschange', {detail: settings}));
  }
  let pending = null, accountGeneration = 0, dashboardRequest = 0;
  const loggedIn = () => Boolean(localStorage.getItem('jwt'));
  const date = value => value ? new Date(value).toLocaleString('ko-KR') : '기록 시각 없음';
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
  function text(parent, tag, value) {
    const element = document.createElement(tag);
    element.textContent = value;
    parent.append(element);
    return element;
  }
  function openView(view) {
    const link = document.querySelector(`[data-learning-link="${view}"]`);
    link?.click();
  }
  function renderReport(container, report, title) {
    container.replaceChildren();
    if (!report) { text(container, 'p', '아직 저장한 보고서가 없습니다. 학습 후 보고서를 만들어 보세요.'); return; }
    text(container, 'h4', title);
    text(container, 'p', `학습 기준: ${date(report.basis_at)} · ${report.mode === 'ai' ? 'AI 작성 · 원본 검토 완료' : '기본 집계 보고서 · 원본 검토 완료'}`);
    text(container, 'p', report.text);
    const sources = document.createElement('details');
    text(sources, 'summary', `사용한 원본 기록 ${report.draft.source_ids.length}개`);
    for (const id of report.draft.source_ids) {
      const button = text(sources, 'button', `학습 기록 #${id} 열기`);
      button.type = 'button';
      button.className = 'source-link';
      button.addEventListener('click', () => {
        openView('history');
        const row = $(`record-${id}`);
        if (row) { row.scrollIntoView({block: 'center', behavior: 'smooth'}); row.classList.add('source-highlight'); }
        else $('historyMessage').textContent = '최근 목록에서 이 기록을 찾지 못했습니다. 보고서의 기준 시각과 현재 조회 범위를 확인해 주세요.';
      });
    }
    container.append(sources);
  }
  function renderDashboard(data) {
    renderReport($('savedReport'), data.report, '마지막으로 저장한 보고서');
    pending = data.pending;
    renderCharts(data.report || data.pending);
    $('reportPreview').hidden = !pending;
    $('reportDecisions').hidden = !pending;
    if (pending) renderReport($('reportPreview'), pending, '저장 전 미리보기');
  }
  function renderCharts(report) {
    const container = $('reportCharts');
    container.replaceChildren();
    if (!report?.draft?.metrics) { text(container, 'p', '보고서를 만들면 세 가지 학습 기록을 차트로 볼 수 있어요.'); return; }
    const metrics = report.draft.metrics;
    const activity = metrics.activity || {writing: metrics.total || 0};
    const corrections = metrics.corrections || {};
    const rows = [
      ['학습 횟수', [['영작', activity.writing || metrics.writing_total || 0], ['면접 답변', activity.interview || 0], ['AWS 번역', activity.translation || 0]]],
      ['교정 표현', [['영작', corrections.writing || 0], ['면접 답변', corrections.interview || 0], ['AWS 번역', corrections.translation || 0]]],
    ];
    for (const [title, items] of rows) {
      const group = document.createElement('section'); group.className = 'report-chart';
      text(group, 'h4', title);
      const maximum = Math.max(1, ...items.map(([, value]) => value));
      for (const [label, value] of items) {
        const row = document.createElement('div'); row.className = 'report-chart-row';
        text(row, 'span', label);
        const bar = document.createElement('progress'); bar.max = maximum; bar.value = value; bar.setAttribute('aria-label', `${label}: ${value}`);
        row.append(bar); text(row, 'strong', String(value)); group.append(row);
      }
      container.append(group);
    }
    const accuracy = text(container, 'p', `영작 정답률 ${metrics.accuracy || 0}%${metrics.writing_total ? ` · ${metrics.writing_total}회 기준` : ' · 영작 기록 없음'}`);
    accuracy.className = 'report-chart-footnote';
  }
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
    } catch (error) { if (generation === accountGeneration) $('writingSettingsMessage').textContent = error.message; }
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
  $('writingPreferencesForm').addEventListener('submit', async event => {
    event.preventDefault(); const button = event.submitter; button.disabled = true;
    try {
      const message = await window.applyTrainingCommand({topic: $('writingTopic').value.trim(), level: $('writingLevel').value});
      $('writingSettingsMessage').textContent = message;
    } catch { $('writingSettingsMessage').textContent = '연습 조건을 적용하지 못했습니다. 다시 시도해 주세요.'; }
    finally { button.disabled = false; }
  });
  async function generateReport() {
    if ($('btnGenerateReport').disabled) return;
    $('btnGenerateReport').disabled = true;
    const generation = accountGeneration;
    $('reportMessage').textContent = '기록을 집계하고 원본과 대조하는 중입니다…';
    try {
      const result = await api('report', {request_id: crypto.randomUUID()});
      if (generation !== accountGeneration) return;
      $('reportMessage').textContent = result.run.reason;
      await loadDashboard();
    } catch (error) { if (generation === accountGeneration) $('reportMessage').textContent = error.message; }
    finally { $('btnGenerateReport').disabled = false; }
  }
  $('btnGenerateReport').addEventListener('click', generateReport);
  for (const [id, approved] of [['btnApproveReport', true], ['btnRejectReport', false]]) {
    $(id).addEventListener('click', async () => {
      if (!pending || $('btnApproveReport').disabled) return;
      $('btnApproveReport').disabled = $('btnRejectReport').disabled = true;
      try { await api('report/decision', {id: pending.id, approved}); $('reportMessage').textContent = approved ? '확인한 보고서를 저장했습니다.' : '저장하지 않고 취소했습니다.'; await loadDashboard(); }
      catch (error) { $('reportMessage').textContent = error.message; }
      finally { $('btnApproveReport').disabled = $('btnRejectReport').disabled = false; }
    });
  }
  $('btnReportReview').addEventListener('click', async () => {
    $('btnReportReview').disabled = true;
    try {
      const message = await window.applyTrainingCommand({recommend_review: true});
      $('reportMessage').textContent = message;
      // Continue approval in the existing assistant, keeping one decision flow.
      window.openLearningAssistant?.(message);
    } finally { $('btnReportReview').disabled = false; }
  });
  window.runLearningRequest = async action => {
    if (action.learning_report) { openView('analysis'); await generateReport(); return '학습 분석에서 세 가지 연습의 기록과 교정 표현을 확인해 주세요.'; }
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
  window.addEventListener('learninghistoryreset', () => { pending = null; loadDashboard(); });
  window.addEventListener('authchange', () => {
    accountGeneration++; pending = null;
    for (const id of ['savedReport', 'reportPreview']) $(id).replaceChildren();
    $('reportCharts').replaceChildren();
    $('reportPreview').hidden = $('reportDecisions').hidden = true;
    savedSettings = {goal: '일상에서 자연스럽게 표현하기', topic: 'auto', level: 'auto'};
    $('writingTopic').value = 'auto'; $('writingLevel').value = 'auto';
    for (const id of ['reportMessage', 'writingSettingsMessage']) $(id).textContent = '';
    window.learningSettingsReady = loadSettings();
    if (loggedIn()) { loadDashboard(); restoreReview(); }
  });
})();
