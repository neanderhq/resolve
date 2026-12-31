/** What a file may be. The page uses this to say no early; the server checks everything again. */
export const fileLimit = 10485760, filesPerMessage = 5;
export const fileKinds: Record<string, string> = { txt: 'text/plain', pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
export const fileAccept = 'text/plain,application/pdf,image/jpeg,image/png,.txt,.pdf,.jpg,.jpeg,.png';
export const fileHint = 'TXT, PDF, JPEG or PNG, up to 10 MB each.';
export const isPicture = (name: string) => /\.(png|jpe?g)$/i.test(name);
const extensionOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

/** A name every computer can keep: "Bild für Müller (1).PNG" becomes "Bild fur Muller 1.png". */
export function plainName(name: string) {
  const extension = extensionOf(name);
  const stem = name.slice(0, name.length - extension.length - 1).replaceAll('ß', 'ss').normalize('NFKD').replace(/\p{M}/gu, '').replace(/\s/gu, ' ')
    .replace(/[^a-zA-Z0-9 _.-]+/g, ' ').replace(/\.{2,}/g, '.').replace(/ {2,}/g, ' ').replace(/^[^a-zA-Z0-9]+|[ .]+$/g, '').slice(0, 70).trim();
  return `${stem || 'File'}.${extension}`;
}
/** Why this file cannot be added, in words for the person who chose it. */
export function fileProblem(name: string, size: number) {
  if (!Object.hasOwn(fileKinds, extensionOf(name))) return `${name} is not a TXT, PDF, JPEG or PNG file.`;
  if (size > fileLimit) return `${name} is larger than 10 MB.`;
  if (!size) return `${name} is empty.`;
  return '';
}
export const kindOf = (name: string) => fileKinds[extensionOf(name)] ?? '';
