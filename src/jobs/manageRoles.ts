import { Client, Guild, Role } from 'discord.js';
import { getParisDate } from '../utils/parisDate.js';
import { licenceRoleName } from '../utils/licenceRoles.js';
import { mirrorRole } from '../utils/mirrorRole.js';

let running = false;

/**
 * Yearly licence roles:
 * - From 1 September to 31 December, keep "Licencié N+1" an exact copy of "Licencié N", placed just above it
 * - Fallback: if "Licencié N" is missing, create it as a copy of "Licencié N-1"
 * Runs every night and at startup. Never throws: errors are logged.
 */
export async function manageRoles(client: Client, now: Date = new Date()): Promise<void> {
  if (running) {
    console.log('[manageRoles] already running, skipped');
    return;
  }
  running = true;

  try {
    const guild = client.guilds.cache.get(process.env.GUILD_ID!);
    if (!guild) return;

    const { year, month } = getParisDate(now);
    await guild.roles.fetch();
    let currentRole = guild.roles.cache.find(role => role.name === licenceRoleName(year));

    if (!currentRole) {
      const previousRole = guild.roles.cache.find(role => role.name === licenceRoleName(year - 1));
      if (!previousRole) {
        console.error(`[manageRoles] neither ${licenceRoleName(year)} nor ${licenceRoleName(year - 1)} exists`);
        return;
      }
      currentRole = await mirrorAndLog(guild, previousRole, licenceRoleName(year));
    }

    if (month >= 9) {
      await mirrorAndLog(guild, currentRole, licenceRoleName(year + 1));
    }
  } catch (err) {
    console.error('[manageRoles] failed:', err);
  } finally {
    running = false;
  }
}

async function mirrorAndLog(guild: Guild, source: Role, targetName: string) {
  const { role, summary } = await mirrorRole(guild, source, targetName);
  console.log(`[manageRoles] ${targetName}: created=${summary.roleCreated} updated=${summary.roleUpdated} `
    + `set=${summary.overwritesSet} deleted=${summary.overwritesDeleted} failures=${summary.failures}`);
  return role;
}
