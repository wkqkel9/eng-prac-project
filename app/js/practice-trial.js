(() => {
  const features = new Map();
  const gate = document.getElementById('practiceGate');
  let loading;

  function showGate() {
    gate.hidden = false;
    document.getElementById('practiceLogin').focus();
  }

  document.getElementById('practiceGateClose').addEventListener('click', () => { gate.hidden = true; });
  gate.addEventListener('click', event => {
    if (event.target === gate) gate.hidden = true;
  });
  document.getElementById('practiceLogin').addEventListener('click', () => {
    gate.hidden = true;
    document.getElementById('authBtn').click();
  });

  function render() {
    for (const label of document.querySelectorAll('[data-trial-feature]')) {
      const trial = features.get(label.dataset.trialFeature);
      label.hidden = !trial || Boolean(localStorage.getItem('jwt'));
      if (trial) label.textContent = `무료 체험 ${trial.used}/${trial.limit}회`;
    }
    window.dispatchEvent(new Event('practicetrialchange'));
  }

  function loadStatus() {
    if (!loading) {
      const legacy = Number(localStorage.getItem('typing_trial_count'));
      const headers = Number.isInteger(legacy) && legacy > 0
        ? {'X-Writing-Trial-Used': String(Math.min(legacy, 10))}
        : {};
      loading = fetch('/api/practice/trial', {headers})
        .then(async response => {
          if (!response.ok) throw new Error('체험 횟수를 확인하지 못했습니다.');
          const {features: status} = await response.json();
          for (const [feature, trial] of Object.entries(status)) features.set(feature, trial);
          render();
        })
        .catch(() => { loading = null; });
    }
    return loading;
  }

  window.practiceTrial = {get: feature => features.get(feature), showGate};
  window.practiceFetch = async (url, options) => {
    if (!localStorage.getItem('jwt')) await loadStatus();
    const response = await window.apiFetch(url, options);
    if (options?.method === 'POST' && !localStorage.getItem('jwt')) {
      const data = await response.clone().json().catch(() => null);
      if (data?.trial) {
        features.set(data.trial.feature, data.trial);
        render();
      }
      const mode = window.activePracticeMode || 'writing';
      if (data?.code === 'trial_exhausted' && data.trial.feature === mode) showGate();
    }
    return response;
  };

  window.addEventListener('authchange', () => {
    gate.hidden = true;
    if (!localStorage.getItem('jwt')) loadStatus();
    render();
  });
})();
