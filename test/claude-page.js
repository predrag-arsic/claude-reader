// A stand-in for Claude's chat page, built from the markup the spec describes.
// Two layouts exist because Claude has shipped both; the reader must handle each.
// Virtual mode mounts only the rows near the viewport, like Claude's transcript does.

// Builds one row's markup. Lives in one function so the browser-side mock can reuse its source.
function rowHtml(layout, turn, index) {
  const files = (turn.files ?? []).map((name) => `<div data-testid="file-thumbnail" title="${name}"></div>`).join('');
  if (turn.role === 'user') {
    const message = `<div data-testid="user-message">${turn.html}</div>`;
    return layout === 'current'
      ? `<div data-testid="transcript-row" data-index="${index}">${message}${files}</div>`
      : `<div data-test-render-count="${index}">${message}${files}</div>`;
  }
  const streaming = turn.streaming ? 'true' : 'false';
  const markdown = turn.streaming ? 'progressive-markdown' : 'standard-markdown';
  const status = `<div data-cds="TurnStatus">${turn.status ?? 'Thought for 12s'}</div>`;
  const actions = `<div data-testid="message-actions"><button>${turn.actions ?? 'Copy'}</button></div>`;
  if (layout === 'current') {
    return `<div data-testid="transcript-row" data-index="${index}"><div data-testid="assistant-message" data-is-streaming="${streaming}">`
      + `<h2 class="sr-only">Claude said</h2>${status}<div class="${markdown}">${turn.html}</div>${actions}</div></div>`;
  }
  return `<div data-test-render-count="${index}"><div data-is-streaming="${streaming}">`
    + `<div class="font-claude-response">${status}${turn.html}${actions}</div></div></div>`;
}

// The browser half: keeps the turns in an array, mounts them, and exposes window.mock.
function mockScript(layout, virtual) {
  return `
(() => {
  const LAYOUT = ${JSON.stringify(layout)};
  const VIRTUAL = ${JSON.stringify(virtual)};
  const ESTIMATE = 330;
  const rowHtml = ${rowHtml.toString()};
  const list = document.querySelector('.list');
  const sizer = document.querySelector('[data-testid="transcript-sizer"]') ?? document.querySelector('.sizer');
  const spacer = document.querySelector('[data-testid="transcript-spacer"]') ?? document.querySelector('.spacer');
  const rows = [];

  const build = (row) => {
    const template = document.createElement('template');
    template.innerHTML = rowHtml(LAYOUT, row.turn, row.index);
    return template.content.firstElementChild;
  };
  const mountAt = (row) => {
    row.node = build(row);
    const next = rows.slice(row.index + 1).find((r) => r.node && r.node.isConnected);
    sizer.insertBefore(row.node, next ? next.node : null);
  };
  const layout = () => {
    if (!VIRTUAL) {
      rows.forEach((row) => { if (!row.node) mountAt(row); });
      return;
    }
    let y = 0;
    rows.forEach((row) => { row.top = y; y += row.height || ESTIMATE; });
    const lo = list.scrollTop - 600;
    const hi = list.scrollTop + list.clientHeight + 600;
    rows.forEach((row) => {
      const inView = row.top + (row.height || ESTIMATE) >= lo && row.top <= hi;
      if (inView && !row.node) mountAt(row);
      if (!inView && row.node) { row.height = row.node.offsetHeight; row.node.remove(); row.node = null; }
    });
    const mounted = rows.filter((row) => row.node);
    mounted.forEach((row) => { row.height = row.node.offsetHeight; });
    spacer.style.height = (mounted[0]?.top ?? y) + 'px';
    sizer.style.height = y + 'px';
  };
  const add = (turn) => {
    rows.push({ turn, index: rows.length, node: null, height: 0 });
  };
  const replace = (row) => {
    if (!row.node) return;
    const fresh = build(row);
    row.node.replaceWith(fresh);
    row.node = fresh;
  };

  window.__addInitial = (turns) => { turns.forEach(add); layout(); };
  window.mock = {
    addTurn(turn) { add(turn); layout(); },
    setHtml(i, html) { rows[i].turn = { ...rows[i].turn, html }; replace(rows[i]); },
    finish(i) { rows[i].turn = { ...rows[i].turn, streaming: false }; replace(rows[i]); },
    setChrome(i, chrome) { rows[i].turn = { ...rows[i].turn, ...chrome }; replace(rows[i]); },
    replaceTail(from, turns) {
      rows.slice(from).forEach((row) => { if (row.node) row.node.remove(); });
      rows.length = from;
      turns.forEach(add);
      layout();
    },
    redraw(i) {
      const row = rows[i];
      if (!row.node) return;
      const copy = row.node.cloneNode(true);
      row.node.replaceWith(copy);
      row.node = copy;
    },
  };
  if (VIRTUAL) list.addEventListener('scroll', layout);
})();`;
}

function claudePage({ layout = 'current', turns = [], virtual = false } = {}) {
  const css = `
    body { margin: 0; font: 16px/1.5 system-ui, sans-serif; }
    .list { height: 100vh; overflow-y: auto; width: 700px; }
    [data-testid="transcript-sizer"] { position: relative; }
    [data-testid="transcript-row"], [data-test-render-count] { margin: 12px 0; }
    [data-testid="user-message"] { white-space: pre-wrap; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
    .chip { display: inline-flex; border-radius: 8px; padding: 0 6px; background: #eee; }
    .katex-html { display: inline-block; }
  `;
  const data = JSON.stringify(turns);
  // The script mounts the rows itself, so the server-side markup is only the empty frame.
  const body = layout === 'current'
    ? `<div class="list" data-layout="current"><div data-testid="transcript-list"><div data-testid="transcript-sizer">`
      + `<div data-testid="transcript-spacer"></div></div></div></div>`
    : `<div class="list" data-layout="older"><div class="sizer"><div class="spacer"></div></div></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head>
<body>${body}
<script>${mockScript(layout, virtual)}</script>
<script>window.__addInitial(${data.replace(/<\//g, '<\\/')});</script>
</body></html>`;
}

module.exports = { claudePage, rowHtml };
