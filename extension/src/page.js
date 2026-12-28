// Reads Claude's chat page: finds the messages, turns each one into segments that
// can be spoken, and renders a segment into words with a map back to the page, so
// the sentence being read can be highlighted where it was written.
(function (CR) {
  'use strict';

  const USER = '[data-testid="user-message"]';
  const ASSISTANT = '[data-testid="assistant-message"]';
  const CLAUDE = '.font-claude-response';
  const MARKDOWN = '.standard-markdown, .progressive-markdown';
  const TURN_STATUS = '[data-cds="TurnStatus"]';
  const ROW = '[data-testid="transcript-row"], [data-test-render-count]';
  const FILES = '[data-cds="MessageAttachmentsFile"], [data-testid="file-thumbnail"]';
  const NEVER_READ = '.sr-only, [hidden], [data-cds="TurnStatus"], [data-testid="message-actions"], [role="toolbar"]';
  const NEVER_TAGS = new Set(['script', 'style', 'svg', 'button', 'textarea', 'select', 'noscript', 'template']);
  const BLOCK_TAGS = new Set([
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main',
    'figure', 'figcaption', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'hr', 'img', 'iframe', 'dl', 'dt', 'dd',
    'details', 'summary', 'form', 'fieldset', 'address',
  ]);
  // A code block's language label is a short word such as "python" or "c++", never a sentence.
  const LABEL = /^[A-Za-z][\w+#.-]{0,19}$/;
  const ENDS_A_SENTENCE = /[.!?:;…]$/;
  // speakText trims spaces at the edges of its input, which would glue the parts of a
  // line together ("Use" + "get user"). Wrapping each text part in this character keeps
  // its edge spaces; it is removed again straight after.
  const WRAP = '\u0001';
  const DONE_MARK = /^(?:[✅✔☑]\uFE0F?)+$/u;
  const NO_MARK = /^(?:[❌✖✗]\uFE0F?)+$/u;
  const EMPTY_CELL = /^[-–—]$/;
  // A user message with any of these is read block by block, as Claude's replies are.
  const USER_BLOCKS = 'pre, ul, ol, table, h1, h2, h3, h4, h5, h6';
  const OWN_WORDS_KINDS = new Set(['speaker', 'table', 'code', 'note']);

  let groups = 0;
  const nextGroup = () => ++groups;
  const isEl = (node) => node.nodeType === Node.ELEMENT_NODE;
  const hasWords = (part) => part.type === 'math' || part.type === 'code' || /\S/.test(part.text);
  const ownPart = (text) => ({ type: 'own', text, spans: [] });
  const spanLength = (part) => part.spans.reduce((total, s) => total + s.end - s.start, 0);

  const seg = (kind, el, role, extra = {}) => ({ kind, group: nextGroup(), el, role, parts: [], ...extra });

  const dropNested = (els) => els.filter((el) => !els.some((other) => other !== el && other.contains(el)));

  // Claude's page is never hidden from the reader on purpose, but the rules below are the
  // ones the spec lists: hidden, status, buttons, and link chips are never spoken.
  const skipped = (el) => {
    if (NEVER_TAGS.has(el.localName)) return true;
    if (el.getAttribute('aria-hidden') === 'true' && !el.closest('.katex')) return true;
    if (el.matches(NEVER_READ)) return true;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
    return el.localName === 'a' && /inline-(flex|block)/.test(style.display) && parseFloat(style.borderTopLeftRadius) >= 6;
  };

  // The words of an element as a reader would hear them, leaving out what is never read.
  const readable = (el) => {
    let text = '';
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) text += child.data;
        else if (isEl(child) && !skipped(child)) walk(child);
      }
    };
    walk(el);
    return text;
  };

  // What makes a message this message: its readable words, so status lines and buttons can change freely.
  const printOf = (el, role) => `${role}|${readable(el).replace(/\s+/g, ' ').trim()}`;

  const isBlock = (el) => BLOCK_TAGS.has(el.localName) || el.matches('.katex-display');

  const textNodes = (root) => {
    const found = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) found.push(node);
    return found;
  };
  const spansIn = (root) => textNodes(root)
    .filter((node) => node.data.length)
    .map((node) => ({ node, start: 0, end: node.data.length }));

  const codePart = (el) => {
    const spans = spansIn(el);
    return { type: 'code', text: spans.map((s) => s.node.data).join(''), spans };
  };

  const mathPart = (el) => {
    const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent.trim() ?? '';
    return { type: 'math', text: tex, spans: spansIn(el.querySelector('.katex-html') ?? el) };
  };

  const addText = (node, parts) => {
    if (!node.data) return;
    const last = parts.at(-1);
    const span = { node, start: 0, end: node.data.length };
    if (last?.type === 'text') {
      last.text += node.data;
      last.spans.push(span);
    } else {
      parts.push({ type: 'text', text: node.data, spans: [span] });
    }
  };

  // Collects the inline content of a node into parts. Text parts hold their own spans, so
  // the text of a part is exactly the text of its spans.
  const inline = (node, parts) => {
    if (node.nodeType === Node.TEXT_NODE) return addText(node, parts);
    if (!isEl(node) || skipped(node)) return undefined;
    if (node.localName === 'br') return parts.push(ownPart(' '));
    if (node.matches('.katex')) return parts.push(mathPart(node));
    if (node.localName === 'code') return parts.push(codePart(node));
    for (const child of node.childNodes) inline(child, parts);
    return undefined;
  };

  // A code block often sits in a wrapper with its language label and a copy button beside
  // it. The label is the only thing in that wrapper that should be read, as the language.
  const codeChrome = (container) => {
    const kids = [...container.children];
    const hasPre = (el) => el.localName === 'pre' || el.querySelector('pre') !== null;
    const holders = kids.filter(hasPre);
    if (holders.length !== 1) return null;
    const isLabel = (el) => ['div', 'span', 'button'].includes(el.localName)
      && !el.querySelector('p, ul, ol, table, blockquote, pre, h1, h2, h3, h4, h5, h6')
      && (readable(el).trim() === '' || LABEL.test(readable(el).trim()));
    const others = kids.filter((el) => el !== holders[0]);
    if (!others.every(isLabel)) return null;
    return { skip: new Set(others), label: others.map((el) => readable(el).trim()).join(' ').trim() };
  };

  // The words a user message shows, as one string with a span per text node. Blocks and line
  // breaks become newlines so each line is read on its own; hidden text and buttons are left out.
  const userText = (el) => {
    const spans = [];
    let text = '';
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          spans.push({ node: child, start: text.length, end: text.length + child.data.length });
          text += child.data;
        } else if (isEl(child) && !skipped(child)) {
          if (child.localName === 'br') {
            text += '\n';
          } else if (isBlock(child)) {
            text += '\n';
            walk(child);
            text += '\n';
          } else {
            walk(child);
          }
        }
      }
    };
    walk(el);
    return { text, spans };
  };

  const userSegments = (el, out) => {
    const { text, spans } = userText(el);
    const slice = (from, to) => spans
      .filter((s) => s.end > from && s.start < to)
      .map((s) => ({ node: s.node, start: Math.max(from, s.start) - s.start, end: Math.min(to, s.end) - s.start }));
    const part = (type, from, to) => ({ type, text: text.slice(from, to), spans: slice(from, to) });

    let fence = null;
    let offset = 0;
    const closeFence = () => {
      out.push(seg('code', el, 'user', { code: { text: fence.lines.join('\n'), language: fence.language } }));
      fence = null;
    };
    for (const line of text.split('\n')) {
      const from = offset;
      const to = offset + line.length;
      offset = to + 1;
      if (/^\s*```/.test(line)) {
        if (fence) closeFence();
        else fence = { language: line.replace(/^\s*```/, '').trim(), lines: [] };
        continue;
      }
      if (fence) {
        fence.lines.push(line);
        continue;
      }
      if (!line.trim()) continue;
      const parts = [];
      let last = 0;
      for (const match of line.matchAll(/`([^`]+)`/g)) {
        if (match.index > last) parts.push(part('text', from + last, from + match.index));
        parts.push(part('code', from + match.index + 1, from + match.index + match[0].length - 1));
        last = match.index + match[0].length;
      }
      if (last < line.length) parts.push(part('text', from + last, to));
      out.push(seg('text', el, 'user', { parts }));
    }
    if (fence) closeFence();
  };

  const attachmentNames = (el) => {
    const row = el.closest(ROW) ?? el;
    return [...row.querySelectorAll(FILES)]
      .map((file) => (file.getAttribute('title') || file.querySelector('h3')?.textContent || file.textContent || '').trim())
      .filter(Boolean);
  };

  const flow = (container, out, ctx) => {
    const chrome = codeChrome(container);
    let run = [];
    const flush = () => {
      const parts = [];
      for (const node of run) inline(node, parts);
      run = [];
      if (!parts.some(hasWords)) return;
      // Only the first text of a list item carries its number and checkbox.
      const lead = ctx.lead && !ctx.lead.used ? ctx.lead : null;
      if (lead) lead.used = true;
      out.push(seg(ctx.kind, container, ctx.role, { parts, number: lead?.number, check: lead?.check }));
    };
    for (const child of container.childNodes) {
      if (isEl(child) && chrome?.skip.has(child)) continue;
      if (!isEl(child)) {
        run.push(child);
      } else if (child.localName === 'br') {
        flush();
      } else if (isBlock(child)) {
        flush();
        block(child, out, { ...ctx, label: chrome?.label || ctx.label });
      } else {
        run.push(child);
      }
    }
    flush();
  };

  // A list item is read like any container: each block in it is its own segment.
  const item = (li, out, ctx, number) => {
    if (skipped(li)) return;
    const box = li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
    const check = box ? (box.checked ? 'done' : 'todo') : undefined;
    flow(li, out, { ...ctx, kind: 'item', lead: { number, check, used: false } });
  };

  const listItems = (el, out, ctx) => {
    const ordered = el.localName === 'ol';
    const parsed = parseInt(el.getAttribute('start') ?? '1', 10);
    const start = ordered && Number.isFinite(parsed) ? parsed : 1;
    let index = 0;
    for (const child of el.children) {
      if (child.localName !== 'li') continue;
      item(child, out, ctx, ordered ? start + index : undefined);
      index++;
    }
  };

  const table = (el, out, ctx) => {
    const rows = [...el.querySelectorAll('tr')];
    const head = el.querySelector('thead tr') ?? rows[0];
    if (!head) return;
    const columns = [...head.children].map((cell) => readable(cell).trim());
    const body = rows.filter((row) => row !== head);
    const group = nextGroup();
    out.push(seg('table', el, ctx.role, { group, table: { rows: body.length, columns }, columns }));
    for (const row of body) {
      const cells = [...row.children]
        .filter((cell) => cell.localName === 'td' || cell.localName === 'th')
        .map((cell) => {
          const parts = [];
          for (const node of cell.childNodes) inline(node, parts);
          return parts;
        });
      out.push(seg('row', row, ctx.role, { group, parts: cells.flat(), cells, columns }));
    }
  };

  const block = (el, out, ctx) => {
    if (skipped(el)) return;
    const tag = el.localName;
    if (el.matches('.katex-display')) {
      out.push(seg('math', el, ctx.role, { parts: [mathPart(el)] }));
    } else if (/^h[1-6]$/.test(tag)) {
      const parts = [];
      for (const node of el.childNodes) inline(node, parts);
      if (parts.some(hasWords)) out.push(seg('heading', el, ctx.role, { parts }));
    } else if (tag === 'ul' || tag === 'ol') {
      listItems(el, out, ctx);
    } else if (tag === 'li') {
      item(el, out, ctx, undefined);
    } else if (tag === 'blockquote') {
      const start = out.length;
      flow(el, out, { ...ctx, kind: 'quote' });
      if (out[start]) out[start].opens = true;
    } else if (tag === 'pre') {
      const language = /language-([\w#+.-]+)/.exec(el.querySelector('code[class*="language-"]')?.className ?? '')?.[1];
      out.push(seg('code', el, ctx.role, { code: { text: el.textContent.replace(/\n$/, ''), language: language ?? ctx.label ?? '' } }));
    } else if (tag === 'table') {
      table(el, out, ctx);
    } else if (tag === 'img') {
      const alt = el.getAttribute('alt')?.trim();
      if (alt) out.push(seg('note', el, ctx.role, { noteKind: 'image', label: alt }));
    } else if (tag === 'iframe') {
      out.push(seg('note', el, ctx.role, { noteKind: 'visual', label: el.getAttribute('title')?.trim() ?? '' }));
    } else if (tag !== 'hr') {
      flow(el, out, ctx);
    }
  };

  // Claude's reply is in the outermost markdown block; if there is none, the reply itself.
  const replyRoots = (el) => {
    const candidates = [el, ...el.querySelectorAll(MARKDOWN)]
      .filter((node) => node.matches(MARKDOWN) && !node.closest(TURN_STATUS));
    const roots = dropNested(candidates);
    return roots.length ? roots : [el];
  };

  const findTurns = () => {
    const attempts = [
      { selector: `${USER}, ${ASSISTANT}`, needsReply: true },
      { selector: `${USER}, ${CLAUDE}` },
      { selector: `${USER}, ${MARKDOWN}` },
    ];
    let fallback = null;
    const turnsOf = (els) => els.map((el) => ({ el, role: el.matches(USER) ? 'user' : 'assistant' }));
    for (const { selector, needsReply } of attempts) {
      const els = dropNested([...document.querySelectorAll(selector)]);
      if (!els.length) continue;
      if (needsReply && !els.some((el) => el.matches(ASSISTANT))) {
        fallback ??= els;
        continue;
      }
      return turnsOf(els);
    }
    return fallback ? turnsOf(fallback) : [];
  };

  const readTurn = (el, role) => {
    const segments = [seg('speaker', el, role)];
    if (role === 'user') {
      const names = attachmentNames(el);
      if (names.length) segments.push(seg('note', el, 'user', { noteKind: 'files', names }));
      if (el.querySelector(USER_BLOCKS)) flow(el, segments, { role: 'user', kind: 'text' });
      else userSegments(el, segments);
    } else {
      for (const root of replyRoots(el)) flow(root, segments, { role: 'assistant', kind: 'text' });
    }
    return segments;
  };

  const isStreaming = (el) => {
    const host = el.closest('[data-is-streaming]') ?? el.querySelector('[data-is-streaming]');
    return host !== null && host.getAttribute('data-is-streaming') !== 'false';
  };

  // A wrapper that only scrolls sideways also computes overflow-y as auto, so the element must
  // really overflow vertically; the first scrollable ancestor is the fallback.
  const scrolls = (node) => {
    const overflow = getComputedStyle(node).overflowY;
    return overflow === 'auto' || overflow === 'scroll';
  };
  const scroller = () => {
    const first = findTurns()[0]?.el;
    const ancestors = [];
    for (let node = first?.parentElement; node; node = node.parentElement) {
      if (scrolls(node)) ancestors.push(node);
    }
    return ancestors.find((node) => node.scrollHeight > node.clientHeight + 1) ?? ancestors[0] ?? document.scrollingElement;
  };

  // Structure only: tag names, test ids, classes and text lengths. Chat text is never included.
  const outline = (el, depth, lines) => {
    if (lines.length > 200 || depth > 8) return;
    const attrs = ['data-testid', 'data-cds', 'data-is-streaming', 'data-test-render-count']
      .filter((name) => el.hasAttribute(name))
      .map((name) => ` ${name}="${el.getAttribute(name)}"`).join('');
    const classes = el.getAttribute('class');
    lines.push(`${'  '.repeat(depth)}<${el.localName}${attrs}${classes ? ` class="${classes.slice(0, 80)}"` : ''}> text ${el.textContent.length} chars`);
    for (const child of el.children) outline(child, depth + 1, lines);
  };

  const report = () => {
    const turns = findTurns();
    const lines = [`turns found: ${turns.length}`];
    turns.slice(0, 2).forEach((turn, i) => {
      lines.push(`turn ${i + 1}: ${turn.role}`);
      outline(turn.el, 1, lines);
    });
    return lines.join('\n');
  };

  CR.page = {
    findTurns,
    readTurn,
    printOf,
    isStreaming,
    scroller,
    conversationId: () => location.pathname,
    report,
  };

  // ---- Rendering: segment -> words, with a map from each spoken character to the page ----

  const keep = (rich, test) => {
    const out = { text: '', map: [] };
    for (let i = 0; i < rich.text.length; i++) {
      if (test(rich.text[i])) {
        out.text += rich.text[i];
        out.map.push(rich.map[i]);
      }
    }
    return out;
  };

  const speakSpaced = (rich, lang) => {
    const wrapped = CR.joinRich([CR.inserted(WRAP), rich, CR.inserted(WRAP)]);
    return keep(CR.speakText(wrapped, lang), (c) => c !== WRAP);
  };

  const trim = ({ text, map }) => {
    const start = text.search(/\S/);
    if (start < 0) return { text: '', map: [] };
    const end = text.search(/\s*$/);
    return { text: text.slice(start, end), map: map.slice(start, end) };
  };

  const finish = (rich) => {
    let done = trim(CR.replaceRich(rich, /\s{2,}/g, ' '));
    if (done.text && !ENDS_A_SENTENCE.test(done.text)) done = CR.joinRich([done, CR.inserted('.')]);
    return done;
  };

  // Where each part's spans start, counted across the whole segment in order.
  const basesOf = (segment) => {
    const bases = new Map();
    let total = 0;
    for (const part of segment.parts) {
      bases.set(part, total);
      total += spanLength(part);
    }
    return bases;
  };

  const renderParts = (parts, bases, lang, role) => CR.joinRich(parts.map((part) => {
    if (part.type === 'own') return CR.inserted(part.text);
    const at = bases.get(part) ?? 0;
    if (part.type === 'math') {
      const text = CR.speakMath(part.text);
      const len = spanLength(part);
      return {
        text,
        map: Array.from({ length: text.length }, (_, k) => (len ? at + Math.min(len - 1, Math.floor((k * len) / text.length)) : -1)),
      };
    }
    if (part.type === 'code') return CR.speakInlineCode(CR.rich(part.text, at), lang);
    let rich = CR.rich(part.text, at);
    if (role === 'user') rich = CR.stripMarkdown(rich);
    return speakSpaced(rich, lang);
  }));

  const withLeads = (segment, p) => {
    const lead = [];
    if (segment.number !== undefined) lead.push(ownPart(`${segment.number}. `));
    if (segment.check) lead.push(ownPart(`${segment.check === 'done' ? p.done : p.todo} `));
    if (segment.opens) lead.push(ownPart(`${p.quote} `));
    return [...lead, ...segment.parts];
  };

  // A row reads "{first}. {column}: {value}; ..." and "{first}: {second}." for two columns.
  const rowParts = (segment, p) => {
    const cells = segment.cells.map((cell) => {
      const raw = cell.map((part) => part.text).join('').trim();
      if (!raw || EMPTY_CELL.test(raw)) return [ownPart(p.none)];
      if (DONE_MARK.test(raw)) return [ownPart(p.yes)];
      if (NO_MARK.test(raw)) return [ownPart(p.no)];
      return cell;
    });
    const n = cells.length;
    const seq = [];
    if (n === 2) {
      seq.push(...cells[0], ownPart(': '), ...cells[1]);
    } else {
      cells.forEach((cell, i) => {
        if (i === 0) {
          seq.push(...cell);
          if (n > 1) seq.push(ownPart('. '));
          return;
        }
        if (segment.columns[i]) seq.push(ownPart(`${segment.columns[i]}: `));
        seq.push(...cell);
        if (i < n - 1) seq.push(ownPart('; '));
      });
    }
    return seq;
  };

  const noteWords = (segment, p) => {
    if (segment.noteKind === 'files') return p.attached(segment.names);
    if (segment.noteKind === 'image') return p.image(segment.label);
    return p.visual(segment.label);
  };

  CR.renderSegment = (segment, lang, settings) => {
    const silent = { text: '', map: [], lang: CR.phraseLang(lang) };
    if (segment.role === 'user' && !settings.readMine) return silent;
    const p = CR.phrases(lang);
    let rich;
    switch (segment.kind) {
      case 'speaker':
        if (!settings.sayWho) return silent;
        rich = CR.inserted(p.speaker[segment.role]);
        break;
      case 'code':
        rich = CR.inserted(CR.speakCodeBlock(segment.code, settings.code, lang));
        break;
      case 'table':
        rich = CR.inserted(p.table(segment.table));
        break;
      case 'note':
        rich = CR.inserted(noteWords(segment, p));
        break;
      case 'row':
        if (settings.tables === 'mention') return silent;
        rich = renderParts(rowParts(segment, p), basesOf(segment), lang, segment.role);
        break;
      default:
        rich = renderParts(withLeads(segment, p), basesOf(segment), lang, segment.role);
    }
    const done = finish(rich);
    return { text: done.text, map: done.map, lang: OWN_WORDS_KINDS.has(segment.kind) ? CR.phraseLang(lang) : lang };
  };

  // Finds the page range for spoken characters from..to of a rendered segment.
  const pointAt = (segment, at) => {
    let total = 0;
    for (const part of segment.parts) {
      for (const span of part.spans) {
        const len = span.end - span.start;
        if (at < total + len) return { node: span.node, offset: span.start + at - total };
        total += len;
      }
    }
    return null;
  };

  CR.locate = (segment, map, from, to) => {
    let first = -1;
    let last = -1;
    for (let i = Math.max(0, from); i < Math.min(to, map.length); i++) {
      if (map[i] < 0) continue;
      if (first < 0) first = map[i];
      last = map[i];
    }
    if (first < 0) return null;
    const start = pointAt(segment, first);
    const end = pointAt(segment, last);
    if (!start || !end || !start.node.isConnected || !end.node.isConnected) return null;
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset + 1);
    return range;
  };
})((globalThis.ChatReader ??= {}));
