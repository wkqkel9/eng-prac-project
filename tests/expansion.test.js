const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const nodes = new Map(), events = {}, requests = [], storage = new Map();
function element() { return {value: '', textContent: '', hidden: true, dataset: {}, style: {setProperty() {}},
  listeners: {}, attributes: new Map(), addEventListener(k, fn) {this.listeners[k] = fn;},
  setAttribute(key, value) {this.attributes.set(key, value);}, getAttribute(key) {return this.attributes.get(key) ?? null;}, focus() {},
  scrollIntoView() {}, replaceChildren() {}, appendChild() {}, classList: {toggle() {}}}; }
function node(id) {if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id);}
let assessment = 'offline';
let questionFailure = true;
let now = 100000;
let tick;
const context = vm.createContext({
  document: {querySelector: node, createElement: element},
  window: {
    addEventListener(k, fn) {events[k] = fn;},
    dispatchEvent() {},
    practiceTrial: {get: () => ({used: 0, limit: 10})},
    async practiceFetch(url, options) {
      requests.push({url, body: JSON.parse(options.body)});
      if (url === '/api/generate_question') {
        return questionFailure
          ? {ok: false, json: async () => ({error: '문제 생성 일시 실패'})}
          : {ok: true, json: async () => ({korean: '나는 집으로 갔다.', reference_answer: 'I went home.'})};
      }
      if (assessment === 'offline') throw new Error('채점 서버에 연결하지 못했습니다. 다시 제출해 주세요.');
      return {ok: true, json: async () => ({outcome: 'correct', is_correct: true, corrected_sentence: 'I went home.', feedback_points: ['잘 표현했어요.']})};
    },
  },
  localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)},
  location: {hash: ''}, console, Date: class extends Date { static now() { return now; } },
  Event: function() {}, setInterval(fn) {tick = fn;}, clearInterval() {},
});
vm.runInContext(fs.readFileSync('app/js/writing.js', 'utf8'), context);
const flush = async () => {await new Promise(resolve => setImmediate(resolve));};
(async () => {
  await events.DOMContentLoaded();
  assert.equal(node('#btnRetryQuestion').hidden, false, 'HTTP failure exposes a retry button');
  assert.equal(node('#expandInput').disabled, true, 'cannot type before a question is available');
  questionFailure = false;
  node('#btnRetryQuestion').listeners.click(); await flush();
  assert.equal(node('#koreanPrompt').textContent, '나는 집으로 갔다.');
  assert.equal(node('#btnRetryQuestion').hidden, true);
  assert.equal(node('#btnSubmitAnswer').hidden, false);
  node('#expandForm').listeners.submit({preventDefault() {}}); await flush();
  assert.equal(requests.filter(r => r.url === '/api/assess').length, 0, 'empty answer never graded');
  assert.match(node('#expandStatus').textContent, /문장을 먼저 입력/);
  node('#expandInput').listeners.focus();
  now += 61000;
  tick();
  node('#expandInput').listeners.focus();
  assert.equal(node('#clockSeconds').textContent, '0', 'refocus cannot restart an expired timer');
  node('#expandInput').value = 'I went home.';
  node('#expandForm').listeners.submit({preventDefault() {}}); await flush();
  assert.match(node('#expandStatus').textContent, /다시 제출/);
  assert.equal(node('#feedbackContainer').hidden, true, 'outage must never become a wrong answer');
  assert.equal(node('#expandInput').value, 'I went home.', 'outage preserves the answer');
  assert.equal(node('#btnSubmitAnswer').disabled, false);
  now += 30000;
  assessment = 'correct';
  node('#expandForm').listeners.submit({preventDefault() {}}); await flush();
  assert.equal(node('#feedbackTitle').textContent, '정답');
  assert.equal(node('#feedbackContainer').hidden, false);
  assert.equal(node('#correctedSentence').textContent, 'I went home.');
  assert.deepEqual(requests.filter(r => r.url === '/api/assess').map(r => r.body.time_spent), [60, 60]);
  console.log('Writing: generation retry, empty input, timer expiry and grading retry passed');
})().catch(error => {console.error(error); process.exitCode = 1;});
