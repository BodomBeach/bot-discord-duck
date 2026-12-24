import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import sqlite3 from 'sqlite3';
import type { FfvlAnswer } from './ffvl.js';
import { all, ensureSchema, run, type LicenceRow } from './licenceDb.js';
import { createRenewalChecker, renewalIntervalDays } from './licenceRenewal.js';

const JAN_5 = new Date('2027-01-05T10:00:00Z');
const later = (from: Date, hours: number) => new Date(from.getTime() + hours * 3_600_000);

/** In-memory database, fake FFVL answering `answers` in turn, and fake members that record the roles they get. */
async function setup(t: TestContext, { licences = ['1A'], answers = [] as (FfvlAnswer | Error)[], gone = [] as string[], refuse = [] as string[], years = [2026, 2027], ready = [] as boolean[] } = {}) {
  const log = t.mock.method(console, 'log', () => {});
  const warn = t.mock.method(console, 'warn', () => {});
  const error = t.mock.method(console, 'error', () => {});
  const db = new sqlite3.Database(':memory:');
  await ensureSchema(db);
  for (const number of licences) {
    await run(db, 'INSERT INTO licenses(username, license_number, year, user_id) VALUES(?, ?, 2026, ?)', [`name-${number}`, number, `id-${number}`]);
  }
  const calls: string[] = [];
  const granted: string[] = [];
  const checker = createRenewalChecker({
    prepare: async () => ready.shift() ?? true,
    db,
    checkLicence: async number => {
      calls.push(number);
      const answer = answers.shift();
      if (answer === undefined) throw new Error('no answer planned');
      if (answer instanceof Error) throw answer;
      return answer;
    },
    getMember: userId => gone.includes(userId) ? undefined : {
      username: `current-${userId}`,
      grantRole: async year => {
        if (refuse.includes(userId)) throw new Error('Missing Permissions');
        granted.push(`${userId} ${year}`);
      },
    },
    roleExists: year => years.includes(year),
  });
  const rows = (year: number) => all<LicenceRow>(db, 'SELECT * FROM licenses WHERE year = ? ORDER BY id', [year]);
  return { db, checker, calls, granted, rows, log, warn, error };
}

test('interval: weekly to March, every 30 days to August, then off', () => {
  assert.deepEqual([1, 3, 4, 8, 9, 12].map(renewalIntervalDays), [7, 7, 30, 30, null, null]);
});

test('answer 1 gives this year\'s role and the member is done', async t => {
  const { checker, granted, rows } = await setup(t, { answers: [1] });
  assert.equal(await checker.run(JAN_5), 'granted');
  assert.deepEqual(granted, ['id-1A 2027']);
  const [row] = await rows(2027);
  assert.equal(row.user_id, 'id-1A');
  assert.equal(row.license_number, '1A');
  assert.equal(await checker.run(later(JAN_5, 24 * 8)), 'idle');
});

test('answer 2 gives both years when next year\'s role exists', async t => {
  const { checker, granted, rows } = await setup(t, { answers: [2], years: [2027, 2028] });
  await checker.run(JAN_5);
  assert.deepEqual(granted, ['id-1A 2027', 'id-1A 2028']);
  assert.equal((await rows(2028)).length, 1);
});

test('answer 2 gives this year only without next year\'s role', async t => {
  const { checker, granted } = await setup(t, { answers: [2] });
  await checker.run(JAN_5);
  assert.deepEqual(granted, ['id-1A 2027']);
});

test('not renewed in January: checked again after a week', async t => {
  const { checker, granted } = await setup(t, { answers: [0, 0] });
  assert.equal(await checker.run(JAN_5), 'checked');
  assert.equal(await checker.run(new Date('2027-01-11T10:00:00Z')), 'idle');
  assert.equal(await checker.run(new Date('2027-01-13T10:00:00Z')), 'checked');
  assert.deepEqual(granted, []);
});

test('not renewed in April: checked again after 30 days', async t => {
  const { checker } = await setup(t, { answers: [0, 0] });
  assert.equal(await checker.run(new Date('2027-04-10T10:00:00Z')), 'checked');
  assert.equal(await checker.run(new Date('2027-05-09T10:00:00Z')), 'idle');
  assert.equal(await checker.run(new Date('2027-05-11T10:00:00Z')), 'checked');
});

test('a bad number does not block the next member', async t => {
  const { checker, calls, warn } = await setup(t, { licences: ['A', 'B'], answers: [-1, 0] });
  await checker.run(JAN_5);
  await checker.run(later(JAN_5, 1));
  assert.deepEqual(calls, ['A', 'B']);
  assert.equal(warn.mock.callCount(), 1);
});

