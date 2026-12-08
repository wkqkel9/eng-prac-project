const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const nodes = new Map(), actions = [], messages = [], requests = [], replies = [];
let pendingChatGate = null;
function element() {
  const el = {
    value: '', hidden: true, dataset: {}, style: {}, listeners: {}, children: [], attrs: {},
    addEventListener(k, f) { this.listeners[k] = f; },
    setAttribute(k, v) { this.attrs[k] = v; },
    focus() {},
    replaceChildren() { this.children.length = 0; },
    querySelectorAll() { return []; },
    append(n) {
      n.parent = this;
      this.children.push(n);
      if (this === get('#chatLog') && n.textContent) messages.push(n.textContent);
    },
    appendChild(n) {
      n.parent = this;
      this.children.push(n);
    },
    remove() {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx >= 0) this.parent.children.splice(idx, 1);
      this.parent = null;
    },
  };
  return el;
}
function get(key) {if (!nodes.has(key)) nodes.set(key, element()); return nodes.get(key);}
const document = {getElementById: key => key.startsWith('intro') ? null : get('#' + key), querySelector: get, querySelectorAll: () => [],
  createElement: element, addEventListener() {}, body: {dataset: {}}};
const window = {dispatchEvent() {}, addEventListener() {}, location: {search: ''}, applyTrainingCommand: async action => {
  actions.push(action); return '오답 복습을 시작했어요.';
}};
const context = vm.createContext({document, window, console, Event: function() {}, URLSearchParams,
  localStorage: {getItem: () => null}, fetch: async (url, opts) => {
    if (url === '/chat') {
      requests.push(JSON.parse(opts.body));
      if (pendingChatGate) await pendingChatGate;
      return {ok: true, json: async () => ({reply: '영어 예문이에요.'})};
    }
    assert.equal(url, '/api/training_command');
    requests.push(JSON.parse(opts.body));
    assert(replies.length, 'expected a server reply');
    const next = replies.shift();
    if (next && typeof next.then === 'function') return {ok: true, json: async () => await next};
    return {ok: true, json: async () => next};
  }});
vm.runInContext(fs.readFileSync('app/js/chatbot.js', 'utf8'), context);
async function send(text, reply) {
  replies.push({handled: true, ...reply});
  get('#chatInput').value = text;
  await get('#chatForm').listeners.submit({preventDefault() {}});
}

(async () => {
  await send('오답으로 연습할 수 있어?', {action: null, message: '가능해요. 실행하려면 요청해 주세요.'});
  assert.equal(actions.length, 0, 'inquiries must never execute');
  await send('오답노트로 연습해 줘', {action: {mode: 'wrong'}});
  assert.equal(actions.length, 1);
  assert.equal(actions[0].mode, 'wrong');
  assert(messages.includes('오답 복습을 시작했어요.'));

  const pending = {missing: ['level'], settings: {topic: '해외여행 ✈️'}};
  await send('여행 주제로 하고 난이도도 바꿔 줘', {action: null, pending, message: '어느 난이도로 바꿀까요?'});
  assert(messages.includes('어느 난이도로 바꿀까요?'));
  assert.equal(actions.length, 1, 'incomplete instructions never apply partial settings');
  await send('지원하는 난이도가 뭐야?', {action: null, message: '난이도 안내'});
  assert.deepEqual(requests.at(-1).pending, pending);
  await send('B2', {action: {topic: '해외여행 ✈️', level: 'B2'}});
  assert.deepEqual(requests.at(-1), {text: 'B2', pending});
  assert.deepEqual(actions.at(-1), {topic: '해외여행 ✈️', level: 'B2'});
  await send('A2', {action: null, message: '명령 안내'});
  assert.deepEqual(requests.at(-1), {text: 'A2'});

  await send('난이도 바꿔 줘', {action: null, pending, message: '어느 난이도로 바꿀까요?'});
  await send('취소', {action: null, pending: null, message: '설정 변경을 취소했어요.'});
  assert.deepEqual(requests.at(-1).pending, pending);
  await send('A2', {action: null, message: '명령 안내'});
  assert.deepEqual(requests.at(-1), {text: 'A2'});
  assert.equal(actions.length, 2);

  // Verify user bubble and typing bubble render immediately before network resolves, without duplication on fallback.
  let releaseTraining, releaseChat;
  const deferredTraining = new Promise(resolve => { releaseTraining = resolve; });
  pendingChatGate = new Promise(resolve => { releaseChat = resolve; });
  replies.push(deferredTraining);
  const logChildren = get('#chatLog').children;
  const beforeCount = logChildren.length;
  get('#chatInput').value = '즉시 표시 테스트';
  const submitPromise = get('#chatForm').listeners.submit({preventDefault() {}});
  assert.equal(logChildren.length, beforeCount + 2, 'user message and typing bubble must appear immediately');
  assert.equal(logChildren.at(-2).textContent, '즉시 표시 테스트');
  assert.equal(logChildren.at(-2).className, 'message user');
  assert.equal(logChildren.at(-1).dataset.typing, 'true');
  assert.equal(logChildren.at(-1).children.length, 3);

  releaseTraining({handled: false});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(logChildren.filter(n => n.textContent === '즉시 표시 테스트').length, 1, 'user message must not duplicate on AI fallback');
  assert.equal(logChildren.at(-1).dataset.typing, 'true', 'typing bubble stays visible while waiting for /chat');

  releaseChat();
  pendingChatGate = null;
  await submitPromise;
  assert.equal(logChildren.some(n => n.dataset.typing === 'true'), false, 'typing bubble must be removed once reply arrives');
  assert.equal(logChildren.at(-1).textContent, '영어 예문이에요.');

  // Verify initial AI disclosure and blank-input guard.
  assert(messages.some(m => m.includes('AI 학습 도우미') && m.includes('참고용')), 'initial AI notice must be shown');
  const reqBeforeBlank = requests.length;
  get('#chatInput').value = '   ';
  await get('#chatForm').listeners.submit({preventDefault() {}});
  assert.equal(requests.length, reqBeforeBlank, 'blank chat submit must not send a request');
  assert.equal(get('#chatStatus').hidden, false, 'blank chat submit shows user guidance');
  assert.match(get('#chatStatus').textContent, /입력해 주세요/);

  for (const message of ['ㅎㅇ', 'ㅁㄴㅇㄹ??', '“오랜만이야”는 영어로 뭐야?']) {
    await send(message, {handled: false});
    assert.equal(requests.at(-1).message, message);
    assert.equal(messages.at(-1), '영어 예문이에요.');
  }
  console.log('Chatbot form: training, greetings, immediate bubbles and AI fallback passed');
})().catch(error => {console.error(error); process.exitCode = 1;});
