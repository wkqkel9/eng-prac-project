const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const nodes = new Map(), events = {}, requests = [], storage = new Map();
function element() { return {value: '', textContent: '', hidden: true, dataset: {}, style: {setProperty() {}},
  listeners: {}, addEventListener(k, fn) {this.listeners[k] = fn;}, setAttribute() {}, focus() {},
  scrollIntoView() {}, replaceChildren() {}, appendChild() {}, classList: {toggle() {}}}; }
function node(id) {if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id);}
let assessment = 'offline';
const context = vm.createContext({
  document: {querySelector: node, createElement: element},
  window: {
    addEventListener(k, fn) {events[k] = fn;},
    dispatchEvent() {},
    practiceTrial: {get: () => ({used: 0, limit: 10})},
    async practiceFetch(url, options) {
      requests.push({url, body: JSON.parse(options.body)});
      if (url === '/api/generate_question') return {ok: true, json: async () => ({korean: '나는 집으로 갔다.', reference_answer: 'I went home.'})};
      if (assessment === 'offline') throw new Error('채점 서버에 연결하지 못했습니다. 다시 제출해 주세요.');
      return {ok: true, json: async () => ({outcome: 'correct', is_correct: true, corrected_sentence: 'I went home.', feedback_points: ['잘 표현했어요.']})};
    },
  },
  localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)},
  location: {hash: ''}, console, Date, Event: function() {}, setInterval() {}, clearInterval() {},
});
vm.runInContext(fs.readFileSync('app/js/writing.js', 'utf8'), context);
const flush = async () => {await new Promise(resolve => setImmediate(resolve));};
(async () => {
  await events.DOMContentLoaded();
  assert.equal(node('#koreanPrompt').textContent, '나는 집으로 갔다.');
  node('#expandForm').listeners.submit({preventDefault() {}}); await flush();
  assert.equal(requests.filter(r => r.url === '/api/assess').length, 0, 'empty answer never graded');
  node('#expandInput').value = 'I went home.';
  node('#expandForm').listeners.submit({preventDefault() {}}); await flush();
  assert.match(node('#expandStatus').textContent, /다시 제출/);
  assert.equal(node('#feedbackContainer').hidden, true, 'outage must never become a wrong answer');
  assert.equal(node('#expandInput').value, 'I went home.', 'outage preserves the answer');
  assessment = 'correct';
  node('#expandForm').listeners.submit({preventDefault() {}}); await flush();
  assert.equal(node('#feedbackTitle').textContent, '정답');
  assert.equal(node('#feedbackContainer').hidden, false);
  assert.equal(node('#correctedSentence').textContent, 'I went home.');
  console.log('Writing: empty input, outage preserves answer without grading, successful retry passed');
})().catch(error => {console.error(error); process.exitCode = 1;});
