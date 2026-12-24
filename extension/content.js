(() => {
  if (globalThis.webTranslationReady) return;
  globalThis.webTranslationReady = true;
  const { parseBlocks, placePanel, copyBlocks } = globalThis.webTranslationFormat;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host {
      all:initial!important;position:fixed!important;inset:0 auto auto 0!important;
      padding:0!important;margin:0!important;border:0!important;background:transparent!important;
      width:0!important;height:0!important;overflow:visible!important;z-index:2147483647!important;
      direction:ltr!important;color-scheme:light dark!important;
    }
    * { box-sizing:border-box }
    article {
      --ink:light-dark(#20283a,#f1f3fa);--muted:light-dark(#626d84,#b4bed4);
      --rule:light-dark(#e5e9f2,#3e4658);--blue:light-dark(#3456cc,#afc1ff);--soft:light-dark(#eff3ff,#313f62);
      position:fixed;display:flex;flex-direction:column;width:min(368px,100vw - 24px);
      max-height:calc(100vh - 24px);border:1px solid var(--rule);border-radius:16px;
      color:var(--ink);background:light-dark(white,#202633);overflow:hidden;
      font:14px/1.65 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;text-align:left;
      box-shadow:0 14px 48px #101c3930,0 2px 8px #101c3910;
      user-select:text;letter-spacing:normal;
    }
    header,footer {display:flex;align-items:center;gap:8px;flex:none}
    header {padding:12px 12px 10px 17px;font-weight:620;font-size:14px;border-bottom:1px solid var(--rule)}
    header svg {color:#fff;background:#3659ce;border-radius:7px;width:25px;height:25px;padding:3px;flex:none}
    header span {color:var(--muted);font-size:13px;font-weight:450;max-width:55%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    button {font:inherit;font-weight:560;color:var(--blue);cursor:pointer;background:var(--soft);border:0;border-radius:8px;padding:6px 13px}
    button:hover {filter:brightness(.94)}
    button:focus-visible {outline:2px solid var(--blue);outline-offset:2px}
    header button {color:var(--muted);font:22px/28px system-ui;background:transparent;margin-left:auto;padding:0;width:28px}
    header button:hover {background:var(--soft)}
    main {padding:15px 18px;font-size:15px;line-height:1.75;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}
    main>* {margin:0}
    main>*+* {margin-top:10px}
    p {white-space:pre-wrap}
    h2,h3 {font-size:18px;line-height:1.45}
    h3 {font-size:16px}
    ul {padding-inline-start:22px}
    ol {list-style:none;padding:0}
    li+li {margin-top:4px}
    table {border-collapse:collapse;width:100%;font-size:14px;line-height:1.5}
    th,td {text-align:start;border:1px solid var(--rule);padding:6px 9px;min-width:56px}
    th {background:var(--soft);font-weight:620}
    img {display:block;max-width:100%;max-height:35vh;object-fit:contain;margin-inline:auto;border:1px solid var(--rule);border-radius:6px}
    small {display:block;font-size:13px;color:var(--muted)}
    footer {justify-content:flex-end;padding:0 16px 14px;font-size:13px}
    footer:empty {display:none}
    .send {color:#fff;background:#3659ce}
    .loading {font-size:14px;color:var(--muted);display:flex;gap:10px;align-items:center}
    .loading:before {content:"";width:13px;height:13px;border-radius:50%;border:2px solid var(--soft);border-top-color:var(--blue);animation:spin .8s linear infinite}
    @keyframes spin {to {transform:rotate(360deg)}}
    @media (prefers-reduced-motion:reduce) {.loading:before {animation:none}}
  `);

  function node(tag, text) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function brandIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2.2');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('d', 'M2 5h13M8 2v3m4 0c-.8 5.2-4.6 9.1-9.3 11.1M5 8c1.1 2.7 3.4 5.4 6.1 7M12 21l4.5-12h1L22 21m-8.5-4h7');
    svg.append(path);
    return svg;
  }

  function render(block) {
    if (block.type === 'heading') return node(block.level === 1 ? 'h2' : 'h3', block.text);
    if (block.type === 'list') {
      const list = node(block.ordered ? 'ol' : 'ul');
      for (const item of block.items) list.append(node('li', item));
      return list;
    }
    if (block.type === 'table') {
      const table = node('table');
      block.rows.forEach((row, index) => {
        const tr = node('tr');
        for (const cell of row) tr.append(node(index ? 'td' : 'th', cell));
        table.append(tr);
      });
      return table;
    }
    return node('p', block.text);
  }

  function selectionRect() {
    const selection = getSelection();
    return selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;
  }

  function isEditableSelection() {
    let focus = document.activeElement;
    while (focus?.shadowRoot?.activeElement) focus = focus.shadowRoot.activeElement;
    const selection = getSelection();
    return [focus, selection?.anchorNode, selection?.focusNode].some(value => {
      const element = value?.nodeType === Node.ELEMENT_NODE ? value : value?.parentElement;
      return element?.matches('input, textarea') || element?.isContentEditable;
    });
  }

  function findImage(srcUrl) {
    const matches = Array.from(document.images).filter(img => (img.currentSrc || img.src) === srcUrl);
    const hovered = matches.filter(img => img.matches(':hover'));
    return matches.length === 1 ? matches[0] : hovered.length === 1 ? hovered[0] : null;
  }

  function readImage(img) {
    const canvas = node('canvas');
    const scale = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = canvas.getContext('2d');
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    try {
      const png = canvas.toDataURL('image/png');
      if (png.length < 8_000_000) return png;
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.93);
    } catch (error) {
      if (error.name === 'SecurityError') return null;
      throw error;
    }
  }

  const viewport = () => ({width:innerWidth, height:innerHeight});
  const bounds = image => {
    const { left, top, width, height } = image.getBoundingClientRect();
    return { left, top, width, height };
  };

  let active;
  function close(job, notify = true) {
    if (active !== job) return;
    active = null;
    clearTimeout(job.timer);
    job.events.abort();
    job.host?.remove();
    job.answer?.({ok:false});
    if (notify) chrome.runtime.sendMessage({type:'dismiss', id:job.id}).catch(() => {});
  }

  function reposition(job) {
    const { left, top } = placePanel(job.anchor, job.panel.getBoundingClientRect(), viewport(), job.kind);
    Object.assign(job.panel.style, {left:left + 'px', top:top + 'px'});
  }

  function mount(job) {
    if (job.host) return;
    const host = node('div');
    host.id = 'web-translation-popup';
    host.lang = 'zh-CN';
    host.popover = 'manual';
    const root = host.attachShadow({mode:'closed'});
    root.adoptedStyleSheets = [sheet];
    const panel = node('article');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '随手译');
    const header = node('header');
    const exit = node('button', '×');
    exit.setAttribute('aria-label', '关闭');
    exit.title = '关闭 (Esc)';
    exit.onclick = () => close(job);
    header.append(brandIcon(), '随手译', node('span','→ ' + job.language), exit);
    const main = node('main');
    main.setAttribute('aria-live', 'polite');
    const footer = node('footer');
    panel.append(header, main, footer);
    root.append(panel);
    document.documentElement.append(host);
    host.showPopover();
    Object.assign(job, {host, panel, main, footer});
    const options = {capture:true, signal:job.events.signal};
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape') close(job);
    }, options);
    window.addEventListener('pointerdown', event => {
      if (!event.composedPath().includes(host)) close(job);
    }, options);
    window.addEventListener('resize', () => reposition(job), options);
  }

  function reset(job) {
    mount(job);
    clearTimeout(job.timer);
    job.main.replaceChildren();
    job.footer.replaceChildren();
    job.main.scrollTop = 0;
  }

  function failure(job, message) {
    job.answer?.({ok:false});
    job.answer = null;
    reset(job);
    job.main.append(node('p', message));
    reposition(job);
  }

  function loading(job) {
    reset(job);
    const status = node('p', job.kind === 'image' ? '正在识别并翻译图片…' : '正在翻译…');
    status.className = 'loading';
    job.main.append(status);
    reposition(job);
    job.timer = setTimeout(() => failure(job, '等待超时，请检查网络或接口设置。'), 100000);
  }

  function result(job, text) {
    reset(job);
    job.main.dir = 'auto';
    let plainText = text;
    if (job.kind === 'image') {
      const blocks = parseBlocks(text);
      for (const block of blocks) job.main.append(render(block));
      plainText = copyBlocks(blocks);
    } else job.main.append(node('p', text));
    const copy = node('button', '复制译文');
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(plainText);
        copy.textContent = '已复制';
      } catch {
        copy.textContent = '请选中译文手动复制';
      }
      setTimeout(() => { copy.textContent = '复制译文'; }, 2200);
    };
    job.footer.append(copy);
    reposition(job);
  }

  function open(msg) {
    if (active) close(active, false);
    const job = active = {id:msg.id, kind:msg.kind, language:msg.language, events:new AbortController()};
    const pageUrl = location.href;
    window.addEventListener('pagehide', () => close(job), {signal:job.events.signal});
    window.navigation?.addEventListener('currententrychange', () => {
      if (location.href !== pageUrl) close(job);
    }, {signal:job.events.signal});
    const img = job.kind === 'image' ? findImage(msg.srcUrl) : null;
    job.anchor = img?.getBoundingClientRect() ?? selectionRect();
    if (msg.error) {
      failure(job, msg.error);
      return {ok:false};
    }
    if (job.kind === 'text') {
      if (isEditableSelection()) {
        failure(job, '为保护隐私，已跳过可编辑区域。');
        return {ok:false};
      }
      loading(job);
      return {ok:true, selection:getSelection()?.toString()};
    }
    if (!img?.complete || !img.naturalWidth || !img.getBoundingClientRect().width) {
      failure(job, '无法确定这张图片，请等图片加载完成，或在新标签页打开后再试。');
      return {ok:false};
    }
    const dataUrl = readImage(img);
    if (dataUrl) {
      loading(job);
      return {ok:true, dataUrl};
    }
    // Keep the popup off screen until the worker has cropped the visible image.
    if (document.hidden || (visualViewport && visualViewport.scale !== 1)) {
      failure(job, '请在当前标签页恢复正常缩放后重试。');
      return {ok:false};
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && job.region) close(job);
    }, {signal:job.events.signal});
    job.image = img;
    job.src = msg.srcUrl;
    job.region = {rect:bounds(img), viewport:viewport()};
    job.timer = setTimeout(() => failure(job, '无法获取可见图片，请重试。'), 10000);
    return {ok:true, region:job.region};
  }

  function confirmImage(job, msg, reply) {
    const img = job.image;
    if (!img?.isConnected || document.hidden || (img.currentSrc || img.src) !== job.src ||
        JSON.stringify(job.region) !== JSON.stringify({rect:bounds(img),viewport:viewport()})) {
      failure(job, '图片位置已变化，请重新右键翻译。');
      reply({ok:false});
      return;
    }
    reset(job);
    job.answer = reply;
    const preview = node('img');
    preview.alt = '将发送的图片区域';
    preview.onload = () => { if (active === job) { send.disabled = false; reposition(job); } };
    preview.onerror = () => { if (active === job) failure(job, '预览加载失败，已取消发送。'); };
    const send = node('button', '翻译此区域');
    send.disabled = true;
    send.className = 'send';
    send.onclick = event => {
      if (!event.isTrusted || document.hidden || !job.answer) return;
      job.answer = null;
      job.region = null;
      loading(job);
      reply({ok:true});
    };
    job.main.append(node('small', '无法直接读取原图。请确认下方可见区域，只会发送这部分内容。'), preview);
    job.footer.append(send);
    preview.src = msg.dataUrl;
    reposition(job);
    job.timer = setTimeout(() => failure(job, '预览已超时，没有发送图片。'), 90000);
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    try {
      if (message.type === 'open') {
        reply(open(message));
        return;
      }
      const job = active;
      if (!job || message.id !== job.id) { reply({ok:false}); return; }
      if (message.type === 'confirm') {
        confirmImage(job, message, reply);
        return true;
      }
      if (message.type === 'result') result(job, message.text);
      if (message.type === 'failure') failure(job, message.error);
      if (message.type === 'cancel') close(job, false);
      reply({ok:true});
    } catch {
      if (active?.id === message.id) failure(active, '无法在当前页面读取或显示内容，请在普通网页中重试。');
      reply({ok:false});
    }
  });
})();
