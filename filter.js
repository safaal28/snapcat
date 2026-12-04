/*
 * SnapCat AI-free filter.
 * Works in the browser (window.SnapCatFilter) and in Node (module.exports) so it can be tested.
 */
(function (root) {
  'use strict';

  const CAT_SOUNDS = ['meow', 'mrrp', 'purr', 'hisss', 'mrow', 'prrrt', 'nyaa'];

  // Order matters: longer phrases come before the shorter terms they contain.
  const TERMS = [
    'artificial[\\s-]+intelligence',
    'machine[\\s-]+learning',
    'deep[\\s-]+learning',
    'neural[\\s-]+net(?:work)?s?',
    'large[\\s-]+language[\\s-]+models?',
    'language[\\s-]+models?',
    'open[\\s-]?ai',
    'chat[\\s-]?gpt',
    'gpt(?:-?\\d+(?:\\.\\d+)?[a-z]?)?',
    'chat[\\s-]?bots?',
    'llms?',
    'agentic',
    'agents?',
    'a\\.i\\.?',
    "ai(?:'?s)?",
    'bots?',
  ];

  // A term only counts when it is not glued to other letters or digits,
  // so "said", "maintain" and "robotics" are left alone. The character before the
  // term is captured (not a lookbehind) so this also works on Safari before 16.4.
  const PATTERN = new RegExp(
    '(^|[^A-Za-z0-9])(' + TERMS.join('|') + ')(?![A-Za-z0-9])',
    'gi'
  );

  function pickSound(rand) {
    const i = Math.floor(rand() * CAT_SOUNDS.length);
    return CAT_SOUNDS[Math.min(i, CAT_SOUNDS.length - 1)];
  }

  /**
   * Replace every forbidden term with a random cat sound.
   * @param {string} text
   * @param {() => number} [rand] random source in [0, 1), injectable for tests
   * @returns {{ text: string, replaced: number }}
   */
  function catify(text, rand) {
    if (typeof text !== 'string') return { text: '', replaced: 0 };
    const random = typeof rand === 'function' ? rand : Math.random;
    let replaced = 0;
    const out = text.replace(PATTERN, (_all, before, match) => {
      replaced += 1;
      const sound = pickSound(random);
      const first = match.charAt(0);
      return before + (first !== first.toLowerCase()
        ? sound.charAt(0).toUpperCase() + sound.slice(1)
        : sound);
    });
    return { text: out, replaced };
  }

  const api = { catify, CAT_SOUNDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SnapCatFilter = api;
})(typeof window !== 'undefined' ? window : globalThis);
