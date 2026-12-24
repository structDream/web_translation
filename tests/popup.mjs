import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';

test('a transient isolated popup keeps the selection, blocks markup and ignores stale replies', async t => {
  const browser = await chromium.launch({ channel:'chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport:{width:340,height:360} });
  await page.setContent('<p style="margin-top:240px">Original text</p>');
  await page.evaluate(() => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (args) {
      window.mode = args.mode;
      window.root = attach.call(this, args);
      return window.root;
    };
    chrome.runtime = {
      id:'test', onMessage:{ addListener(fn) { window.receive = fn; } },
      sendMessage:async message => { window.dismissed = message; }
    };
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value => {window.lastCopy = value;}}});
    getSelection().selectAllChildren(document.querySelector('p'));
  });
  for (let n = 0; n < 2; n++) {
    await page.addScriptTag({path:'extension/format.js'});
    await page.addScriptTag({path:'extension/content.js'});
  }
  const send = msg => page.evaluate(message => {
    let reply;
    receive(message, {id:'test'}, response => { reply = response; });
    return reply;
  }, msg);
  assert.ok((await send({type:'open', id:'one', kind:'text', language:'简体中文'})).ok);
  assert.equal(await page.evaluate(() => mode), 'closed');
  await send({type:'open', id:'two', kind:'text', language:'简体中文'});
  await send({type:'result', id:'two', text:'新译文 <img src=x onerror=alert(1)>'});
  await send({type:'result', id:'one', text:'旧译文'});
  const state = await page.evaluate(() => {
    const box = root.querySelector('[role=dialog]').getBoundingClientRect();
    return { html:root.querySelectorAll('img,script').length, text:root.textContent,
      logo:Boolean(root.querySelector('header svg[aria-hidden="true"]')),
      inside:box.x >= 0 && box.y >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      selected:getSelection().toString() };
  });
  assert.equal(state.html, 0);
  assert.equal(state.logo,true);
  assert.match(state.text, /新译文 <img/);
  assert.doesNotMatch(state.text, /旧译文/);
  assert.equal(state.selected, 'Original text');
  assert.ok(state.inside);
  await page.evaluate(() => root.querySelector('footer button').click());
  assert.equal(await page.evaluate(() => lastCopy), '新译文 <img src=x onerror=alert(1)>');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => root.host.isConnected), false);
  assert.deepEqual(await page.evaluate(() => dismissed), {type:'dismiss',id:'two'});
  assert.equal(await page.locator('p').innerText(), 'Original text');
  await page.evaluate(() => {
    const nested = document.createElement('section');
    document.body.append(nested);
    const field = document.createElement('input');
    nested.attachShadow({mode:'open'}).append(field);
    field.value = 'private';
    field.focus();
    field.select();
  });
  assert.equal((await send({type:'open', id:'editable', kind:'text', language:'简体中文'})).ok, false);
  await page.evaluate(() => {
    const p = document.querySelector('p');
    p.contentEditable = 'true';
    getSelection().selectAllChildren(p);
    p.blur();
  });
  assert.equal((await send({type:'open', id:'blurred', kind:'text', language:'简体中文'})).ok, false);
  const srcUrl = await page.evaluate(async () => {
    const img = new Image();
    img.src = document.createElement('canvas').toDataURL();
    document.body.append(img);
    await img.decode();
    HTMLCanvasElement.prototype.toDataURL = () => {throw new DOMException('tainted', 'SecurityError');};
    return img.src;
  });
  assert.ok((await send({type:'open', id:'image', kind:'image', srcUrl, language:'简体中文'})).region);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {value:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.deepEqual(await page.evaluate(() => dismissed), {type:'dismiss',id:'image'});
});
