import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sqlite3 from 'sqlite3';
import {
  all, ensureSchema, fillUserIds, findActivated, findDue, findTakenByOther, insertLicence, openDb, run, type LicenceRow,
} from './licenceDb.js';

const OLD_TABLE = `CREATE TABLE licenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, license_number TEXT NOT NULL, year INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(license_number, year))`;

const newDb = async () => {
  const db = new sqlite3.Database(':memory:');
  await ensureSchema(db);
  return db;
};

const addRow = (db: sqlite3.Database, username: string, number: string, year: number, userId: string = null, checked: string = null) =>
  run(db, 'INSERT INTO licenses(username, license_number, year, user_id, last_checked_at) VALUES(?, ?, ?, ?, ?)',
    [username, number, year, userId, checked]);

const rows = (db: sqlite3.Database) => all<LicenceRow>(db, 'SELECT * FROM licenses ORDER BY id');

test('ensureSchema upgrades an old table once and keeps its rows', async () => {
  const db = new sqlite3.Database(':memory:');
  await run(db, OLD_TABLE);
  await run(db, "INSERT INTO licenses(username, license_number, year) VALUES('duck', '1A', 2026)");
  await ensureSchema(db);
  await ensureSchema(db);
  const [row, ...others] = await rows(db);
  assert.equal(others.length, 0);
  assert.equal(row.username, 'duck');
  assert.equal(row.user_id, null);
  assert.equal(row.last_checked_at, null);
});

test('inserting the same licence and year twice keeps one row', async () => {
  const db = await newDb();
  await insertLicence(db, { userId: 'u1', username: 'duck' }, '1A', 2027);
  await insertLicence(db, { userId: 'u1', username: 'duck' }, '1A', 2027);
  assert.equal((await rows(db)).length, 1);
  assert.equal((await rows(db))[0].user_id, 'u1');
});

test('findTakenByOther compares user IDs when the row has one', async () => {
  const db = await newDb();
  await addRow(db, 'old-name', '1A', 2026, 'u1');
  assert.equal(await findTakenByOther(db, '1A', [2026, 2027], { userId: 'u1', username: 'new-name' }), undefined);
  assert.equal((await findTakenByOther(db, '1A', [2026, 2027], { userId: 'u2', username: 'old-name' }))?.user_id, 'u1');
  assert.equal(await findTakenByOther(db, '1A', [2027], { userId: 'u2', username: 'old-name' }), undefined);
});

test('findTakenByOther falls back to the username', async () => {
  const db = await newDb();
  await addRow(db, 'duck', '1A', 2026);
  assert.equal(await findTakenByOther(db, '1A', [2026], { userId: 'u1', username: 'duck' }), undefined);
  assert.equal((await findTakenByOther(db, '1A', [2026], { userId: 'u1', username: 'goose' }))?.username, 'duck');
});

test('findActivated finds a renamed member by ID, and by username without one', async () => {
  const db = await newDb();
  await addRow(db, 'old-name', '1A', 2026, 'u1');
  await addRow(db, 'goose', '2B', 2026);
  assert.equal((await findActivated(db, 2026, { userId: 'u1', username: 'new-name' }))?.license_number, '1A');
  assert.equal((await findActivated(db, 2026, { userId: 'u2', username: 'goose' }))?.license_number, '2B');
  assert.equal(await findActivated(db, 2026, { userId: 'u3', username: 'old-name' }), undefined);
});

test('findDue returns never-checked rows, then the oldest checks', async () => {
  const db = await newDb();
  await addRow(db, 'd', '4', 2026, 'u4', '2027-01-20T00:00:00.000Z');
  await addRow(db, 'c', '3', 2026, 'u3', '2027-01-05T00:00:00.000Z');
  await addRow(db, 'b', '2', 2026, 'u2', '2027-01-01T00:00:00.000Z');
  await addRow(db, 'a', '1', 2026, 'u1');
  const due = await findDue(db, 2027, new Date('2027-01-13T00:00:00Z'));
  assert.deepEqual(due.map(r => r.user_id), ['u1', 'u2', 'u3']);
});

test('findDue leaves out renewed members, rows without ID and older years', async () => {
  const db = await newDb();
  await addRow(db, 'no-id', '1', 2026);
  await addRow(db, 'renewed', '2', 2026, 'u2');
  await addRow(db, 'renewed', '2-new', 2027, 'u2');
  await addRow(db, 'same-number', ' 1715897e ', 2026, 'u3');
  await addRow(db, 'other', '1715897E', 2027, 'u4');
  await addRow(db, 'old', '5', 2025, 'u5');
  await addRow(db, 'due', '6', 2026, 'u6');
  const due = await findDue(db, 2027, new Date('2027-01-13T00:00:00Z'));
  assert.deepEqual(due.map(r => r.user_id), ['u6']);
});

test('fillUserIds fills only the members it finds', async () => {
  const db = await newDb();
  await addRow(db, 'a', '1', 2026);
  await addRow(db, 'b', '2', 2026);
  await addRow(db, 'c', '3', 2025);
  await addRow(db, 'has-id', '4', 2026, 'u4');
  const asked: string[] = [];
  const filled = await fillUserIds(db, (username, year) => {
    asked.push(`${username} ${year}`);
    return username === 'b' ? 'u2' : undefined;
  });
  assert.equal(filled, 1);
  assert.deepEqual(asked, ['a 2026', 'b 2026', 'c 2025']);
  assert.deepEqual((await rows(db)).map(r => r.user_id), [null, 'u2', null, 'u4']);
});

test('a database that cannot be opened is reported instead of crashing or hanging', async () => {
  process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'no-db-')));
  await assert.rejects(openDb(), /SQLITE_CANTOPEN/);
});
