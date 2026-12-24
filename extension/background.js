import { loadConfig, originPermission } from './config.js';
import { translate } from './api.js';
import { captureCrop } from './capture.js';

const jobs = new Map();
const textId = 'translate-selection';
const imageId = 'translate-image';

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  const documentUrlPatterns = ['https://*/*','http://*/*'];
  chrome.contextMenus.create({ id:textId, title:'翻译选中文字', contexts:['selection'], documentUrlPatterns });
  chrome.contextMenus.create({ id:imageId, title:'翻译图片', contexts:['image'], documentUrlPatterns });
  await chrome.storage.local.setAccessLevel?.({accessLevel:'TRUSTED_CONTEXTS'});
});

function send(job, type, data = {}) {
  return chrome.tabs.sendMessage(job.tabId, {type, id:job.id, ...data}, {documentId:job.documentId});
}

function cancel(tabId, hide = true) {
  const job = jobs.get(tabId);
  if (!job) return;
  jobs.delete(tabId);
  job.controller.abort();
  if (hide && job.documentId) send(job, 'cancel').catch(() => {});
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type !== 'dismiss' || sender.id !== chrome.runtime.id) return;
  const job = jobs.get(sender.tab?.id);
  if (job && job.id === message.id && job.documentId === sender.documentId) cancel(job.tabId, false);
});
chrome.tabs.onRemoved.addListener(id => cancel(id, false));
chrome.tabs.onUpdated.addListener((id, changes) => {
  if (changes.status === 'loading' || changes.url) cancel(id);
});
chrome.tabs.onActivated.addListener(({tabId, windowId}) => {
  for (const job of jobs.values()) {
    if (job.preparingImage && job.windowId === windowId && tabId !== job.tabId) cancel(job.tabId);
  }
});

async function badge(tabId, message = '') {
  await Promise.all([
    chrome.action.setBadgeText({tabId, text:message ? '!' : ''}),
    chrome.action.setTitle({tabId, title:message || '随手译 · 翻译设置'})
  ]).catch(() => {});
}

async function permitted(config) {
  return chrome.permissions.contains({origins:[originPermission(config.endpoint)]});
}

async function prepareCrop(job, tab, region) {
  const {signal} = job.controller;
  const dataUrl = await captureCrop(tab, region, signal);
  signal.throwIfAborted();
  const answer = await send(job, 'confirm', {dataUrl});
  if (answer?.ok) return dataUrl;
}

function selectedText(menuText, selection) {
  const compact = text => text.trim().replace(/\s+/g, ' ');
  return selection && compact(selection) === compact(menuText) ? selection : menuText;
}

export async function handleMenu(info, tab) {
  if (!tab?.id || info.editable || ![textId,imageId].includes(info.menuItemId)) return;
  const kind = info.menuItemId === textId ? 'text' : 'image';
  if (kind === 'text' && !info.selectionText?.trim()) return;
  cancel(tab.id);
  const job = {id:crypto.randomUUID(), tabId:tab.id, windowId:tab.windowId, controller:new AbortController()};
  job.preparingImage = kind === 'image';
  jobs.set(tab.id,job);
  const {signal} = job.controller;
  // Keep a pending preview or streaming translation alive, never an idle worker.
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  let fallback = '无法在此页使用随手译，请在普通网页中重试。';
  try {
    await badge(tab.id);
    const config = await loadConfig(chrome.storage);
    const frameId = info.frameId ?? 0;
    const [injection] = await chrome.scripting.executeScript({
      target:{tabId:tab.id, frameIds:[frameId]}, files:['format.js','content.js']
    });
    if (!injection?.documentId || signal.aborted) return;
    job.documentId = injection.documentId;
    const error = !config.apiKey ? '请先点击工具栏的「随手译」，填写并保存 API 密钥。'
      : !await permitted(config) ? '接口未授权，请在随手译设置中重新保存并授权。' : '';
    signal.throwIfAborted();
    const reply = await send(job, 'open', {
      kind, language:config.language, error,
      ...(kind === 'image' ? {srcUrl:info.srcUrl} : {})
    });
    if (signal.aborted || error || !reply?.ok) return;
    let payload;
    if (kind === 'text') {
      payload = {kind, text:selectedText(info.selectionText, reply.selection)};
    } else {
      let dataUrl = reply.dataUrl;
      if (!dataUrl) {
        if (frameId !== 0 || !reply.region) {
          await send(job, 'failure', {error:'无法安全读取框架内的图片，请在新标签页打开图片后重试。'});
          return;
        }
        fallback = '无法截取该图片，请保持图片可见并在当前标签页重试。';
        dataUrl = await prepareCrop(job, tab, reply.region);
        if (signal.aborted || !dataUrl) return;
      }
      payload = {kind, dataUrl};
    }
    const latest = await loadConfig(chrome.storage);
    if (signal.aborted) return;
    if (config.endpoint !== latest.endpoint || config.apiKey !== latest.apiKey || !await permitted(config)) {
      await send(job, 'failure', {error:'接口或授权已变化，已取消发送，请重新翻译。'});
      return;
    }
    if (job.preparingImage) {
      const [current] = await chrome.tabs.query({windowId:tab.windowId, active:true});
      if (current?.id !== tab.id) {
        await send(job, 'cancel');
        return;
      }
      job.preparingImage = false;
    }
    signal.throwIfAborted();
    try {
      const text = await translate(config, payload, signal);
      if (!signal.aborted) await send(job, 'result', {text});
    } catch (error) {
      if (signal.aborted) return;
      const message = error.constructor === Error ? error.message : '翻译失败，请检查网络和接口设置。';
      await send(job, 'failure', {error:message});
    }
  } catch {
    if (signal.aborted) return;
    if (job.documentId) await send(job, 'failure', {error:fallback}).catch(() => badge(tab.id, fallback));
    else await badge(tab.id, fallback);
  } finally {
    clearInterval(keepAlive);
    if (jobs.get(tab.id) === job) jobs.delete(tab.id);
  }
}

chrome.contextMenus.onClicked.addListener(handleMenu);
