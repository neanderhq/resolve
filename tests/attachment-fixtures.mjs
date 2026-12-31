import { readFileSync } from 'node:fs';

// Small synthetic originals: two drawn pictures and a one-page PDF with an xref.
export const attachmentFixtures = [['txt', 'text/plain'], ['pdf', 'application/pdf'], ['jpg', 'image/jpeg'], ['png', 'image/png']].map(([extension, type]) => ({ filename: `sample.${extension}`, type, content: readFileSync(new URL(`./fixtures/attachments/sample.${extension}`, import.meta.url)) }));
