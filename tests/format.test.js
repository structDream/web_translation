import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../extension/format.js';

const { parseBlocks } = globalThis.webTranslationFormat;

test('headings, aligned lists and paragraphs preserve reading order and line breaks', () => {
  const blocks = parseBlocks('# 说明\r\n\r\n第一行\n第二行\n- 米\n- 水\n1. 洗米\n2. 加水\n## 备注');
  assert.deepEqual(blocks, [
    {type:'heading', level:1, text:'说明'},
    {type:'paragraph', text:'第一行\n第二行'},
    {type:'list', ordered:false, items:['米','水']},
    {type:'list', ordered:true, items:['1. 洗米','2. 加水']},
    {type:'heading', level:2, text:'备注'}
  ]);
});

test('years and authored numbering survive rendering and copying', () => {
  const { copyBlocks } = globalThis.webTranslationFormat;
  const years = '2024. OpenAI\n2025. Anthropic';
  assert.deepEqual(parseBlocks(years)[0].items, years.split('\n'));
  assert.equal(copyBlocks(parseBlocks(years + '\n\n| 年 | 名 |\n|---|---|\n|2025|A|')), years+'\n\n年\t名\n2025\tA');
});

test('Markdown tables preserve rows and cells, including escaped pipes', () => {
  const text = '| 产品 | 价格 |\n| :--- | ---: |\n| 茶\\|果汁 | ￥20 |\n| 水 |  |\n下一段';
  assert.deepEqual(parseBlocks(text), [
    {type:'table', rows:[['产品','价格'],['茶|果汁','￥20'],['水','']]},
    {type:'paragraph',text:'下一段'}
  ]);
  assert.equal(parseBlocks('A | B\n--- | ---\n3 | 4')[0].type,'table');
});

test('no markup or network interpretation and malformed tables lose no content', () => {
  const hostile = '<script>alert(1)</script>\n![alt](https://example.test/tracker)\n<img src=x onerror=alert(2)>';
  assert.deepEqual(parseBlocks(hostile), [{ type:'paragraph', text:hostile }]);
  const broken = '|A|B|\n|---|---|\n|1|2|3|';
  assert.deepEqual(parseBlocks(broken), [{type:'paragraph',text:broken}]);
});

test('when there is room the image and translation are side by side', () => {
  const { placePanel } = globalThis.webTranslationFormat;
  const panel = {width:368,height:316};
  const view = {width:1060,height:730};
  const anchor = {left:105,right:585,top:286,bottom:536};
  const point = placePanel(anchor,panel,view,'image');
  assert.ok(point.left > anchor.right && point.top === anchor.top);
  const left = placePanel({...anchor,left:510,right:990},panel,view,'image');
  assert.ok(left.left + panel.width < 510);
});

test('small viewports, multiline selections and anchors near the bottom stay on screen', () => {
  const { placePanel } = globalThis.webTranslationFormat;
  const point = placePanel({left:750, top:550, bottom:580}, {width:360,height:240}, {width:800,height:600});
  assert.ok(point.left + 360 <= 790 && point.left >= 10);
  assert.ok(point.top + 240 <= 540);
  const tiny = placePanel(null, {width:295,height:255}, {width:320, height:280});
  assert.ok(tiny.left >= 10 && tiny.top >= 10 && tiny.top + 255 <= 270);
});
