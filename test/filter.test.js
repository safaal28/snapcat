const test = require('node:test');
const assert = require('node:assert/strict');
const { catify, CAT_SOUNDS } = require('../filter.js');

const first = () => 0; // always picks CAT_SOUNDS[0] ("meow")

test('replaces plain forbidden words', () => {
  for (const word of ['ai', 'AI', 'A.I.', 'agent', 'agents', 'agentic', 'chatbot', 'chat bot',
    'LLM', 'LLMs', 'ChatGPT', 'GPT-4o', 'OpenAI', 'bot', 'artificial intelligence',
    'machine learning', 'neural network', 'large language model']) {
    const { text, replaced } = catify(`hello ${word} there`, first);
    assert.equal(replaced, 1, `expected one replacement for "${word}", got "${text}"`);
    assert.match(text, /^hello [Mm]eow there$/);
  }
});

test('leaves ordinary words containing the letters alone', () => {
  const input = 'I said the rain will maintain the robotics agency reagent abbot';
  assert.deepEqual(catify(input, first), { text: input, replaced: 0 });
});

test('keeps a capital letter when the original had one', () => {
  assert.equal(catify('AI is here', first).text, 'Meow is here');
  assert.equal(catify('my agent', first).text, 'my meow');
});

test('counts several replacements and handles punctuation', () => {
  const { text, replaced } = catify('AI, agents & LLMs!', first);
  assert.equal(replaced, 3);
  assert.equal(text, 'Meow, meow & Meow!');
});

test('catches words right next to each other and at the start and end', () => {
  assert.deepEqual(catify('AI AI,ai', first), { text: 'Meow Meow,meow', replaced: 3 });
});

test('only ever inserts known cat sounds', () => {
  for (let i = 0; i < 50; i++) {
    const { text } = catify('ai');
    assert.ok(CAT_SOUNDS.includes(text), text);
  }
});

test('survives rand() returning exactly 1 and non-string input', () => {
  assert.ok(CAT_SOUNDS.includes(catify('ai', () => 1).text));
  assert.deepEqual(catify(undefined), { text: '', replaced: 0 });
});
