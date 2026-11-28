// The accent as data (public/accent.js): any colour, its tokens derived by rule, the six presets kept exactly. Pure, no server.
// protects: DESIGN.md's contrast for every accent (it reads as text on the darkest surfaces, its near-black ink reads on it),
//   whatever colour the user picks; the six accents every install had, unchanged to the hex
// fails_when: a preset's token drifts, or some colour gives an accent that can't be read on the plates or ink that can't be read on it
// seam=none (pure functions)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accentValue, contrast, derive, hexOf, MIN, ON_MIN, PRESETS, SURFACES, tokensOf } from '../public/accent.js';

test('the six presets keep their exact tokens, and each clears the contrast the rule asks of any colour', () => {
  assert.deepEqual(Object.keys(PRESETS), ['citron', 'blue', 'grey', 'orange', 'violet', 'rose']);
  assert.deepEqual(Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, [p.c, p.hi, p.lo, p.on]])), {
    citron: ['#dbe64f', '#ebf47c', '#c3cd3b', '#14110e'],
    blue: ['#4fc3ff', '#84d6ff', '#2aa9ec', '#04131f'],
    grey: ['#c4ccd6', '#dde3ea', '#a7b0bc', '#12151a'],
    orange: ['#ff9b42', '#ffb671', '#ec8226', '#1c0f04'],
    violet: ['#b993ff', '#cfb4ff', '#a077f2', '#140b24'],
    rose: ['#ff7096', '#ff98b3', '#f0507c', '#22060f'],
  });
  for (const [name, p] of Object.entries(PRESETS)) {
    for (const s of SURFACES) assert.ok(contrast(p.c, s) >= MIN, `${name} on ${s}: ${contrast(p.c, s).toFixed(1)}:1`);
    assert.ok(contrast(p.on, p.c) >= ON_MIN, `${name}'s ink: ${contrast(p.on, p.c).toFixed(1)}:1`);
    // and the rule, given a preset's colour, keeps it: it reads already, so nothing is lifted
    assert.equal(derive(p.c).c, p.c);
    assert.equal(derive(p.c).adjusted, undefined);
    // by name, or by its colour, a preset is its exact tokens
    assert.deepEqual(tokensOf(name), { c: p.c, hi: p.hi, lo: p.lo, on: p.on });
    assert.deepEqual(tokensOf(p.c.toUpperCase()), { c: p.c, hi: p.hi, lo: p.lo, on: p.on });
  }
});

test('any colour: lifted until it reads on the darkest surfaces, with a near-black ink in its hue that reads on it', () => {
  let seed = 20261123;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const colours = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#1e3a8a', '#7f1d1d', '#808080', '#26201b', '#ffff00',
    ...Array.from({ length: 300 }, () => `#${Math.floor(rnd() * 0xffffff).toString(16).padStart(6, '0')}`)];
  for (const hex of colours) {
    const t = derive(hex);
    for (const s of SURFACES) assert.ok(contrast(t.c, s) >= MIN, `${hex} → ${t.c} on ${s}: ${contrast(t.c, s).toFixed(2)}:1`);
    assert.ok(contrast(t.on, t.c) >= ON_MIN, `${hex}'s ink ${t.on} on ${t.c}: ${contrast(t.on, t.c).toFixed(2)}:1`);
    for (const k of ['c', 'hi', 'lo', 'on']) assert.match(t[k], /^#[0-9a-f]{6}$/, `${hex} ${k}`);
    // the ink is near black, the hover lighter and the pressed shade darker than the accent
    assert.ok(contrast(t.on, '#000000') < 1.35, `${hex}'s ink ${t.on} is near black`);
    assert.ok(contrast(t.hi, '#000000') >= contrast(t.c, '#000000') - 0.01, `${hex}: hover ${t.hi} not darker than ${t.c}`);
    assert.ok(contrast(t.lo, '#000000') < contrast(t.c, '#000000') || t.c === '#000000', `${hex}: pressed ${t.lo} darker than ${t.c}`);
    // lifted only when it had to be, and then it says from what
    if (contrast(hexOf(hex), SURFACES.at(-1)) >= MIN) { assert.equal(t.c, hexOf(hex)); assert.equal(t.adjusted, undefined); } else { assert.equal(t.adjusted, true); assert.equal(t.given, hexOf(hex)); }
  }
  assert.deepEqual(derive('#1e3a8a'), { c: '#839ce4', hi: '#acbded', lo: '#5c7cd5', on: '#060c1d', adjusted: true, given: '#1e3a8a' });
});

test('what config.json may hold for the accent: a preset\'s name or a hex; anything else is nothing (the theme\'s own)', () => {
  assert.equal(accentValue('blue'), 'blue');
  assert.equal(accentValue('#ABC'), '#aabbcc');
  assert.equal(accentValue('4fc3ff'), '#4fc3ff');
  for (const v of ['teal', 'toString', '__proto__', '#12345', '#ggg000', '', null, 7, ['blue'], {}]) {
    assert.equal(accentValue(v), null, JSON.stringify(v));
    assert.equal(tokensOf(v), null, JSON.stringify(v));
  }
});
