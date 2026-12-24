import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { cropRect } from '../extension/capture.js';

const view = {width:1000,height:600};
const bitmap = {width:2000,height:1200};
test('manifest loads on demand, without mandatory general website access or bundled credentials', () => {
  const manifest = JSON.parse(readFileSync('extension/manifest.json','utf8'));
  assert.equal(manifest.manifest_version,3);
  assert.deepEqual(manifest.permissions.sort(), ['activeTab','contextMenus','scripting','storage']);
  assert.deepEqual(manifest.host_permissions, ['https://api.openai.com/*']);
  assert.equal(manifest.content_scripts,undefined);
  assert.equal(manifest.background.type,'module');
  assert.equal(manifest.action.default_popup,'settings.html');
  for (const file of [...Object.values(manifest.icons), manifest.background.service_worker, 'settings.css','settings.html','settings.js']) {
    assert.ok(existsSync('extension/' + file),file);
  }
  const settings = readFileSync('extension/settings.html','utf8');
  assert.match(settings,/type="password"/);
  assert.doesNotMatch(settings,/sk-[\w-]{15,}/);
});

test('crop is confined to the visible image even for fractional scaling and partial visibility', () => {
  assert.deepEqual(cropRect({left:-2,top:40.1,width:90.8,height:700},view,bitmap),
    {x:0,y:81,width:177,height:1119});
  assert.deepEqual(cropRect({left:10,top:5,width:80,height:40},view,{width:1500,height:900}),
    {x:15,y:8,width:120,height:59});
  for (const rect of [{left:1400,top:0,width:50,height:20}, {left:0,top:0,width:0,height:60}, {}]) {
    assert.equal(cropRect(rect,view,bitmap), null);
  }
});

const listeners = {};
const event = name => ({addListener:fn => { listeners[name] = fn; }});
const tab = { id:3, windowId:10, active:true, url:'https://web.test/article' };
const selection = {menuItemId:'translate-selection', pageUrl:tab.url, selectionText:'A\nB', frameId:0};
const picture = {menuItemId:'translate-image', pageUrl:tab.url, frameId:0, srcUrl:'https://cdn.test/a.png'};
let messages, allowed, active, captureCount, menus, onSend;
globalThis.chrome = {
  runtime:{id:'test', onMessage:event('message'),onInstalled:event('install'), getPlatformInfo:async () => ({})},
  contextMenus:{onClicked:event('menu'),removeAll:async () => {},create:menu => menus.push(menu)},
  tabs:{
    onUpdated:event('update'), onRemoved:event('remove'), onActivated:event('activated'),
    query:async () => [{id:active}], captureVisibleTab:async () => {captureCount++;},
    async sendMessage(id,msg,target) {
      assert.equal(id,tab.id);
      assert.equal(target.documentId,'original');
      messages.push(msg);
      return onSend(msg);
    }
  },
  action:{setBadgeText:async () => {}, setTitle:async () => {}},
  storage:{
    session:{get:async () => ({credential:{endpoint:'https://api.openai.com/v1/responses',apiKey:'secret'}})},
    local:{get:async () => ({}), setAccessLevel:async () => {}}
  },
  permissions:{contains:async () => allowed},
  scripting:{executeScript:async () => [{documentId:'original',frameId:0}]}
};
const { handleMenu } = await import('../extension/background.js');
beforeEach(() => {
  menus = [];
  messages = [];
  allowed = true;
  active = tab.id;
  captureCount = 0;
  onSend = () => ({ok:true});
});

test('registers two page-specific menu actions on installation', async () => {
  await listeners.install();
  assert.deepEqual(menus.map(m => [m.id,m.title,m.contexts]), [
    ['translate-selection','翻译选中文字',['selection']],
    ['translate-image','翻译图片',['image']]
  ]);
  assert.equal(typeof listeners.menu, 'function');
});

test('Chrome without local.setAccessLevel still installs both native commands', async t => {
  const fn = chrome.storage.local.setAccessLevel;
  delete chrome.storage.local.setAccessLevel;
  t.after(() => { chrome.storage.local.setAccessLevel = fn; });
  await listeners.install();
  assert.deepEqual(menus.map(m => m.id), ['translate-selection','translate-image']);
});