test('FFVL failure pauses for 24 h, then retries the same member', async t => {
  const { checker, calls, rows } = await setup(t, { licences: ['A', 'B'], answers: [new Error('429'), 0] });
  assert.equal(await checker.run(JAN_5), 'ffvl-failed');
  assert.equal((await rows(2026))[0].last_checked_at, null);
  assert.equal(await checker.run(later(JAN_5, 23)), 'paused');
  assert.equal(calls.length, 1);
  assert.equal(await checker.run(later(JAN_5, 25)), 'checked');
  assert.deepEqual(calls, ['A', 'A']);
});

test('members who left the server do not hide those behind them', async t => {
  const left = Array.from({ length: 50 }, (_, i) => `L${i}`);
  const { checker, calls } = await setup(t, { licences: [...left, 'P'], gone: left.map(n => `id-${n}`), answers: [0] });
  assert.equal(await checker.run(JAN_5), 'checked');
  assert.deepEqual(calls, ['P']);
});

test('role refused by Discord: no row, no pause', async t => {
  const { checker, calls, rows } = await setup(t, { licences: ['A', 'B'], refuse: ['id-A'], answers: [1, 0] });
  assert.equal(await checker.run(JAN_5), 'role-failed');
  assert.equal((await rows(2027)).length, 0);
  assert.equal((await rows(2026))[0].last_checked_at, JAN_5.toISOString());
  assert.equal(await checker.run(later(JAN_5, 1)), 'checked');
  assert.deepEqual(calls, ['A', 'B']);
});

test('two runs at once make a single call', async t => {
  const { checker, calls } = await setup(t, { licences: ['A', 'B'], answers: [0, 0] });
  const outcomes = await Promise.all([checker.run(JAN_5), checker.run(JAN_5)]);
  assert.deepEqual(outcomes.sort(), ['busy', 'checked']);
  assert.equal(calls.length, 1);
});

test('off from 1 September, Paris time', async t => {
  const { checker, calls } = await setup(t, { answers: [1] });
  assert.equal(await checker.run(new Date('2027-08-31T22:30:00Z')), 'off');
  assert.equal(calls.length, 0);
});

test('no call while this year\'s role is missing', async t => {
  const { checker, calls } = await setup(t, { answers: [1], years: [2026] });
  assert.equal(await checker.run(JAN_5), 'no-role');
  assert.equal(calls.length, 0);
});

test('nothing is checked until preparation succeeds, tried again at each run', async t => {
  const { checker, calls } = await setup(t, { answers: [0], ready: [false, true] });
  assert.equal(await checker.run(JAN_5), 'not-ready');
  assert.equal(calls.length, 0);
  assert.equal(await checker.run(later(JAN_5, 1)), 'checked');
});

test('FFVL gets a normalized licence number', async t => {
  const { checker, calls } = await setup(t, { licences: [' 1715897e '], answers: [0] });
  await checker.run(JAN_5);
  assert.deepEqual(calls, ['1715897E']);
});

test('warns once a day when checks run more than 3 days late', async t => {
  const { db, checker, warn } = await setup(t, { licences: ['A', 'B'], answers: [0, 0] });
  await run(db, 'UPDATE licenses SET last_checked_at = ?', [later(JAN_5, -24 * 11).toISOString()]);
  await checker.run(JAN_5);
  await checker.run(later(JAN_5, 1));
  assert.equal(warn.mock.callCount(), 1);
});

test('never-checked members do not count as late', async t => {
  const { checker, warn } = await setup(t, { answers: [0] });
  await checker.run(new Date('2027-01-30T10:00:00Z'));
  assert.equal(warn.mock.callCount(), 0);
});

test('stats count each kind of answer, then reset', async t => {
  const { checker } = await setup(t, { licences: ['A', 'B', 'C', 'D'], answers: [1, 0, -1, new Error('timeout')] });
  for (let i = 0; i < 4; i++) await checker.run(later(JAN_5, i));
  assert.deepEqual(checker.takeStats(), { calls: 4, renewed: 1, notRenewed: 1, badNumber: 1, failed: 1 });
  assert.deepEqual(checker.takeStats(), { calls: 0, renewed: 0, notRenewed: 0, badNumber: 0, failed: 0 });
});

test('an ordinary check logs nothing', async t => {
  const { checker, log, warn, error } = await setup(t, { answers: [0] });
  await checker.run(JAN_5);
  assert.equal(log.mock.callCount() + warn.mock.callCount() + error.mock.callCount(), 0);
});
