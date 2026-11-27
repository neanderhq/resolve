// Isolated parser: supplied bytes and packaged fonts, no user URLs or writes.
// No application credentials are passed. The parent bounds
// lifetime/concurrency and V8 heap; image dimensions and PDF expansion are bounded here.
import { parentPort, workerData } from 'node:worker_threads';
import { crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

try {
  const content = Buffer.from(workerData.content), type = workerData.type;
  if (type === 'application/pdf') {
    // PDF.js repairs broken cross references by default. Repaired documents are
    // unsuitable for uploads: reject parser warnings as well as hard failures.
    let warned = false;
    console.log = console.warn = () => { warned = true; };
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const source = content.toString('latin1');
    const tail = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(source);
    if (!/^%PDF-1\.[0-7][\r\n]/.test(source) && !/^%PDF-2\.0[\r\n]/.test(source)) throw Error();
    if (!tail) throw Error();
    const offset = Number(tail[1]);
    if (offset >= tail.index || !/^(xref\b|\d+\s+\d+\s+obj\b)/.test(source.slice(offset))) throw Error();
    const task = getDocument({ data: new Uint8Array(content), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, stopAtErrors: true, maxImageSize: 4000000, useWasm: false, useWorkerFetch: false, standardFontDataUrl: fileURLToPath(new URL('./standard_fonts/', import.meta.resolve('pdfjs-dist/package.json'))) });
    const doc = await task.promise;
    try {
      if (doc.numPages < 1 || doc.numPages > 100) throw Error();
      for (let page = 1; page <= doc.numPages; page++) {
        const item = await doc.getPage(page);
        await item.getOperatorList();
        await item.getTextContent();
        item.cleanup();
      }
      if (warned) throw Error();
    } finally { await task.destroy(); }
  } else {
    if (type === 'image/png') {
      if (!content.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw Error();
      let offset = 8, ended = false;
      while (offset + 12 <= content.length) {
        const length = content.readUInt32BE(offset), end = offset + 12 + length;
        if (end > content.length) throw Error();
        const name = content.toString('ascii', offset + 4, offset + 8);
        if (crc32(content.subarray(offset + 4, end - 4)) !== content.readUInt32BE(end - 4) || name === 'acTL') throw Error();
        if (name === 'IEND') { if (length || end !== content.length) throw Error(); ended = true; }
        offset = end;
      }
      if (!ended || offset !== content.length) throw Error();
    } else if (type !== 'image/jpeg' || !content.subarray(0, 2).equals(Buffer.from([255, 216])) || !content.subarray(-2).equals(Buffer.from([255, 217]))) throw Error();
    sharp.cache(false); sharp.concurrency(1);
    const image = sharp(content, { failOn: 'warning', limitInputPixels: 4000000, sequentialRead: true });
    const metadata = await image.metadata();
    if (metadata.format !== (type === 'image/png' ? 'png' : 'jpeg') || (metadata.pages || 1) !== 1) throw Error();
    // Force full pixel decoding, rather than trusting a header/metadata probe.
    await image.raw().toBuffer();
  }
  parentPort.postMessage(true);
} catch { parentPort.postMessage(false); }
