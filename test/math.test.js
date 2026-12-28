const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');

const CR = load('phrases', 'speech-text', 'math');
const say = (tex) => CR.speakMath(tex);

test('reads powers', () => {
  assert.equal(say('x^2 + y^2 = z^2'), 'x squared plus y squared equals z squared');
  assert.equal(say('a^3'), 'a cubed');
  assert.equal(say('10^{-3}'), '10 to the power of minus 3');
  assert.equal(say('e^{x+1}'), 'e to the power of x plus 1');
  assert.equal(say('90^\\circ'), '90 degrees');
});

test('reads subscripts', () => {
  assert.equal(say('x_1 + x_i'), 'x 1 plus x sub i');
  assert.equal(say('x_1^2'), 'x 1 squared');
});

test('reads short fractions simply and long ones with a clear end', () => {
  assert.equal(say('\\frac{a}{b}'), 'a over b');
  assert.equal(say('\\frac{1}{2}'), '1 over 2');
  assert.equal(say('\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}'),
    'the fraction with top minus b plus or minus the square root of b squared minus 4 a c, and bottom 2 a, end of fraction');
});

test('reads roots', () => {
  assert.equal(say('\\sqrt{2}'), 'the square root of 2');
  assert.equal(say('\\sqrt[3]{x}'), 'the cube root of x');
  assert.equal(say('\\sqrt[n]{x}'), 'the n-th root of x');
});

test('reads sums, integrals and limits with their bounds', () => {
  assert.equal(say('\\sum_{i=1}^{n} x_i'), 'the sum from i equals 1 to n of x sub i');
  assert.equal(say('\\int_0^1 f(x)\\,dx'), 'the integral from 0 to 1 of f of x d x');
  assert.equal(say('\\lim_{x \\to 0} g(x)'), 'the limit as x approaches 0 of g of x');
  assert.equal(say('\\sum x'), 'the sum of x');
});

test('reads Greek letters and comparisons', () => {
  assert.equal(say('\\alpha \\leq \\beta'), 'alpha is less than or equal to beta');
  assert.equal(say('x \\in \\mathbb{R}'), 'x is in R');
  assert.equal(say('\\Delta t \\approx 5'), 'delta t is approximately 5');
});

test('reads functions, probabilities and absolute values', () => {
  assert.equal(say('P(A|B)'), 'P of A given B');
  assert.equal(say('O(n \\log n)'), 'O of n log n');
  assert.equal(say('|x|'), 'the absolute value of x');
});

test('reads accents and vectors', () => {
  assert.equal(say('\\vec{v} + \\hat{y} + \\bar{x}'), 'vector v plus y hat plus x bar');
});

test('keeps words written inside a formula', () => {
  assert.equal(say('\\text{speed} = 5\\,\\text{m/s}'), 'speed equals 5 m/s');
  assert.equal(say('E = mc^2'), 'E equals m c squared');
});

test('reads a matrix row by row', () => {
  assert.equal(say('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}'), 'a matrix with 2 rows: a, b; c, d');
});

test('reads aligned steps one after another', () => {
  assert.equal(say('\\begin{aligned} x &= 1 \\\\ y &= 2 \\end{aligned}'), 'x equals 1; y equals 2');
});

test('never fails on broken or unknown input', () => {
  assert.equal(say('\\frac{a}{'), 'a over nothing');
  assert.equal(say('\\weirdthing x'), 'weirdthing x');
  assert.equal(say(''), '');
  for (const junk of ['}}}', '^^^', '\\', '{{{', '\\begin{cases} x', '_']) assert.equal(typeof say(junk), 'string');
});
