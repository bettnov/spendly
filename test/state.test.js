import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultMonth } from '../public/js/state.js';

test('defaultMonth follows SPEC 2.3', () => {
  assert.equal(defaultMonth([], '2026-12'), '2026-12');
  assert.equal(defaultMonth(['2026-10', '2026-12'], '2026-12'), '2026-12');
  assert.equal(defaultMonth(['2026-09', '2026-10'], '2026-12'), '2026-10');
  assert.equal(defaultMonth(['2026-09', '2027-01'], '2026-12'), '2026-09');
  assert.equal(defaultMonth(['2027-01', '2027-02'], '2026-12'), '2026-12');
});
