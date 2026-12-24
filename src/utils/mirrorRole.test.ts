import test from 'node:test';
import assert from 'node:assert/strict';
import { overwriteAction, overwriteBody } from './mirrorRole.js';

const view = { allow: 1024n, deny: 0n };

test('neither has an overwrite → skip', () => assert.equal(overwriteAction(undefined, undefined), 'skip'));
test('identical → skip', () => assert.equal(overwriteAction(view, { allow: 1024n, deny: 0n }), 'skip'));
test('target missing → set', () => assert.equal(overwriteAction(view, undefined), 'set'));
test('allow differs → set', () => assert.equal(overwriteAction(view, { allow: 0n, deny: 0n }), 'set'));
test('deny differs → set', () => assert.equal(overwriteAction(view, { allow: 1024n, deny: 2048n }), 'set'));
test('source has none, target has one → delete', () => assert.equal(overwriteAction(undefined, view), 'delete'));

test('overwrite body keeps permission bits unknown to discord.js', () => {
  const allow = (1n << 10n) | (1n << 51n);
  const deny = 1n << 52n;
  assert.deepEqual(overwriteBody('123', { allow, deny }), { id: '123', type: 0, allow: allow.toString(), deny: deny.toString() });
});
