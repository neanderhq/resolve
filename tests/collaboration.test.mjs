import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mentionIds } from '../lib/collaboration.ts';
import { readCurrentComposerRecovery, recoverComposer } from '../lib/composer-recovery.ts';

const actor = '12345678-1234-1234-1234-123456789012', ticket = '22345678-1234-1234-1234-123456789012';
test('mentions reject invalid, duplicate and oversized selections', () => {
  assert.deepEqual(mentionIds(JSON.stringify([ticket, actor])), [actor, ticket]);
  for (const value of ['null', '{}', '["not-a-person"]', JSON.stringify([actor, actor]), JSON.stringify(Array(21).fill(actor))]) assert.throws(() => mentionIds(value));
});
test('composer recovery preserves original version, payload and send key across reloads', () => {
  const submission = { ticket_id: ticket, actor_id: actor, kind: 'reply', body: 'Original committed text', version: '4', submission_id: actor, mentions: '[]' };
  const saved = { body: 'Unsent edit', mentions: [], baseVersion: 4, draftVersion: 2, submission, saveAttempt: null };
  assert.deepEqual(recoverComposer(JSON.stringify(saved), ticket, actor, 'reply'), saved);
  assert.equal(recoverComposer(JSON.stringify(saved), ticket, ticket, 'reply'), null);
  assert.equal(recoverComposer(JSON.stringify(saved), actor, actor, 'reply'), null);
  assert.equal(recoverComposer(JSON.stringify(saved), ticket, actor, 'note'), null);
  for (const input of ['no json', 'null', JSON.stringify({ ...saved, baseVersion: 0 }), JSON.stringify({ ...saved, body: 'x'.repeat(20001) }), JSON.stringify({ ...saved, submission: { ...submission, submission_id: 'bad' } })]) assert.equal(recoverComposer(input, ticket, actor, 'reply'), null);
  const saveAttempt = { ...submission, draft_version: '2', draft_save_id: ticket };
  assert.deepEqual(recoverComposer(JSON.stringify({ ...saved, submission: null, saveAttempt }), ticket, actor, 'reply').saveAttempt, saveAttempt);
});
test('composer recovery discards entries from before the current logout generation', () => {
  const key = `resolve:composer:${actor}:${ticket}:note`;
  const entries = new Map();
  const storage = { getItem: item => entries.get(item) ?? null, removeItem: item => entries.delete(item) };
  const legacy = JSON.stringify({ body: 'Legacy unsent note' });
  const current = JSON.stringify({ body: 'New unsent note', logoutGeneration: 'current-generation' });

  entries.set(key, legacy);
  assert.equal(readCurrentComposerRecovery(storage, key, null), legacy);
  assert.equal(readCurrentComposerRecovery(storage, key, 'current-generation'), null);
  assert.equal(entries.has(key), false);

  entries.set(key, current);
  assert.equal(readCurrentComposerRecovery(storage, key, 'current-generation'), current);
  assert.equal(readCurrentComposerRecovery(storage, key, undefined), null);
  assert.equal(entries.get(key), current);
  assert.equal(readCurrentComposerRecovery(storage, key, 'next-generation'), null);
  assert.equal(entries.has(key), false);
});
