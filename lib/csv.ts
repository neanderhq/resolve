import { AppError } from './security.ts';

export const importHeaders = { organizations: ['name'], contacts: ['name', 'email', 'organization'], staff: ['name', 'email', 'role'] } as const;
export type ImportKind = keyof typeof importHeaders;
export function parseImport(kind: ImportKind, source: string) {
  if (!Object.hasOwn(importHeaders, kind)) throw new AppError('Choose organizations, contacts or staff.');
  if (Buffer.byteLength(source, 'utf8') > 100000 || source.includes('\0')) throw new AppError('Use a CSV file up to 100 KB without NUL characters.');
  const records: string[][] = [], rows: number[] = [];
  let record: string[] = [], field = '', quoted = false, closed = false, line = 1, start = 1;
  const error = () => { throw new AppError(`CSV row ${line}: invalid quoting.`); };
  const finishField = () => { record.push(field); field = ''; closed = false; };
  const input = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  for (let index = 0; index < input.length; index++) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') { field += '"'; index++; }
      else if (character === '"') { quoted = false; closed = true; }
      else { field += character; if (character === '\n') line++; }
    } else if (character === ',' || character === '\n') {
      finishField();
      if (character === '\n') { records.push(record); rows.push(start); record = []; start = ++line; }
    } else if (character === '"') { if (field || closed) error(); quoted = true; }
    else { if (closed || character === '\r') error(); field += character; }
  }
  if (quoted) error();
  if (field || record.length || closed) { finishField(); records.push(record); rows.push(start); }
  const headers = importHeaders[kind];
  if (JSON.stringify(records.shift()) !== JSON.stringify(headers)) throw new AppError(`CSV row 1: headers must be exactly ${headers.join(',')}.`);
  rows.shift();
  if (!records.length || records.length > 500) throw new AppError('Import between 1 and 500 data rows.');
  return records.map((values, index) => {
    if (values.length !== headers.length) throw new AppError(`CSV row ${rows[index]}: expected ${headers.length} fields.`);
    return { row: rows[index], values: Object.fromEntries(headers.map((header, column) => [header, values[column]])) };
  });
}
export function csvDocument(headers: string[], rows: unknown[][]) {
  const cell = (value: unknown) => {
    let content = value === null || value === undefined ? '' : String(value);
    if (/^[\s\u0000-\u001f]*[=+@-]/u.test(content) || /^[\t\r\n]/.test(content)) content = "'" + content;
    return '"' + content.replaceAll('"', '""') + '"';
  };
  return '\uFEFF' + [headers, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
