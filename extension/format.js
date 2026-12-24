// Injected as a classic script into Chrome's isolated world.
(() => {
  if (globalThis.webTranslationFormat) return;

  function cells(line) {
    const row = line.trim().replace(/^\||(?<!\\)\|$/g, '');
    return row.split(/(?<!\\)\|/).map(value => value.trim().replaceAll('\\|', '|'));
  }

  function tableAt(lines, start) {
    if (!lines[start].includes('|') || !lines[start + 1]?.includes('|')) return null;
    const separator = cells(lines[start + 1]);
    if (separator.length < 2 || separator.some(col => !/^:?-{3,}:?$/.test(col))) return null;
    const rows = [cells(lines[start])];
    for (let i = start + 2; lines[i]?.includes('|'); i++) rows.push(cells(lines[i]));
    if (rows.some(row => row.length !== separator.length)) return null;
    return rows;
  }

  function parseBlocks(text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let previous;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) { previous = null; continue; }
      const table = tableAt(lines, i);
      const heading = line.match(/^(#{1,6})\s+(.+)/);
      const item = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)/);
      if (table) {
        blocks.push({ type:'table', rows:table });
        i += table.length;
      } else if (heading) {
        blocks.push({ type:'heading', level:heading[1].length, text:heading[2] });
      } else if (item) {
        const ordered = /^\s*\d/.test(line);
        const value = ordered ? line.trimStart() : item[1];
        if (previous?.type === 'list' && previous.ordered === ordered) previous.items.push(value);
        else blocks.push({ type:'list', ordered, items:[value] });
      } else if (previous?.type === 'paragraph') {
        previous.text += '\n' + line;
      } else {
        blocks.push({ type:'paragraph', text:line });
      }
      previous = blocks.at(-1);
    }
    return blocks;
  }

  function placePanel(anchor, panel, viewport, kind) {
    const right = viewport.width - panel.width - 12;
    const bottom = viewport.height - panel.height - 12;
    if (kind === 'image' && anchor) {
      const top = Math.max(12, Math.min(anchor.top, bottom));
      if (anchor.right + 14 <= right) return {left:Math.max(12,anchor.right + 14),top};
      if (anchor.left - 14 - panel.width >= 12) return {left:Math.min(right,anchor.left - 14 - panel.width),top};
    }
    let top = anchor ? anchor.bottom + 10 : 16;
    if (anchor && top > bottom) {
      const above = anchor.top - 10 - panel.height;
      top = above >= 12 ? above : Math.min(top, bottom);
    }
    return { left: Math.max(12, Math.min(anchor?.left ?? right, right)),
      top: Math.max(12, Math.min(top, bottom)) };
  }

  function copyBlocks(blocks) {
    return blocks.map(block => {
      if (block.type === 'list') return block.items.map(item => block.ordered ? item : '• ' + item).join('\n');
      if (block.type === 'table') return block.rows.map(row => row.join('\t')).join('\n');
      return block.text;
    }).join('\n\n');
  }

  globalThis.webTranslationFormat = { parseBlocks, placePanel, copyBlocks };
})();
