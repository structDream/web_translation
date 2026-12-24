import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const zip = 'dist/web_translation.zip';
const list = [
  'manifest.json','api.js','config.js','background.js','capture.js','format.js','content.js',
  'settings.html','settings.css','settings.js','icons/16.png','icons/32.png','icons/48.png','icons/128.png'
];

function unpack(t) {
  const home = mkdtempSync(join(tmpdir(), 'web_translation-'));
  const extension = join(home,'extension');
  t.after(() => rmSync(home, {recursive:true,force:true}));
  const contents = execFileSync('unzip', ['-Z1',zip], {encoding:'utf8'}).trim().split('\n');
  assert.deepEqual(contents.sort(),list.toSorted());
  execFileSync('unzip', ['-qq',zip,'-d',extension]);
  for (const path of list) assert.deepEqual(readFileSync(join(extension,path)), readFileSync(join('extension',path)));
  return {home,extension};
}

async function launch(t, {home,extension}) {
  const context = await chromium.launchPersistentContext(join(home, 'profile'), {
    headless:true, channel:'chromium', viewport:{width:1060,height:730},
    args:['--disable-extensions-except='+extension,'--load-extension='+extension]
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const settings = context.pages()[0] ?? await context.newPage();
  await settings.goto(new URL('settings.html',worker.url()).href);
  await settings.locator('#save:enabled').waitFor();
  return { context,worker,settings };
}

test('the unmodified archive loads with the requested defaults and protects credentials', async t => {
  const {settings} = await launch(t,unpack(t));
  await settings.setViewportSize({width:372,height:590});
  const input = name => settings.locator('#'+name);
  assert.equal(await input('language').inputValue(),'简体中文');
  assert.equal(await input('endpoint').inputValue(),'https://api.openai.com/v1/responses');
  assert.equal(await input('model').inputValue(),'gpt-6.3-astra');
  assert.equal(await input('remember').isChecked(),false);
  assert.equal(await settings.evaluate(() => document.documentElement.scrollWidth),372);
  await settings.locator('main').screenshot({path:'dist/settings.png'});
  await input('key').fill('fixture-key');
  await input('save').click();
  await settings.waitForFunction(() => document.getElementById('status').dataset.state !== '');
  assert.match(await input('status').innerText(), /已保存/);
  await settings.reload();
  await settings.locator('#save:enabled').waitFor();
  assert.equal(await input('key').inputValue(),'');
  assert.ok(await input('clear').isVisible());
  await input('remember').check();
  await input('save').click();
  await settings.locator('[data-state=saved]').waitFor();
  assert.equal(await settings.evaluate(async () => (await chrome.storage.local.get('credential')).credential.apiKey),'fixture-key');
  const other = await settings.context().newPage();
  await other.goto(settings.url());
  await other.locator('#save:enabled').waitFor();
  await other.fill('#key','temporary-key');
  await other.uncheck('#remember');
  await other.click('#save');
  await other.locator('[data-state=saved]').waitFor();
  await other.close();
  await input('language').fill('日本語');
  await input('save').click();
  await settings.locator('[data-state=error]').waitFor();
  assert.match(await input('status').innerText(),/已在其他窗口更新/);
  assert.ok(!await settings.evaluate(async () => (await chrome.storage.local.get('credential')).credential));
  await input('endpoint').fill('https://other.example/v1/responses');
  await input('save').click();
  assert.match(await input('status').innerText(),/填写/);
  await input('clear').click();
  await input('clear').waitFor({state:'hidden'});
  assert.equal(await settings.evaluate(async () => Boolean(
    (await chrome.storage.local.get('credential')).credential || (await chrome.storage.session.get('credential')).credential)),false);
});

test('legacy Chrome can remember and erase a key without exposing it in local storage', async t => {
  const {settings} = await launch(t,unpack(t));
  const result = await settings.evaluate(async () => {
    const {saveConfig, loadConfig, clearKey} = await import('./config.js');
    const {local,session} = chrome.storage;
    const legacy = {local: {get: k => local.get(k), set: v => local.set(v), remove:k => local.remove(k)}, session};
    await saveConfig(legacy, {},'legacy-test-only',true);
    const saved = await loadConfig(legacy);
    const localData = await local.get(null);
    const upgraded = await loadConfig(chrome.storage);
    await clearKey(legacy);
    const after = await loadConfig(legacy);
    return {remember:saved.remember,key:saved.apiKey, after:after.apiKey, upgraded:upgraded.apiKey,
      exposed:JSON.stringify(localData).includes('legacy-test-only')};
  });
  assert.deepEqual(result,{remember:true,key:'legacy-test-only',after:'',upgraded:'legacy-test-only',exposed:false});
});

test('a failed IndexedDB deletion keeps the credential recoverable for a clear retry', async t => {
  const {settings} = await launch(t,unpack(t));
  const state = await settings.evaluate(async () => {
    const {saveConfig, loadConfig, clearKey} = await import('./config.js');
    const {local,session} = chrome.storage;
    const legacy = {local:{get:k=>local.get(k),set:v=>local.set(v),remove:k=>local.remove(k)},session};
    await saveConfig(legacy,{},'retry-test-only',true);
    const marker = (await local.get('credential')).credential;
    const original = IDBObjectStore.prototype.delete;
    let failed = false;
    IDBObjectStore.prototype.delete = function(key) {
      const request = original.call(this,key);
      this.transaction.abort();
      return request;
    };
    try { await saveConfig(legacy,{},'',false); }
    catch { failed = true; }
    finally { IDBObjectStore.prototype.delete = original; }
    const beforeClear = await loadConfig(legacy);
    await local.remove('credential');
    await clearKey(legacy);
    await local.set({credential:marker});
    const recovered = await loadConfig(legacy);
    return {failed, remembered:beforeClear.remember, remaining:recovered.apiKey};
  });
  assert.deepEqual(state,{failed:true,remembered:true,remaining:''});
});

async function server(t, handler) {
  const http = createServer(handler);
  await new Promise(resolve => http.listen(0,'127.0.0.1',resolve));
  t.after(() => { http.closeAllConnections(); http.close(); });
  return 'http://127.0.0.1:' + http.address().port;
}

const card = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="250" viewBox="0 0 480 250">' +
  '<rect width="480" height="250" rx="14" fill="#153d38"/><g fill="#f2faef" font-family="Arial">' +
  '<text x="34" y="52" font-size="27" font-weight="bold">Mountain shuttle</text>' +
  '<text x="34" y="84" font-size="16">Daily departures from Pine Lodge</text>' +
  '<path stroke="#83b9a6" d="M34 113H446M34 154H446"/>' +
  '<g font-size="17"><text x="34" y="140">Destination</text><text x="291" y="140">Time</text>' +
  '<text x="34" y="185">Lake Louise</text><text x="291" y="185">08:30</text>' +
  '<text x="34" y="219">Moraine Lake</text><text x="291" y="219">10:00</text></g></g></svg>';
const imageTranslation = '# 山区接驳车\n\n每天从 Pine Lodge 发车\n\n| 目的地 | 时间 |\n| --- | --- |\n| Lake Louise | 08:30 |\n| Moraine Lake | 10:00 |';
const paragraph = 'The shuttle leaves from Pine Lodge.\n\nIt runs every day.';
function serveCard(res) {
  res.writeHead(200,{'Content-Type':'image/svg+xml'});
  res.end(card);
}

async function resultView(worker,tabId) {
  return worker.evaluate(async id => {
    const [state] = await chrome.scripting.executeScript({target:{tabId:id},func:() => {
      const host = document.querySelector('#web-translation-popup');
      if (!host) return null;
      const root = chrome.dom.openOrClosedShadowRoot(host);
      const send = root.querySelector('.send:enabled')?.getBoundingClientRect();
      return { text:root.textContent, cells:root.querySelectorAll('td').length,
        images:root.querySelectorAll('img').length, headings:root.querySelectorAll('h2').length,
        send:send ? [send.x+send.width/2,send.y+send.height/2] : null };
    }});
    return state.result;
  },tabId);
}

async function until(read, predicate) {
  let state;
  for (let n=0;n<90;n++) {
    state = await read();
    if (predicate(state)) return state;
    await delay(55);
  }
  assert.fail('Missing popup state. Last state ' + JSON.stringify(state));
}

test('selection and image menus use the real worker, crop with consent and leave originals unchanged',async t => {
  const requests = [];
  const cdn = await server(t,(_,res) => serveCard(res));
  const origin = await server(t,async (req,res) => {
    if (req.url === '/v1/responses') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString());
      requests.push({payload,auth:req.headers.authorization});
      res.writeHead(200,{'Content-Type':'application/json'});
      const text = typeof payload.input === 'string'
        ? '接驳车每天从 Pine Lodge 发车。\n<img src=x onerror=alert(1)>'
        : imageTranslation;
      res.end(JSON.stringify({output:[{type:'message',content:[{type:'output_text',text}]}]}));
    } else if (req.url === '/card.svg') serveCard(res);
    else {
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      res.end('<!doctype html><style>body{margin:58px auto;width:850px;font:19px/1.6 Georgia;color:#153d38}'+
        'p{white-space:pre-line}img{display:block}h1{margin:0 0 20px;font-size:42px}'+
        'small{letter-spacing:2px;font:600 13px Arial;color:#477769}</style>'+
        '<small>ALPINE TRAILS &nbsp; / &nbsp; VISITOR GUIDE</small><h1>Getting around the lakes</h1>'+
        '<p>'+paragraph+'</p><img width="480" height="250" src="/card.svg">');
    }
  });
  const dirs = unpack(t);
  // Headless Chrome has no native menu UI. Only the temporary fixture gets a test
  // entry point and <all_urls> as a substitute for the native activeTab grant.
  const path = join(dirs.extension,'manifest.json');
  const manifest = JSON.parse(readFileSync(path,'utf8'));
  manifest.host_permissions = ['<all_urls>'];
  writeFileSync(path,JSON.stringify(manifest));
  appendFileSync(join(dirs.extension,'background.js'),'\nglobalThis.triggerMenu = handleMenu;\n');
  const {context,settings,worker} = await launch(t,dirs);
  const page = await context.newPage();
  await page.goto(origin+'/article');
  const tabId = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url).id,page.url());
  const view = () => resultView(worker,tabId);
  const trigger = async info => worker.evaluate(async ({id,info}) => {
    const tab = await chrome.tabs.get(id);
    void globalThis.triggerMenu({...info,frameId:0,pageUrl:tab.url},tab);
  },{id:tabId,info});
  const select = async () => {
    await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('p')));
    await trigger({menuItemId:'translate-selection',selectionText:paragraph});
  };
  const picture = async () => trigger({menuItemId:'translate-image',srcUrl:await page.locator('img').evaluate(img => img.currentSrc)});
  const close = async () => {
    await page.keyboard.press('Escape');
    await until(view, value => !value);
  };
  await select();
  await until(view,v => v?.text.includes('保存 API 密钥'));
  assert.equal(requests.length,0);
  await close();

  await settings.bringToFront();
  await settings.fill('#endpoint',origin+'/v1/responses');
  await settings.fill('#model','vision-fixture');
  await settings.fill('#language','中文（中国大陆）');
  await settings.fill('#key','local-only');
  await settings.click('#save');
  await settings.locator('[data-state=saved]').waitFor();
  await page.bringToFront();
  const original = await page.locator('body').innerHTML();
  await select();
  const text = await until(view,v => v?.text.includes('复制译文'));
  assert.ok(text.text.includes('<img src=x'));
  assert.equal(text.images,0);
  assert.equal(requests[0].auth,'Bearer local-only');
  assert.equal(requests[0].payload.input,paragraph);
  assert.equal(requests[0].payload.model,'vision-fixture');
  assert.match(requests[0].payload.instructions,/中文（中国大陆）/);
  assert.equal(await page.locator('body').innerHTML(),original);
  await close();

  await page.evaluate(() => getSelection().removeAllRanges());
  await picture();
  const image = await until(view,v => v?.cells === 4);
  assert.equal(image.headings,1);
  assert.ok(image.text.includes('Pine Lodge'));
  assert.equal(await page.locator('body').innerHTML(),original);
  assert.equal(requests.length,2);
  await page.screenshot({path:'dist/preview.png'});
  await page.evaluate(() => history.pushState(null,'','/other-page'));
  assert.equal(await view(),null,'An existing popup must not survive a route change');

  await page.locator('img').evaluate(async (img,url) => {img.src = url; await img.decode();},cdn+'/card.svg');
  const crossOrigin = await page.locator('img').getAttribute('src');
  await picture();
  await until(view,v => v?.send);
  assert.equal(requests.length,2);
  await close();
  await delay(550);
  assert.equal(requests.length,2);
  await picture();
  const preview = await until(view,v => v?.send);
  assert.equal(requests.length,2);
  await page.mouse.click(...preview.send);
  await until(view,v => v?.cells === 4);
  assert.equal(requests.length,3);
  for (const {payload} of requests.slice(1)) {
    assert.doesNotMatch(JSON.stringify(payload),/127\.0\.0\.1|\/article|card\.svg/);
    const src = payload.input[0].content[1].image_url;
    assert.ok(src.startsWith('data:image/png;base64,'));
    const pixels = Buffer.from(src.split(',')[1],'base64');
    assert.equal(pixels.readUInt32BE(16),480);
    assert.ok([249,250].includes(pixels.readUInt32BE(20)));
  }
  await close();
  assert.equal(await page.locator('img').getAttribute('src'),crossOrigin);
});
