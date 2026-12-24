import axios from 'axios';

// FFVL API responses (observed, no official doc) :
// Response = -1 : bad request (malformed licence number, e.g. missing final letter, or missing structure id)
// Response = 0 : user does not have a valid license
// Response = 1 : user does have a valid licence for year N OR N+1 (API does not say which one)
// Response = 2 : user has a valid licence for year N AND N+1 (early renewal, confirmed Dec 2026: 1 -> 2 after renewing for 2027)
// Overlap : during the renewal period, the licence years overlap, so 1 can mean "next year only" and still grant the current year role
export type FfvlAnswer = -1 | 0 | 1 | 2;

const ANSWERS: Record<string, FfvlAnswer> = { '-1': -1, '0': 0, '1': 1, '2': 2 };

/**
 * Only the four known answers are accepted: a blank or HTML response must not be read as "no licence".
 */
export function parseFfvlAnswer(body: unknown): FfvlAnswer {
  const answer = ANSWERS[String(body).trim()];
  if (answer === undefined) throw new Error('Unexpected FFVL answer');
  return answer;
}

export async function checkLicence(licenseNumber: string): Promise<FfvlAnswer> {
  const response = await axios.get(
    `https://data.ffvl.fr/php/verif_lic_adh.php?num=${encodeURIComponent(licenseNumber)}&stru=${process.env.STRUCTURE_ID}`,
    { timeout: 10_000 },
  );
  return parseFfvlAnswer(response.data);
}
