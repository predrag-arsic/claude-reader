const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');

const CR = load('phrases', 'speech-text', 'code-block');
const say = (text, language, mode = 'describe', lang = 'en') => CR.speakCodeBlock({ text, language }, mode, lang);

const PYTHON = `# Load and clean the data
import pandas as pd

def load_data(path):
    return pd.read_csv(path)

class Reader:
    def run(self):
        pass
`;

test('describes a program: language, length, comment and what it defines', () => {
  assert.equal(say(PYTHON, 'python'),
    'Python code, 9 lines. It says: Load and clean the data. It defines load data and Reader.');
});

test('names functions and classes in JavaScript and TypeScript', () => {
  assert.equal(say('export const getUser = async (id) => {\n  return 1;\n};\nfunction save() {}\n', 'ts'),
    'TypeScript code, 4 lines. It defines get User and save.');
});

test('limits a long list of names', () => {
  const text = Array.from({ length: 9 }, (_, i) => `def step_${'abcdefghi'[i]}():\n    pass`).join('\n');
  assert.equal(say(text, 'py'), 'Python code, 18 lines. It defines step a, step b, step c, step d and 5 more.');
});

test('reads short terminal commands out', () => {
  assert.equal(say('$ npm install express', 'bash'), 'Command: npm install express');
  assert.equal(say('cd app\nnpm start', 'sh'), 'Commands: cd app; npm start');
  assert.equal(say('a\nb\nc\nd\ne', 'shell'), 'Terminal commands, 5 lines.');
});

test('names the main parts of JSON', () => {
  assert.equal(say('{\n  "name": "x",\n  "version": "1"\n}', 'json'), 'JSON code, 4 lines. It contains name and version.');
  assert.equal(say('{ broken', 'json'), 'JSON code, 1 line.');
});

test('works when the language is unknown', () => {
  assert.equal(say('hello\nworld', ''), 'Code, 2 lines.');
  assert.equal(say('x', 'brainfork'), 'brainfork code, 1 line.');
});

test('counts lines the way a person would', () => {
  assert.equal(say('\n\na = 1\n\n', 'python'), 'Python code, 1 line.');
});

test('describes code in the language of the message', () => {
  assert.equal(say('def lade():\n    pass', 'python', 'describe', 'de'), 'Python-Code, 2 Zeilen. Darin definiert: lade.');
  assert.equal(say('a = 1\nb = 2', 'python', 'describe', 'sr'), 'Kod, Python, 2 linije.');
});

test('reads every line when asked to', () => {
  assert.equal(say('total = a + b\nprint(total)', 'python', 'full'),
    'Python code, 2 lines. total equals a plus b. print total.');
});

test('says nothing when code is switched off', () => {
  assert.equal(say(PYTHON, 'python', 'skip'), '');
});
