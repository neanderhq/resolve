/** The words somebody looks for. Each of them has to be found somewhere in the ticket. */
export const searchWords = (search: string) => [...new Set(search.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [])].slice(0, 8);

// Written exactly like the index in migration 020. Signs become spaces, so "INV-2044" is also found by 2044.
export const messageWords = `to_tsvector('simple',translate(m.body,'-_/@.,:;#+=&%~<>',repeat(' ',16)))`;
/** For the database: messages with a word that starts like this. Words hold letters and digits only. */
export const wordQuery = (words: string[]) => words.map(word => `'${word}':*`).join(' | ');

export type Excerpt = { message: string; before: string; hit: string; after: string };
/** The place in a message where the first word was found, short enough for one line. */
export function excerpt(message: string, body: string, words: string[]): Excerpt | null {
  const line = body.normalize('NFC').replace(/\s+/gu, ' ').trim();
  const found = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])(?:${words.join('|')})[\\p{L}\\p{N}\\p{M}]*`, 'iu').exec(line);
  if (!found) return null;
  const end = found.index + found[0].length, from = found.index > 48 ? line.indexOf(' ', found.index - 40) + 1 : 0;
  const start = from > 0 && from <= found.index ? from : Math.max(0, found.index - (found.index > 48 ? 40 : 48));
  return { message, before: (start ? '…' : '') + line.slice(start, found.index), hit: found[0], after: line.slice(end, end + 140) + (line.length > end + 140 ? '…' : '') };
}
