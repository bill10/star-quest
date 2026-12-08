// The colony's stages and readout (public/colony.js): pure functions, no page.
// protects: "each project is a place on the planet that workers build up" (owner, 12/6-12/7)
// fails_when: a stage's threshold moves without its docs, a project with tokens shows nothing, or the readout misreads a count
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exactTokens, rigSvg, shortTokens, spriteSvg, stageOf, STAGES } from '../public/colony.js';

test('five stages by the log of the tokens: survey, scaffold, low building, tower, crowned', () => {
  assert.deepEqual(STAGES.map(s => [s.name, s.at]), [['survey', 1], ['scaffold', 100e3], ['low', 1e6], ['tower', 5e6], ['crowned', 20e6]]);
  assert.equal(stageOf(0), -1, 'no tokens, no district');
  for (const [n, s] of [[1, 0], [99_999, 0], [100e3, 1], [999_999, 1], [1e6, 2], [5e6, 3], [19.9e6, 3], [20e6, 4], [3e9, 4]]) assert.equal(STAGES[stageOf(n)].name, STAGES[s].name, `${n}`);
});

test('each stage is a sprite of its own, its crane there while it builds', () => {
  const svgs = STAGES.map((_, i) => spriteSvg(i));
  assert.equal(new Set(svgs).size, 5);
  assert.deepEqual(svgs.map(s => s.includes('class="jib"')), [false, true, true, true, false]);
  assert.ok(svgs.every(s => s.startsWith('<svg viewBox="0 0 80 100"')));
});

test('every site at work has a crane swinging: a stage drawn without one gets a work crane, its trolley, hoist and work light', () => {
  const working = STAGES.map((_, i) => spriteSvg(i) + rigSvg(i));
  assert.ok(working.every(s => s.includes('class="jib"') && s.includes('class="load"') && s.includes('class="cable"') && s.includes('class="beam"')));
  assert.deepEqual(STAGES.map((_, i) => rigSvg(i) !== ''), [true, false, false, false, true], 'only where the sprite has none');
});

test('the readout: short in the corner, exact on hover', () => {
  assert.deepEqual([0, 830, 999, 12_345, 950e3, 2.4e6, 34.88e6, 1.2e9].map(shortTokens), ['0', '830', '999', '12k', '950k', '2.4M', '35M', '1.2B']);
  assert.equal(shortTokens(999_600), '1M');
  assert.equal(exactTokens(2_412_345), '2,412,345 tokens spent');
});
