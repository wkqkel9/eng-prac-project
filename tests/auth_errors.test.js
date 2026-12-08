const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const nodes = new Map(), storage = new Map();
function node(id) {
  if (!nodes.has(id)) nodes.set(id, {value: '', listeners: {}, dataset: {},
    addEventListener(k, f) {this.listeners[k] = f;}, focus() {}, close() {this.open = false;}});
  return nodes.get(id);
}
let nextResponse;
const context = vm.createContext({console, Event: function() {},
  document: {getElementById: node, querySelectorAll: () => [], body: {dataset: {}}},
  window: {dispatchEvent() {}},
  localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k)},
  fetch: async () => {if (nextResponse instanceof Error) throw nextResponse; return nextResponse;},
});
vm.runInContext(fs.readFileSync('app/js/chatbot.js', 'utf8').split('// ── chatbot')[0], context);
node('authUsername').value = 'test-user';
node('authPwd').value = 'test-password';
async function login(response) {
  nextResponse = response;
  await node('authForm').listeners.submit({preventDefault() {}});
  assert.equal(node('authSubmit').disabled, false);
  assert(!storage.has('jwt'));
  return node('authMsg').textContent;
}
(async () => {
  assert.match(await login({status: 502, ok: false}), /로그인 서버에 연결하지 못했습니다/);
  assert.match(await login({status: 200, ok: true, json: async () => {throw new SyntaxError('Unexpected end of JSON input');}}), /로그인 응답을 확인하지 못했습니다/);
  assert.match(await login(new TypeError('Failed to fetch')), /인터넷 연결/);
  assert.equal(await login({status: 401, ok: false, json: async () => ({error: '아이디 또는 비밀번호를 확인해 주세요.'})}), '아이디 또는 비밀번호를 확인해 주세요.');
  assert.match(await login({status: 200, ok: true, json: async () => ({})}), /로그인 응답을 확인하지 못했습니다/);
  nextResponse = {status: 200, ok: true, json: async () => ({token: 'access-test', refresh_token: 'refresh-test'})};
  node('authBox').open = true;
  await node('authForm').listeners.submit({preventDefault() {}});
  assert.equal(storage.get('jwt'), 'access-test');
  assert.equal(storage.get('refresh_token'), 'refresh-test');
  assert.equal(node('authBox').open, false);
  console.log('Auth UI: empty/error/network responses and successful login passed');
})().catch(error => {console.error(error); process.exitCode = 1;});
