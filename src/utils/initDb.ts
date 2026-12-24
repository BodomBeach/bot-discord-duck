import fs from 'fs';
import { ensureSchema, openDb } from './licenceDb.js';

// Ensure the directory exists
if (!fs.existsSync('db')) {
  fs.mkdirSync('db', { recursive: true });
  console.log(`Directory "db" created.`);
}

const initDb = async () => {
  const db = await openDb();
  try {
    await ensureSchema(db);
  } finally {
    db.close();
  }
};

/**
 * Resolves once the table exists with all its columns.
 */
export const dbReady: Promise<void> = initDb();

// Logged here, so that a failure before anyone awaits dbReady does not crash the bot
dbReady.catch(err => console.error('Error preparing database:', err.message));
