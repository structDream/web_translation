import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, loadConfig, saveConfig, clearKey, originPermission } from '../extension/config.js';
import { translate } from '../extension/api.js';

function fakeStorage() {
  function area() {
    const data = {};
    return {
      data,
      async setAccessLevel({ accessLevel }) { this.level = accessLevel; },
      async get() { return { ...data }; },
      async set(values) { Object.assign(data, values); },
      async remove(key) { delete data[key]; }
    };
  }
  return { session: area(), local: area() };
}

const local = { endpoint: 'http://127.0.0.1:8888/v1/responses' };
test('defaults match the requested service and an editable target language', async () => {
  const config = await loadConfig(fakeStorage());
  assert.equal(config.language, '简体中文');
  assert.equal(config.model, 'gpt-6.3-astra');
  assert.equal(config.endpoint, 'https://api.openai.com/v1/responses');
  assert.equal(normalize({ language: '  巴西葡萄牙语 ' }).language, '巴西葡萄牙语');
  assert.equal(originPermission(local.endpoint), 'http://127.0.0.1/*');
  for (const endpoint of ['data:,x', 'https://name:pass@host', 'http://remote.test/api',
    'https://example.test/api?key=xyz', 'https://example.test/api#token', 'http://localhost.example.test']) {
    assert.throws(() => normalize({ endpoint }), /接口/);
  }
  assert.throws(() => normalize({ language: ' ' }), /语言/);
});

test('session key is private, never stored locally without opt-in and bound to the full endpoint', async () => {
  const db = fakeStorage();
  await saveConfig(db, {}, 'session-key', false);
  assert.equal(db.local.level, 'TRUSTED_CONTEXTS');
  assert.ok(!JSON.stringify(db.local.data).includes('session-key'));
  assert.equal((await loadConfig(db)).apiKey, 'session-key');
  await saveConfig(db, { model: 'test' }, '', true);
  assert.equal((await loadConfig(db)).remember, true);
  assert.ok(!JSON.stringify(db.session.data).includes('session-key'));
  assert.equal((await loadConfig(db)).apiKey, 'session-key');
  await saveConfig(db, {endpoint:'https://api.openai.com/other'}, '', true);
  assert.equal((await loadConfig(db)).apiKey, '');
  await saveConfig(db, local, 'private', true);
  await saveConfig(db, local, '', false);
  assert.ok(!JSON.stringify(db.local.data).includes('private'));
  await clearKey(db);
  assert.equal((await loadConfig(db)).apiKey, '');
  assert.equal((await loadConfig(db)).endpoint, local.endpoint);
});

test('session keys work on Chrome without local.setAccessLevel', async () => {
  const db = fakeStorage();
  delete db.local.setAccessLevel;
  await saveConfig(db, local, 'temporary-secret', false);
  assert.equal((await loadConfig(db)).apiKey,'temporary-secret');
  assert.ok(!JSON.stringify(db.local.data).includes('temporary-secret'));
  await clearKey(db);
  assert.equal((await loadConfig(db)).apiKey,'');
});

test('an old options page cannot persist a newly saved session key', async () => {
  const db = fakeStorage();
  await saveConfig(db, {}, 'old', true);
  const before = await loadConfig(db);
  await saveConfig(db, {}, 'session-only', false);
  await assert.rejects(saveConfig(db, { language:'日本語' }, '', true, before.revision),
    {name:'InvalidStateError'});
  assert.ok(!JSON.stringify(db.local.data).includes('session-only'));
  assert.equal((await loadConfig(db)).apiKey,'session-only');
});

const config = { ...normalize(), apiKey: 'private' };
const text = { kind: 'text', text: 'Hello world' };
const image = { kind: 'image', dataUrl: 'data:image/png;base64,AAAA' };
const success = { status: 'completed', output: [
  { type: 'reasoning', content: [{ type: 'output_text', text: 'hidden' }] },
  ...['一','二'].map(value => ({ type:'message', content:[{ type:'output_text', text: value }] }))
] };

test('Responses text request sends only the selection and uses all message outputs', async t => {
  const call = t.mock.method(globalThis, 'fetch', async () => Response.json(success));
  assert.equal(await translate(config, text), '一\n二');
  const [url, options] = call.mock.calls[0].arguments;
  assert.equal(url, config.endpoint);
  assert.equal(options.headers.Authorization, 'Bearer private');
  assert.equal(options.redirect, 'error');
  assert.equal(options.credentials, 'omit');
  const body = JSON.parse(options.body);
  assert.equal(body.model, config.model);
  assert.equal(body.input, text.text);
  assert.equal(body.store, false);
  assert.match(body.instructions, /简体中文/);
  assert.doesNotMatch(options.body, /private/);
});

