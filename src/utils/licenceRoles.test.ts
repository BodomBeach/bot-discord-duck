import test from 'node:test';
import assert from 'node:assert/strict';
import { licenceRoleName, normalizeLicence, yearsToGrant } from './licenceRoles.js';

test('role name uses the env prefix', () => {
  process.env.ROLE_LICENCIE_PREFIX = 'Licencié';
  assert.equal(licenceRoleName(2027), 'Licencié 2027');
});

test('normalizeLicence trims and upper-cases', () => {
  assert.equal(normalizeLicence(' 1715897e '), '1715897E');
});

test('answer 2 with next role → both years', () => assert.deepEqual(yearsToGrant(2, 2026, true), [2026, 2027]));
test('answer 2 without next role → current only', () => assert.deepEqual(yearsToGrant(2, 2026, false), [2026]));
test('answer 1 → current only, even if next role exists', () => assert.deepEqual(yearsToGrant(1, 2026, true), [2026]));
test('answer 0 → nothing', () => assert.deepEqual(yearsToGrant(0, 2026, true), []));
test('answer -1 → nothing', () => assert.deepEqual(yearsToGrant(-1, 2026, true), []));
test('non-numeric answer → nothing', () => assert.deepEqual(yearsToGrant(Number('oops'), 2026, true), []));
