import { Client } from 'discord.js';
import { dbReady } from '../utils/initDb.js';
import { fillUserIds, openDb } from '../utils/licenceDb.js';
import { licenceRoleName } from '../utils/licenceRoles.js';

/**
 * Save the Discord user ID on licences stored with a username only. The member must also hold the licence role of
 * that year, in case someone else now uses the username. Never throws: errors are logged.
 * Returns false when it must be tried again.
 */
export async function fillLicenceUserIds(client: Client): Promise<boolean> {
  try {
    await dbReady;
    const guild = client.guilds.cache.get(process.env.GUILD_ID!);
    if (!guild) return false;
    const members = await guild.members.fetch();

    const db = await openDb();
    try {
      const filled = await fillUserIds(db, (username, year) => members.find(member =>
        member.user.username === username && member.roles.cache.some(role => role.name === licenceRoleName(year)))?.id);
      console.log(`[fillLicenceUserIds] ${filled} user IDs saved`);
      return true;
    } finally {
      db.close();
    }
  } catch (err) {
    console.error('[fillLicenceUserIds] failed, will retry:', err.message);
    return false;
  }
}
