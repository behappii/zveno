import assert from 'node:assert/strict';
import test from 'node:test';
import { contrastRatio, contrastWarnings, formatRatio } from '../packages/admin/src/lib/color.ts';

test('WCAG contrast is symmetric, including luminance extremes', () => {
  assert.equal(contrastRatio('#FFFFFF', '#000000'), 21);
  assert.equal(contrastRatio('#000000', '#FFFFFF'), 21);
  assert.equal(contrastRatio('#abcdef', '#ABCDEF'), 1);
  assert.ok(Math.abs(contrastRatio('#2F5BEA', '#FFFFFF') - 5.518467) < 0.05);
});
test('warnings include only backgrounds below the requested threshold', () => {
  const warnings = contrastWarnings('#F2C94C', ['#FFFFFF', '#000000']);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].against, '#FFFFFF');
  assert.ok(warnings[0].ratio < 2);
  assert.deepEqual(contrastWarnings('#1B2440', ['#FFFFFF']), []);
  assert.deepEqual(contrastWarnings('#FFFFFF', ['#FFFFFF'], 1), []);
});
test('invalid colors are rejected rather than producing NaN contrast', () => {
  for (const value of ['#fff', 'red', '#GGGGGG', '', '#ffffff00']) {
    assert.throws(() => contrastRatio(value, '#FFFFFF'), /RRGGBB/);
  }
});
test('ratios use one decimal and a decimal comma', () => {
  assert.equal(formatRatio(1.56), '1,6 : 1');
  assert.equal(formatRatio(21), '21,0 : 1');
});
