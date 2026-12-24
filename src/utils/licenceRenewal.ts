import type sqlite3 from 'sqlite3';
import type { FfvlAnswer } from './ffvl.js';
import { findDue, insertLicence, markChecked } from './licenceDb.js';
import { normalizeLicence, yearsToGrant } from './licenceRoles.js';
import { getParisDate } from './parisDate.js';

const DAY = 24 * 3_600_000;

export interface RenewalMember {
  username: string;
  grantRole(year: number): Promise<void>;
}

export interface RenewalDeps {
  /** Called at the start of every run: nothing is checked until it resolves to true */
  prepare(): Promise<boolean>;
  db: sqlite3.Database;
  checkLicence(licenseNumber: string): Promise<FfvlAnswer>;
  /** undefined when the member is no longer on the server */
  getMember(userId: string): RenewalMember | undefined;
  roleExists(year: number): boolean;
}

export type Outcome = 'not-ready' | 'off' | 'paused' | 'busy' | 'no-role' | 'idle' | 'checked' | 'granted' | 'role-failed' | 'ffvl-failed';

export interface RenewalStats {
  /** FFVL calls, failed ones included */
  calls: number;
  /** Members, not roles */
  renewed: number;
  notRenewed: number;
  badNumber: number;
  /** FFVL gave no usable answer, or Discord refused the role */
  failed: number;
}

/**
 * Days before a member is checked again, or null when the job is off. Off from September: renewals for the next
 * season have started, so FFVL's answer 1 could mean next year only.
 */
export function renewalIntervalDays(month: number): 7 | 30 | null {
  if (month <= 3) return 7;
  if (month <= 8) return 30;
  return null;
}

const emptyStats = (): RenewalStats => ({ calls: 0, renewed: 0, notRenewed: 0, badNumber: 0, failed: 0 });

/**
 * Each run asks FFVL about one member at most: whoever has waited longest among those who had a licence last year
 * and have none yet this year. If FFVL fails or refuses, runs do nothing for 24 hours.
 */
export function createRenewalChecker(deps: RenewalDeps) {
  const { prepare, db, checkLicence, getMember, roleExists } = deps;
  let running = false;
  let pausedUntil = 0;
  let lastLateWarning = -Infinity;
  let stats = emptyStats();

  const warnIfLate = (lastCheckedAt: string | null, intervalDays: number, now: Date) => {
    if (!lastCheckedAt || now.getTime() - lastLateWarning < DAY) return;
    const daysLate = (now.getTime() - Date.parse(lastCheckedAt)) / DAY - intervalDays;
    if (daysLate <= 3) return;
    lastLateWarning = now.getTime();
    console.warn(`[licenceRenewal] checks are running ${Math.floor(daysLate)} days late`);
  };

  const checkNext = async (now: Date): Promise<Outcome> => {
    if (!await prepare()) return 'not-ready';

    const { year, month } = getParisDate(now);
    const intervalDays = renewalIntervalDays(month);
    if (!intervalDays) return 'off';
    if (now.getTime() < pausedUntil) return 'paused';
    if (!roleExists(year)) return 'no-role';

    const due = await findDue(db, year, new Date(now.getTime() - intervalDays * DAY));
    const row = due.find(candidate => getMember(candidate.user_id));
    if (!row) return 'idle';
    const member = getMember(row.user_id);
    const licenseNumber = normalizeLicence(row.license_number);
    warnIfLate(row.last_checked_at, intervalDays, now);

    let answer: FfvlAnswer;
    stats.calls++;
    try {
      answer = await checkLicence(licenseNumber);
    } catch (err) {
      stats.failed++;
      pausedUntil = now.getTime() + DAY;
      console.error('[licenceRenewal] FFVL check failed, paused for 24 h:', err.message);
      return 'ffvl-failed';
    }

    // Any answer counts as a check, so that one member can never hold up the others
    await markChecked(db, row.id, now);

    if (answer === -1) {
      stats.badNumber++;
      console.warn(`[licenceRenewal] FFVL rejects licence ${licenseNumber} (${member.username})`);
      return 'checked';
    }
    if (answer === 0) {
      stats.notRenewed++;
      return 'checked';
    }

    const years = yearsToGrant(answer, year, roleExists(year + 1));
    try {
      for (const grantedYear of years) {
        await member.grantRole(grantedYear);
        await insertLicence(db, { userId: row.user_id, username: member.username }, licenseNumber, grantedYear);
      }
    } catch (err) {
      stats.failed++;
      console.error(`[licenceRenewal] could not give the role to ${member.username}:`, err.message);
      return 'role-failed';
    }
    stats.renewed++;
    console.log(`[licenceRenewal] ${member.username} renewed: ${years.join(', ')}`);
    return 'granted';
  };

  return {
    async run(now: Date): Promise<Outcome> {
      if (running) return 'busy';
      running = true;
      try {
        return await checkNext(now);
      } finally {
        running = false;
      }
    },
    /** Counts since the last call. */
    takeStats(): RenewalStats {
      const taken = stats;
      stats = emptyStats();
      return taken;
    },
  };
}
