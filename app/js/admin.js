(() => {
  const link = document.querySelector('[data-learning-link="admin"]');
  const message = document.getElementById('adminMessage');
  const list = document.getElementById('adminRuns');
  if (!link || !message || !list) return;
  const names = {reports: '학습 보고서', grammar: '문법 검색', review: '맞춤 복습', ai_practice: '영작', interview: '면접 연습', aws_reading: 'AWS 번역'};
  const statuses = {running: '진행 중', pending: '승인 대기', success: '완료', failed: '실패', empty: '자료 없음', blocked: '차단', cancelled: '취소'};
  const date = value => value ? new Date(value).toLocaleString('ko-KR') : '시각 정보 없음';
  const node = (parent, tag, value, className = '') => {
    const element = document.createElement(tag);
    element.textContent = value;
    if (className) element.className = className;
    parent.append(element);
    return element;
  };
  window.masterAccess = false;

  async function load() {
    if (!localStorage.getItem('jwt')) { window.masterAccess = false; link.hidden = true; return; }
    try {
      const response = await window.apiFetch('/api/admin/dashboard');
      const data = await response.json();
      if (response.status === 401 || response.status === 403) {
        window.masterAccess = false; link.hidden = true;
        if (location.hash === '#learning-admin') { location.hash = '#writing'; }
        return;
      }
      if (!response.ok) throw new Error(data.error || '관리자 작업 현황을 불러오지 못했습니다.');
      window.masterAccess = true;
      link.hidden = false;
      list.replaceChildren();
      if (!data.runs?.length) node(list, 'p', '아직 기록된 작업이 없습니다.');
      for (const run of data.runs || []) {
        const row = document.createElement('article'); row.className = 'learning-run admin-run';
        node(row, 'strong', `${names[run.feature] || '학습 작업'} · ${statuses[run.status] || run.status || '상태 확인 중'}`);
        node(row, 'p', `${date(run.created_at)} · 계정 ${run.user_id || '확인 불가'}`);
        node(row, 'p', `${run.reason || '처리 상태가 기록되었습니다.'} · 단계 ${run.stage || '기록 없음'} · 외부 요청 ${Number(run.external_calls) || 0}회`);
        list.append(row);
      }
      message.textContent = `${data.runs?.length || 0}건의 최근 작업을 표시합니다. 사용자 답변과 원문은 조회하지 않습니다.`;
    } catch (error) { message.textContent = error.message || '관리자 작업 현황을 불러오지 못했습니다.'; }
  }
  link.addEventListener('click', () => load());
  window.addEventListener('learningviewchange', () => { if (location.hash === '#learning-admin') load(); });
  window.addEventListener('authchange', () => {
    window.masterAccess = false; link.hidden = true; list.replaceChildren(); message.textContent = '';
    load();
  });
  if (localStorage.getItem('jwt')) load();
})();
