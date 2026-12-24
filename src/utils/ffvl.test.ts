import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFfvlAnswer } from './ffvl.js';

for (const [body, expected] of [['-1', -1], ['0', 0], [1, 1], [' 2\n', 2]] as const) {
  test(`parses ${JSON.stringify(body)}`, () => assert.equal(parseFfvlAnswer(body), expected));
}

for (const body of ['', ' ', null, undefined, '3', '<html></html>', {}]) {
  test(`rejects ${JSON.stringify(body)}`, () => assert.throws(() => parseFfvlAnswer(body), /Unexpected FFVL answer/));
}
