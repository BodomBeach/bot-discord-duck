import sqlite3 from 'sqlite3';

export interface LicenceRow {
  id: number;
  username: string;
  license_number: string;
  year: number;
  created_at: string;
  user_id: string | null;
  last_checked_at: string | null;
}

export type Who = { userId: string; username: string };

// Usernames can change: they only identify a member on rows that have no user ID yet
const SAME_PERSON = 'CASE WHEN user_id IS NOT NULL THEN user_id = ? ELSE username = ? END';

export const run = (db: sqlite3.Database, sql: string, params: any[] = []): Promise<void> =>
  new Promise((resolve, reject) => {
    db.run(sql, params, err => (err ? reject(err) : resolve()));
  });

export const all = <T>(db: sqlite3.Database, sql: string, params: any[] = []): Promise<T[]> =>
  new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows as T[])));
  });

/**
 * Open the bot's database, waiting for a lock held by another connection instead of failing at once.
 * Rejects if it cannot be opened: sqlite3 would otherwise crash the bot, or leave queries waiting forever.
 */
export const openDb = (): Promise<sqlite3.Database> =>
  new Promise((resolve, reject) => {
    const db = new sqlite3.Database('db/db.sqlite', err => {
      if (err) return reject(err);
      db.configure('busyTimeout', 5_000);
      resolve(db);
    });
  });

/**
 * Create the table if needed, and add the columns an older version of it lacks. Safe to run again.
 */
export async function ensureSchema(db: sqlite3.Database): Promise<void> {
  await run(db, `
    CREATE TABLE IF NOT EXISTS licenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      license_number TEXT NOT NULL,
      year INTEGER NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(license_number, year)
    )
  `);
  const columns = (await all<{ name: string }>(db, 'PRAGMA table_info(licenses)')).map(column => column.name);
  if (!columns.includes('user_id')) await run(db, 'ALTER TABLE licenses ADD COLUMN user_id TEXT');
  if (!columns.includes('last_checked_at')) await run(db, 'ALTER TABLE licenses ADD COLUMN last_checked_at DATETIME');
}

export async function findTakenByOther(db: sqlite3.Database, licenseNumber: string, years: number[], who: Who): Promise<LicenceRow | undefined> {
  const [row] = await all<LicenceRow>(db,
    `SELECT * FROM licenses WHERE UPPER(TRIM(license_number)) = ? AND year IN (${years.map(() => '?').join(', ')}) AND NOT (${SAME_PERSON})`,
    [licenseNumber, ...years, who.userId, who.username]);
  return row;
}

export async function findActivated(db: sqlite3.Database, year: number, who: Who): Promise<LicenceRow | undefined> {
  const [row] = await all<LicenceRow>(db, `SELECT * FROM licenses WHERE year = ? AND ${SAME_PERSON}`, [year, who.userId, who.username]);
  return row;
}

export const insertLicence = (db: sqlite3.Database, who: Who, licenseNumber: string, year: number): Promise<void> =>
  run(db, 'INSERT OR IGNORE INTO licenses(username, user_id, license_number, year) VALUES(?, ?, ?, ?)',
    [who.username, who.userId, licenseNumber, year]);

/**
 * Last year's licences with nothing yet for `year`, not checked since `cutoff`. Longest wait first.
 */
export const findDue = (db: sqlite3.Database, year: number, cutoff: Date): Promise<LicenceRow[]> =>
  all<LicenceRow>(db, `
    SELECT * FROM licenses AS prev
    WHERE year = ? AND user_id IS NOT NULL
      AND (last_checked_at IS NULL OR last_checked_at <= ?)
      AND NOT EXISTS (
        SELECT 1 FROM licenses AS cur
        WHERE cur.year = ?
          AND (cur.user_id = prev.user_id OR UPPER(TRIM(cur.license_number)) = UPPER(TRIM(prev.license_number))))
    ORDER BY last_checked_at, id
  `, [year - 1, cutoff.toISOString(), year]);

export const markChecked = (db: sqlite3.Database, id: number, now: Date): Promise<void> =>
  run(db, 'UPDATE licenses SET last_checked_at = ? WHERE id = ?', [now.toISOString(), id]);

/**
 * Give a user ID to the rows stored before IDs were saved. Returns how many were filled.
 */
export async function fillUserIds(db: sqlite3.Database, findUserId: (username: string, year: number) => string | undefined): Promise<number> {
  const rows = await all<LicenceRow>(db, 'SELECT * FROM licenses WHERE user_id IS NULL ORDER BY id');
  let filled = 0;
  for (const row of rows) {
    const userId = findUserId(row.username, row.year);
    if (!userId) continue;
    await run(db, 'UPDATE licenses SET user_id = ? WHERE id = ?', [userId, row.id]);
    filled++;
  }
  return filled;
}
