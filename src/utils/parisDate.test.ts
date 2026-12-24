import test from 'node:test';
import assert from 'node:assert/strict';
import { getParisDate } from './parisDate.js';

test('New Year in Paris while UTC is still 31 Dec', () => {
  assert.deepEqual(getParisDate(new Date('2026-12-31T23:30:00Z')), { year: 2027, month: 1 });
});

test('31 Aug 23:30 Paris (summer time) is still August', () => {
  assert.deepEqual(getParisDate(new Date('2026-08-31T21:30:00Z')), { year: 2026, month: 8 });
});

test('1 Sep 00:30 Paris is September while UTC is 31 Aug', () => {
  assert.deepEqual(getParisDate(new Date('2026-08-31T22:30:00Z')), { year: 2026, month: 9 });
});

test('mid-December', () => {
  assert.deepEqual(getParisDate(new Date('2026-12-14T12:00:00Z')), { year: 2026, month: 12 });
});