test('send the full selection or image once with shared context and terminology instructions', async t => {
  const call = t.mock.method(globalThis, 'fetch', async () => Response.json(success));
  const passage = 'LangGraph runs on Python.\n\nIt supports OpenAI Responses API and gpt-6.3-astra.';
  await translate(config, {kind:'text', text:passage});
  await translate(config, image);
  assert.equal(call.mock.callCount(), 2);
  const [selection, picture] = call.mock.calls.map(c => JSON.parse(c.arguments[1].body));
  assert.equal(selection.input, passage);
  assert.equal(picture.input[0].content[1].image_url, image.dataUrl);
  for (const {instructions} of [selection,picture]) {
    assert.match(instructions, /先通读/);
    assert.match(instructions, /上下文/);
    assert.match(instructions, /指代/);
    assert.match(instructions, /自然流畅/);
    assert.match(instructions, /术语.*一致/);
    assert.match(instructions, /专有名词.*保留原文/);
    assert.match(instructions, /大小写/);
  }
});

test('images are embedded and the compatible endpoint receives the configured model and language', async t => {
  const call = t.mock.method(globalThis, 'fetch', async () => Response.json({output_text:'Hola'}));
  assert.equal(await translate({...config,...local,language:'Español',model:'vision'}, image), 'Hola');
  const [url, options] = call.mock.calls[0].arguments;
  assert.equal(url, local.endpoint);
  const body = JSON.parse(options.body);
  assert.equal(body.model, 'vision');
  assert.match(body.instructions, /Español/);
  assert.match(body.instructions, /表格/);
  assert.equal(body.input[0].content.find(p => p.type === 'input_image').image_url, image.dataUrl);
  await assert.rejects(translate(config, { ...image, dataUrl: 'https://example.org' }), /图片/);
  assert.equal(call.mock.callCount(), 1);
});

test('progress commentary never mixes with a final translation or becomes one by itself', async t => {
  const commentary = {...success.output[1],phase:'commentary'};
  const answer = {...success.output[2],phase:'final_answer'};
  const call = t.mock.method(globalThis,'fetch', async () => Response.json({
    output:[commentary,answer,success.output[2]], output_text:'一二二'
  }));
  assert.equal(await translate(config,text),'二\n二');
  call.mock.mockImplementation(async () => Response.json({output:[commentary], output_text:'一'}));
  await assert.rejects(translate(config,text),/没有返回/);
});

test('complete streaming responses work and partial streams are rejected', async t => {
  const stream = data => new Response('event: response.completed\r\ndata: ' + JSON.stringify(data) + '\r\n\r\n', {
    headers:{'Content-Type':'text/event-stream; charset=utf-8'}
  });
  const call = t.mock.method(globalThis, 'fetch', async () => stream({type:'response.completed', response: success}));
  assert.equal(await translate(config, text), '一\n二');
  call.mock.mockImplementation(async () => stream({type:'response.output_text.delta', delta:'only part'}));
  await assert.rejects(translate(config, text), /不完整/);
  call.mock.mockImplementation(async () => stream({type:'response.incomplete', response:{output_text:'一半'}}));
  await assert.rejects(translate(config, text), /不完整/);
});

test('HTTP and model errors never expose server details or silently retry', async t => {
  const call = t.mock.method(globalThis, 'fetch');
  const cases = [
    [401, {}, /密钥/], [429, {}, /额度|频繁/], [404, {}, /模型/],
    [400, {}, /图片/], [500, {}, /服务/],
    [200, { ...success, status:'incomplete' }, /不完整/],
    [200, { output:[{...success.output[1], status:'incomplete'}] }, /不完整/],
    [200, { output: [{type:'message',content:[{type:'refusal'}]}] }, /拒绝/],
    [200, {}, /没有返回/]
  ];
  for (const [status, response, expected] of cases) {
    call.mock.mockImplementation(async () => Response.json({debug:'private', ...response}, {status}));
    await assert.rejects(translate(config, image), error => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
  }
  assert.equal(call.mock.callCount(), cases.length);
});
