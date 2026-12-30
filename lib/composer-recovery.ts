export type ComposerInput = Record<string, string>;
export type ComposerRecovery = { body: string; mentions: string[]; files: { id: string; name: string; size: number }[]; baseVersion: number; draftVersion: number; submission: ComposerInput | null; saveAttempt: ComposerInput | null };
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
export function recoverComposer(raw: string | null, ticket: string, actor: string, kind: string): ComposerRecovery | null {
  if (!raw || raw.length > 150000) return null;
  try {
    const saved = JSON.parse(raw);
    if (!saved || typeof saved.body !== 'string' || saved.body.length > 20000 || !Array.isArray(saved.mentions) || saved.mentions.length > 20 || !saved.mentions.every(validId) || new Set(saved.mentions).size !== saved.mentions.length) return null;
    if (!Number.isSafeInteger(saved.baseVersion) || saved.baseVersion < 1 || !Number.isSafeInteger(saved.draftVersion) || saved.draftVersion < 0) return null;
    for (const [field, key] of [['submission', 'submission_id'], ['saveAttempt', 'draft_save_id']]) {
      const input = saved[field];
      if (input === null) continue;
      if (!input || typeof input !== 'object' || Object.values(input).some(value => typeof value !== 'string') || input.ticket_id !== ticket || input.actor_id !== actor || input.kind !== kind || !validId(input[key]) || typeof input.body !== 'string' || input.body.length > 20000 || !/^[1-9]\d*$/.test(input.version)) return null;
      const mentions = JSON.parse(input.mentions ?? '[]');
      if (!Array.isArray(mentions) || mentions.length > 20 || !mentions.every(validId) || new Set(mentions).size !== mentions.length) return null;
      if (field === 'saveAttempt' && !/^\d+$/.test(input.draft_version)) return null;
    }
    // Notes from before files could wait here have none.
    const files = saved.files ?? [];
    if (!Array.isArray(files) || files.length > 5 || !files.every(file => file && validId(file.id) && typeof file.name === 'string' && file.name.length <= 80 && Number.isSafeInteger(file.size))) return null;
    return { body: saved.body, mentions: saved.mentions.sort(), files: files.map(({ id, name, size }) => ({ id, name, size })), baseVersion: saved.baseVersion, draftVersion: saved.draftVersion, submission: saved.submission, saveAttempt: saved.saveAttempt };
  } catch { return null; }
}
