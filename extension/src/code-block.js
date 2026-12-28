// Says what a block of code is, instead of spelling it out: its language, its
// length, the comment that introduces it and the functions it defines.
(function (CR) {
  'use strict';

  const LANGUAGES = {
    js: 'JavaScript', javascript: 'JavaScript', mjs: 'JavaScript', jsx: 'React', tsx: 'React', ts: 'TypeScript', typescript: 'TypeScript',
    py: 'Python', python: 'Python', json: 'JSON', jsonc: 'JSON', json5: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', xml: 'XML',
    html: 'HTML', css: 'CSS', scss: 'SCSS', sql: 'SQL', java: 'Java', kotlin: 'Kotlin', kt: 'Kotlin', swift: 'Swift', go: 'Go', golang: 'Go',
    rust: 'Rust', rs: 'Rust', c: 'C', cpp: 'C plus plus', 'c++': 'C plus plus', cs: 'C sharp', csharp: 'C sharp', 'c#': 'C sharp',
    php: 'PHP', ruby: 'Ruby', rb: 'Ruby', r: 'R', scala: 'Scala', dart: 'Dart', lua: 'Lua', perl: 'Perl', dockerfile: 'Docker', docker: 'Docker',
    markdown: 'Markdown', md: 'Markdown', diff: 'Diff', ini: 'Configuration', env: 'Configuration', properties: 'Configuration',
    graphql: 'GraphQL', vue: 'Vue', svelte: 'Svelte', latex: 'LaTeX', tex: 'LaTeX', text: '', txt: '', plaintext: '', plain: '', code: '',
  };
  const TERMINAL = new Set(['bash', 'sh', 'zsh', 'fish', 'shell', 'console', 'shellsession', 'terminal', 'powershell', 'ps1', 'cmd', 'bat']);
  const WITHOUT_NAMES = new Set(['json', 'yaml', 'yml', 'toml', 'xml', 'html', 'css', 'scss', 'markdown', 'md', 'diff', 'ini', 'text', 'txt', 'plaintext']);

  const VISIBILITY = '(?:(?:export|default|public|private|protected|internal|static|final|abstract|sealed|open|data|async|pub(?:\\([^)]*\\))?)\\s+)*';
  const DEFINITION = new RegExp([
    `^${VISIBILITY}(?:def|func|fun|fn|function\\*?|class|interface|struct|enum|trait|record|type|module|object)\\s+(?:\\([^)]*\\)\\s*)?([A-Za-z_]\\w*)`,
    `^${VISIBILITY}(?:const|let|var)\\s+([A-Za-z_]\\w*)\\s*(?::[^=\\n]+)?=\\s*(?:async\\s*)?(?:\\([^)]*\\)|\\w+)\\s*(?::[^=\\n]+)?=>`,
    `^create\\s+(?:or\\s+replace\\s+)?(?:table|view|function|procedure|index)\\s+(?:if\\s+not\\s+exists\\s+)?["\`]?([A-Za-z_][\\w.]*)`,
  ].join('|'), 'gim');

  const COMMENT = /^\s*(?:#(?!!)|\/\/+|--|;|\/\*+|<!--|"""|''')\s*(.+?)\s*(?:\*\/|-->|"""|''')?\s*$/;

  const say = (text, lang) => CR.speakInlineCode(CR.rich(text), lang).text;
  const closed = (text) => (/[.!?:;]$/.test(text) ? text : `${text}.`);

  const shorten = (names, phrases) =>
    names.length > 5 ? [...names.slice(0, 4), phrases.more(names.length - 4)] : names;

  const definitions = (text) => {
    const names = [...text.matchAll(DEFINITION)].map((m) => m[1] ?? m[2] ?? m[3]);
    return [...new Set(names)];
  };

  const jsonKeys = (text) => {
    try {
      const value = JSON.parse(text);
      return value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];
    } catch {
      return [];
    }
  };

  const introduction = (lines) => {
    const text = COMMENT.exec(lines[0] ?? '')?.[1] ?? '';
    const words = text.split(/\s+/).length;
    return words >= 3 && text.length <= 140 && /\p{L}{2}/u.test(text) ? text : '';
  };

  CR.speakCodeBlock = ({ text, language = '' }, mode, lang) => {
    if (mode === 'skip') return '';
    const phrases = CR.phrases(lang);
    const key = language.trim().toLowerCase();
    const lines = text.replace(/^(?:[ \t]*\n)+|\s+$/g, '').split('\n');

    if (mode !== 'full' && TERMINAL.has(key)) {
      const commands = lines.map((l) => l.replace(/^\s*(?:\$|>|PS[^>]*>)\s+/, '').trim()).filter((l) => l && !l.startsWith('#'));
      if (commands.length && commands.length <= 3 && commands.every((c) => c.length <= 160)) {
        const spoken = commands.map((c) => say(c, lang));
        return spoken.length === 1 ? phrases.command(spoken[0]) : phrases.commands(spoken);
      }
      return phrases.terminal({ lines: lines.length });
    }

    const name = TERMINAL.has(key) ? 'Terminal' : LANGUAGES[key] ?? language.trim();
    const parts = [phrases.codeBlock({ language: name, lines: lines.length })];

    if (mode === 'full') {
      return [...parts, ...lines.map((l) => say(l, lang)).filter(Boolean).map(closed)].join(' ');
    }

    const intro = introduction(lines);
    if (intro) parts.push(closed(phrases.comment(intro)));

    if (key.startsWith('json')) {
      const keys = shorten(jsonKeys(text).map((k) => say(k, lang)), phrases);
      if (keys.length) parts.push(phrases.hasKeys(keys));
    } else if (!WITHOUT_NAMES.has(key)) {
      const names = shorten(definitions(text).map((n) => say(n, lang)), phrases);
      if (names.length) parts.push(phrases.defines(names));
    }
    return parts.join(' ');
  };
})((globalThis.ChatReader ??= {}));
