import { Client, Guild } from 'discord.js';
import cron from 'node-cron';
import { fillLicenceUserIds } from './fillLicenceUserIds.js';
import { checkLicence } from '../utils/ffvl.js';
import { openDb } from '../utils/licenceDb.js';
import { createRenewalChecker, renewalIntervalDays } from '../utils/licenceRenewal.js';
import { licenceRoleName } from '../utils/licenceRoles.js';
import { getParisDate } from '../utils/parisDate.js';

const TIMEZONE = 'Europe/Paris';

/**
 * From January to August, give this year's licence role to members who renewed at FFVL, without them running /licence.
 * One FFVL call every 10 minutes at most, and one summary line in the logs every evening.
 */
export async function startLicenceRenewal(client: Client): Promise<void> {
  let idsFilled = await fillLicenceUserIds(client);

  const guild = client.guilds.cache.get(process.env.GUILD_ID!);
  if (!guild) {
    console.error('[licenceRenewal] server not found, job not started');
    return;
  }

  const checker = createRenewalChecker({
    prepare: async () => {
      idsFilled ||= await fillLicenceUserIds(client);
      // Members missing from the cache would look like they left the server
      if (idsFilled && guild.members.cache.size < guild.memberCount) {
        await guild.members.fetch().catch(err => console.error('[licenceRenewal] could not refresh members:', err.message));
      }
      return idsFilled;
    },
    db: await openDb(),
    checkLicence,
    roleExists: year => !!findRole(guild, year),
    getMember: userId => {
      const member = guild.members.cache.get(userId);
      return member && {
        username: member.user.username,
        grantRole: async year => {
          await member.roles.add(findRole(guild, year));
        },
      };
    },
  });

  // Every 10 minutes, at :05, :15... Not at :00: serverStats loads all members then, and Discord allows it once per 30 s
  cron.schedule('5-59/10 * * * *', async () => {
    try {
      await checker.run(new Date());
    } catch (err) {
      console.error('[licenceRenewal] failed:', err);
    }
  }, { timezone: TIMEZONE });

  // Every evening, while the job is active
  cron.schedule('59 23 * * *', () => {
    if (!renewalIntervalDays(getParisDate().month)) return;
    const { calls, renewed, notRenewed, badNumber, failed } = checker.takeStats();
    console.log(`[licenceRenewal] last 24h: ${calls} FFVL calls, ${renewed} renewed, ${notRenewed} not renewed, `
      + `${badNumber} bad number, ${failed} failed`);
  }, { timezone: TIMEZONE });
}

const findRole = (guild: Guild, year: number) => guild.roles.cache.find(role => role.name === licenceRoleName(year));
