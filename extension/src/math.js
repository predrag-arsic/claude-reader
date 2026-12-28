// Reads a formula out in words. Input is the TeX source that sits, hidden,
// behind every formula on the page: "\frac{a}{b}" becomes "a over b".
(function (CR) {
  'use strict';

  const WORDS = {
    '=': 'equals', '+': 'plus', '-': 'minus', '−': 'minus', '*': 'times', '/': 'over', '<': 'is less than', '>': 'is greater than',
    "'": 'prime', '!': 'factorial', '≤': 'is less than or equal to', '≥': 'is greater than or equal to', '≠': 'is not equal to',
    '±': 'plus or minus', '×': 'times', '·': 'times', '∞': 'infinity', '%': 'percent',
    '\\%': 'percent', '\\$': 'dollars', '\\#': 'number', '\\&': 'and',
    '\\cdot': 'times', '\\times': 'times', '\\ast': 'times', '\\div': 'divided by', '\\pm': 'plus or minus', '\\mp': 'minus or plus',
    '\\leq': 'is less than or equal to', '\\le': 'is less than or equal to', '\\leqslant': 'is less than or equal to',
    '\\geq': 'is greater than or equal to', '\\ge': 'is greater than or equal to', '\\geqslant': 'is greater than or equal to',
    '\\lt': 'is less than', '\\gt': 'is greater than', '\\ll': 'is much less than', '\\gg': 'is much greater than',
    '\\neq': 'is not equal to', '\\ne': 'is not equal to', '\\approx': 'is approximately', '\\simeq': 'is approximately',
    '\\equiv': 'is equivalent to', '\\sim': 'is distributed as', '\\propto': 'is proportional to',
    '\\to': 'to', '\\rightarrow': 'to', '\\longrightarrow': 'to', '\\mapsto': 'maps to', '\\leftarrow': 'from',
    '\\Rightarrow': 'implies', '\\implies': 'implies', '\\iff': 'if and only if', '\\Leftrightarrow': 'if and only if',
    '\\in': 'is in', '\\notin': 'is not in', '\\subset': 'is a subset of', '\\subseteq': 'is a subset of', '\\supset': 'contains',
    '\\cup': 'union', '\\cap': 'intersected with', '\\setminus': 'without', '\\emptyset': 'the empty set', '\\varnothing': 'the empty set',
    '\\forall': 'for all', '\\exists': 'there exists', '\\neg': 'not', '\\land': 'and', '\\wedge': 'and', '\\lor': 'or', '\\vee': 'or',
    '\\infty': 'infinity', '\\partial': 'partial', '\\nabla': 'nabla', '\\hbar': 'h bar', '\\ell': 'l', '\\degree': 'degrees',
    '\\ldots': 'and so on', '\\dots': 'and so on', '\\cdots': 'and so on', '\\vdots': 'and so on', '\\mid': 'given', '\\prime': 'prime',
    '\\sin': 'sine', '\\cos': 'cosine', '\\tan': 'tangent', '\\ln': 'natural log', '\\log': 'log', '\\exp': 'exp', '\\det': 'determinant',
    '\\angle': 'angle', '\\perp': 'is perpendicular to', '\\parallel': 'is parallel to', '\\circ': 'composed with', '\\therefore': 'therefore',
  };
  const RELATION_OR_OPERATOR = /^(?:[=+\-−*/<>(,]|\\(?:cdot|times|leq?|geq?|neq?|approx|pm|to|implies|left|in))$/;
  const SILENT = new Set(['\\,', '\\;', '\\:', '\\!', '\\ ', '\\quad', '\\qquad', '\\left', '\\right', '\\big', '\\Big', '\\bigg', '\\Bigg',
    '\\bigl', '\\bigr', '\\displaystyle', '\\textstyle', '\\limits', '\\nolimits', '\\{', '\\}', '[', ']', '\\', '~', '\\nonumber', '\\hline']);
  const BIG = {
    '\\sum': 'the sum', '\\prod': 'the product', '\\int': 'the integral', '\\iint': 'the double integral', '\\oint': 'the contour integral',
    '\\bigcup': 'the union', '\\bigcap': 'the intersection', '\\lim': 'the limit', '\\max': 'the maximum', '\\min': 'the minimum',
    '\\sup': 'the supremum', '\\inf': 'the infimum', '\\argmax': 'the arg max', '\\argmin': 'the arg min',
  };
  const PLAIN_TEXT = new Set(['\\text', '\\textbf', '\\textit', '\\textrm', '\\mathrm', '\\operatorname', '\\mbox', '\\mathtt', '\\texttt']);
  const ACCENTS = {
    '\\vec': (x) => `vector ${x}`, '\\hat': (x) => `${x} hat`, '\\widehat': (x) => `${x} hat`, '\\bar': (x) => `${x} bar`,
    '\\overline': (x) => `${x} bar`, '\\tilde': (x) => `${x} tilde`, '\\dot': (x) => `${x} dot`, '\\ddot': (x) => `${x} double dot`,
  };
  const FUNCTION_LETTER = /^[fghFGHPEOT]$/;

  const join = (words) => words.filter(Boolean).join(' ').replace(/ +([,;:.])/g, '$1').trim();
  const countWords = (s) => s.split(/\s+/).filter(Boolean).length;

  class Reader {
    constructor(tex) {
      this.tokens = tex.match(/\\(?:[a-zA-Z]+\*?|[\s\S])|\d+(?:[.,]\d+)*|\s+|[\s\S]/g) ?? [];
      this.at = 0;
      this.last = null; // previous meaningful token
      this.bars = 0;
    }

    peek() {
      while (/^\s+$/.test(this.tokens[this.at] ?? '')) this.at++;
      return this.tokens[this.at];
    }

    next() {
      const token = this.peek();
      this.at++;
      return token;
    }

    /** Reads until one of the stop tokens (which is consumed) or the end. */
    until(...stops) {
      const words = [];
      for (let token = this.peek(); token !== undefined; token = this.peek()) {
        if (stops.includes(token)) { this.next(); break; }
        words.push(this.item());
      }
      return join(words);
    }

    /** An argument: {…} or a single token. */
    argument() {
      if (this.peek() === '{') { this.next(); return this.until('}'); }
      return this.peek() === undefined ? '' : this.atom();
    }

    rawArgument() {
      if (this.peek() !== '{') return this.next() ?? '';
      this.next();
      let depth = 1;
      let text = '';
      while (this.at < this.tokens.length) {
        const token = this.tokens[this.at++];
        if (token === '{') depth++;
        if (token === '}' && --depth === 0) break;
        text += token;
      }
      return text.replace(/\\(?=[%$&#_{}])/g, '').trim();
    }

    /** One thing with its subscript and superscript. */
    item() {
      const token = this.peek();
      if (BIG[token]) return this.bigOperator();
      const base = this.atom();
      let below = '';
      let above = '';
      for (let mark = this.peek(); mark === '_' || mark === '^' || mark === "'"; mark = this.peek()) {
        this.next();
        if (mark === "'") above = join([above, 'prime']);
        else if (mark === '_') below = this.argument();
        else above = join([above, this.power()]);
      }
      let words = join([base, below && (/^\d+$/.test(below) ? below : `sub ${below}`), above]);
      if (FUNCTION_LETTER.test(token) && this.peek() === '(') {
        this.next();
        this.last = '(';
        words = join([words, 'of', this.until(')')]);
        if (this.peek() === '^') { this.next(); words = join([words, this.power()]); }
      }
      return words;
    }

    power() {
      if (this.peek() === '\\circ') { this.next(); return 'degrees'; }
      if (this.peek() === '\\top') { this.next(); return 'transposed'; }
      if (this.peek() === '*') { this.next(); return 'star'; }
      const from = this.at;
      const words = this.argument();
      const source = this.tokens.slice(from, this.at).join('').replace(/[{}\s]/g, '');
      if (source === '\\circ') return 'degrees';
      if (source === '\\prime') return 'prime';
      if (source === 'T') return 'transposed';
      if (words === '2') return 'squared';
      if (words === '3') return 'cubed';
      return words && `to the power of ${words}`;
    }

    bigOperator() {
      const token = this.next();
      const name = BIG[token];
      let below = '';
      let above = '';
      for (let mark = this.peek(); mark === '_' || mark === '^' || mark === '\\limits'; mark = this.peek()) {
        this.next();
        if (mark === '_') below = this.argument();
        if (mark === '^') above = this.argument();
      }
      this.last = token;
      if (token === '\\lim') return join([name, below && `as ${below.replace(/ to /, ' approaches ')}`, 'of']);
      if (!below) return join([name, above && `up to ${above}`, 'of']);
      const range = above || below.includes(' equals ');
      return join([name, range ? 'from' : 'over', below.replace(/ is in /, ' in '), above && `to ${above}`, 'of']);
    }

    fraction() {
      const top = this.argument() || 'nothing';
      const bottom = this.argument() || 'nothing';
      return countWords(top) <= 2 && countWords(bottom) <= 2
        ? `${top} over ${bottom}`
        : `the fraction with top ${top}, and bottom ${bottom}, end of fraction`;
    }

    root() {
      let degree = '';
      if (this.peek() === '[') { this.next(); degree = this.until(']'); }
      const inside = this.argument() || 'nothing';
      const name = degree === '' || degree === '2' ? 'square' : degree === '3' ? 'cube' : `${degree}-th`;
      return `the ${name} root of ${inside}`;
    }

    bar(opening) {
      if (this.bars === 0 && (this.last === null || RELATION_OR_OPERATOR.test(this.last))) {
        this.bars++;
        this.last = '(';
        const inside = this.until('|', '\\|', '\\vert', '\\Vert');
        this.bars--;
        this.last = ')';
        return `${opening} of ${inside}`;
      }
      return this.last === '(' ? '' : 'given';
    }

    environment() {
      const name = this.rawArgument().replace('*', '');
      if (name === 'array') this.rawArgument();
      const rows = [[[]]];
      for (let token = this.peek(); token !== undefined; token = this.peek()) {
        if (token === '\\end') { this.next(); this.rawArgument(); break; }
        if (token === '&') { this.next(); rows.at(-1).push([]); }
        else if (token === '\\\\') { this.next(); rows.push([[]]); }
        else rows.at(-1).at(-1).push(this.item());
      }
      const isTable = /matrix|cases|array/.test(name);
      const spoken = rows.map((cells) => join([cells.map(join).filter(Boolean).join(isTable ? ', ' : ' ')])).filter(Boolean);
      const body = spoken.join('; ');
      if (/matrix/.test(name)) return `a matrix with ${spoken.length} ${spoken.length === 1 ? 'row' : 'rows'}: ${body}`;
      return body;
    }

    atom() {
      const token = this.next();
      const before = this.last;
      this.last = token;
      if (token === undefined || token === '}' || token === '&' || token === '^' || token === '_' || token === ')') return '';
      if (token === '\\\\') return ';';
      if (token === '{') return this.until('}');
      if (token === '(') {
        const inside = this.until(')');
        this.last = ')';
        return /\b(?:plus|minus|equals)\b/.test(inside) ? `open bracket ${inside} close bracket` : inside;
      }
      if (token === '|' || token === '\\vert') { this.last = before; return this.bar('the absolute value'); }
      if (token === '\\|' || token === '\\Vert') { this.last = before; return this.bar('the norm'); }
      if (/^\\[dt]?frac$/.test(token)) return this.fraction();
      if (token === '\\sqrt') return this.root();
      if (token === '\\binom') return `${this.argument()} choose ${this.argument()}`;
      if (token === '\\begin') return this.environment();
      if (token === '\\end') { this.rawArgument(); return ''; }
      if (PLAIN_TEXT.has(token)) return this.rawArgument();
      if (ACCENTS[token]) return ACCENTS[token](this.argument());
      if (SILENT.has(token)) return '';
      if (Object.hasOwn(WORDS, token)) return WORDS[token];
      if (/^\\(?:math|bold|box|under|over|color|tag)/.test(token)) return this.argument();
      if (token.startsWith('\\')) return token.slice(1).replace(/^var(?=[a-z])/, '').toLowerCase();
      return token;
    }
  }

  CR.speakMath = (tex) => {
    try {
      return new Reader(String(tex)).until().replace(/\s+/g, ' ');
    } catch {
      return 'a formula';
    }
  };
})((globalThis.ChatReader ??= {}));