test('only sends selected text, routes to the initiating document and never forwards the key', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({output_text:'甲\n乙'}));
  await handleMenu(selection,tab);
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(JSON.parse(fetch.mock.calls[0].arguments[1].body).input,selection.selectionText);
  assert.deepEqual(messages.map(m => m.type),['open','result']);
  assert.equal(messages[1].text,'甲\n乙');
  assert.doesNotMatch(JSON.stringify(messages),/secret/);
});

test('revoked endpoint, editable fields, or a changed tab must never start a request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await handleMenu({...selection, editable:true},tab);
  allowed = false;
  await handleMenu(selection,tab);
  assert.ok(messages.some(m => /授权/.test(m.error)));
  allowed = true;
  active = 9;
  onSend = () => ({ok:true, region:{rect:{},viewport:view}});
  await handleMenu(picture,tab);
  assert.equal(captureCount,0);
  assert.equal(fetch.mock.callCount(),0);
});

test('a tab change before the direct canvas image is ready cancels submission', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({output_text:'x'}));
  onSend = message => {
    if (message.type === 'open') {
      listeners.activated({tabId:7,windowId:tab.windowId});
      listeners.activated({tabId:tab.id,windowId:tab.windowId});
    }
    return {ok:true, dataUrl:'data:image/png;base64,AAAA'};
  };
  await handleMenu(picture,tab);
  assert.equal(fetch.mock.callCount(),0);
  active = 7;
  onSend = () => ({ok:true, dataUrl:'data:image/png;base64,AAAA'});
  await handleMenu(picture,tab);
  assert.equal(fetch.mock.callCount(),0);
});

test('use original paragraph breaks only if selected words match the native menu', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({output_text:'x'}));
  onSend = () => ({ok:true, selection:'A\n\nB'});
  await handleMenu({...selection,selectionText:'A B'},tab);
  assert.equal(JSON.parse(fetch.mock.calls[0].arguments[1].body).input,'A\n\nB');
  onSend = () => ({ok:true, selection:'A\n\nB unrelated'});
  await handleMenu({...selection,selectionText:'A B'},tab);
  assert.equal(JSON.parse(fetch.mock.calls[1].arguments[1].body).input,'A B');
});

test('new commands abort earlier translations and stale results never reach the document', async t => {
  const start = Promise.withResolvers();
  const first = Promise.withResolvers();
  let signal;
  t.mock.method(globalThis, 'fetch', async (_,options) => {
    if (signal) return Response.json({output_text:'新的'});
    signal = options.signal;
    start.resolve();
    return first.promise;
  });
  const previous = handleMenu(selection,tab);
  await start.promise;
  await handleMenu({...selection,selectionText:'new'},tab);
  first.resolve(Response.json({output_text:'过期'}));
  await previous;
  assert.equal(signal.aborted,true);
  assert.deepEqual(messages.filter(m => m.type === 'result').map(m => m.text),['新的']);
});

test('same-document URL changes cancel the request even if Chrome never reports loading', async t => {
  const start = Promise.withResolvers();
  const first = Promise.withResolvers();
  t.mock.method(globalThis, 'fetch', async (_,options) => {
    start.resolve(options.signal);
    return first.promise;
  });
  const pending = handleMenu(selection,tab);
  const signal = await start.promise;
  listeners.update(tab.id,{url:'https://web.test/b'});
  first.resolve(Response.json({output_text:'old route'}));
  await pending;
  assert.ok(signal.aborted);
  assert.ok(!messages.some(m => m.type === 'result'));
});

test('dismissal must match the sender document, navigation cancels future delivery', async t => {
  const start = Promise.withResolvers();
  const first = Promise.withResolvers();
  let signal;
  t.mock.method(globalThis, 'fetch', async (_,options) => {
    signal = options.signal;
    start.resolve();
    return first.promise;
  });
  const pending = handleMenu(selection,tab);
  await start.promise;
  const msg = {type:'dismiss',id:messages[0].id};
  listeners.message(msg,{id:'test',tab,documentId:'other'});
  assert.equal(signal.aborted,false);
  listeners.update(tab.id,{status:'loading'});
  assert.equal(signal.aborted,true);
  first.resolve(Response.json({output_text:'过期'}));
  await pending;
  assert.ok(!messages.some(m => m.type === 'result'));
});
