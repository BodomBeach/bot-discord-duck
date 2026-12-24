/**
 * Name of the yearly licence role, e.g. "Licencié 2027".
 */
export function licenceRoleName(year: number): string {
  return `${process.env.ROLE_LICENCIE_PREFIX} ${year}`;
}

/**
 * Licence numbers are compared trimmed and upper-cased: FFVL accepts "1715897e" as "1715897E".
 */
export function normalizeLicence(input: string): string {
  return input.trim().toUpperCase();
}

/**
 * Years whose role the member gets for an FFVL answer:
 * 1 = valid for N or N+1 (ambiguous) → N only; 2 = valid for N and N+1 → both, if the N+1 role exists yet.
 */
export function yearsToGrant(ffvlAnswer: number, currentYear: number, nextRoleExists: boolean): number[] {
  if (ffvlAnswer === 2 && nextRoleExists) return [currentYear, currentYear + 1];
  if (ffvlAnswer === 1 || ffvlAnswer === 2) return [currentYear];
  return [];
}
