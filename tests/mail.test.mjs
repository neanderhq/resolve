import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { validateFile, fileLimit } from '../lib/files.ts';
import { verifyWebhook, retrieveReceived } from '../lib/mail-inbound.ts';
import { attachmentFixtures } from './attachment-fixtures.mjs';
import { sendProviderMail } from '../lib/mail-provider.ts';
import { passwordResetMail, ticketReplyMail } from '../lib/mail-template.ts';

const secret = 'whsec_' + Buffer.alloc(32, 7).toString('base64');
export function signedHeaders(raw, id = 'msg_' + randomUUID(), timestamp = String(Math.floor(Date.now() / 1000)), key = secret) {
  const signature = createHmac('sha256', Buffer.from(key.slice(6), 'base64')).update(`${id}.${timestamp}.${raw}`).digest('base64');
  return new Headers({ 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` });
}
test('Svix contract checks raw bytes, timestamp, version, signature and secret', () => {
  const raw = '{"type":"email.received"}';
  const headers = signedHeaders(raw);
  assert.equal(verifyWebhook(raw, headers, secret), headers.get('svix-id'));
  for (const invalid of [new Headers(), signedHeaders(raw, 'msg_stale', '1'), signedHeaders(raw, 'msg_future', String(Math.floor(Date.now() / 1000) + 301))]) assert.throws(() => verifyWebhook(raw, invalid, secret), error => error.status === 401);
  assert.throws(() => verifyWebhook(raw + ' ', headers, secret), error => error.status === 401);
  headers.set('svix-signature', headers.get('svix-signature').replace('v1,', 'v2,'));
  assert.throws(() => verifyWebhook(raw, headers, secret), error => error.status === 401);
  assert.throws(() => verifyWebhook(raw, headers, 'whsec_short'), error => error.status === 503);
});
test('bounded UTF-8 text files reject unsafe names, bytes, types, active markup and controls', async () => {
  const safe = { filename: 'support-log.txt', type: 'text/plain', content: Buffer.from('Support log\nUser verified ✓\n') };
  assert.equal((await validateFile(safe)).length, 64);
  await validateFile({ ...safe, content: Buffer.alloc(fileLimit, 65) });
  for (const patch of [{ filename: '../private.txt' }, { filename: 'evil.html' }, { filename: 'bad\r\nheader.txt' }, { type: 'text/html' }, { content: Buffer.alloc(0) }, { content: Buffer.alloc(fileLimit + 1) }, { content: Buffer.from([0xff, 0xfe]) }, { content: Buffer.from('binary\0content') }, { content: Buffer.from('<script>alert(1)</script>') }, { content: Buffer.from('#!/bin/sh\nrm') }, { content: Buffer.from('MZ\x01exe') }, { content: Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') }]) await assert.rejects(validateFile({ ...safe, ...patch }));
});
test('Resend adapter uses server credentials, stable key, Resolve sender and opaque Reply-To', async () => {
  const saved = { ...process.env };
  process.env.RESEND_API_KEY = 'synthetic-only'; process.env.EMAIL_FROM = 'Previous name <support@example.invalid>';
  try {
    const mail = { to: 'customer@example.invalid', subject: 'Resolve: help', text: 'Public only', idempotencyKey: randomUUID(), replyTo: 'reply+' + 'a'.repeat(48) + '@mail.example.invalid', signal: AbortSignal.timeout(1000) };
    await sendProviderMail(mail, async (url, options) => {
      assert.equal(url, 'https://api.resend.com/emails');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers['Idempotency-Key'], mail.idempotencyKey);
      assert.equal(options.headers.Authorization, 'Bearer synthetic-only');
      const body = JSON.parse(options.body);
      assert.equal(body.from, 'Neander Customer Help Desk <support@example.invalid>'); assert.equal(body.reply_to, mail.replyTo);
      assert.equal(body.text, 'Public only'); assert.ok(!body.cc); assert.ok(!body.attachments);
      assert.ok(!Object.hasOwn(body, 'html'), 'Previously snapshotted text-only payload remains text-only');
      return Response.json({ id: randomUUID() });
    });
    await assert.rejects(sendProviderMail(mail, async () => Response.json({}, { status: 429 })));
    await assert.rejects(sendProviderMail(mail, async () => Response.json({})));
  } finally { process.env = saved; }
});
test('new Resolve email payloads retain plain text and include escaped HTML with the same action URLs', async () => {
  const saved = { ...process.env };
  process.env.RESEND_API_KEY = 'synthetic-only';
  process.env.EMAIL_FROM = 'support@example.invalid';
  try {
    const resetUrl = 'https://resolve.example.invalid/reset#token=fictional';
    const conversation = 'https://resolve.example.invalid/tickets/fictional';
    const attachment = 'https://resolve.example.invalid/api/files/fictional';
    const workspace = 'w'.repeat(63), company = { name: 'Cedar & Co', logo: null };
    const reply = 'Hi Avery,\n\nCafé & Tokyo <review>.\n\n  Jordan';
    const reset = passwordResetMail(company, workspace, resetUrl);
    const ticket = ticketReplyMail(company, 'R&D <review>', reply, conversation, [{ name: 'Notes.txt', url: attachment }]);
    assert.equal(reset.text, 'A password reset was requested for your account in the help desk of Cedar & Co (workspace ' + workspace +
      '). This link expires in 30 minutes and can be used once.\n\n' + resetUrl + '\n\nIf you did not request this, ignore this email.');
    assert.equal(ticket.text, reply + '\n\nFiles and conversation (sign in required): ' + conversation + '\nNotes.txt: ' + attachment);
    assert.ok(ticket.html.includes('Café &amp; Tokyo &lt;review&gt;.<br><br>  Jordan'));
    assert.ok(ticket.html.includes('R&amp;D &lt;review&gt;'));
    assert.ok(!ticket.html.includes('<review>'));
    for (const [mail, urls] of [[reset, [resetUrl]], [ticket, [conversation, attachment]]]) {
      await sendProviderMail({ ...mail, to: 'customer@example.invalid', idempotencyKey: randomUUID(), signal: AbortSignal.timeout(1000) }, async (_url, options) => {
        const payload = JSON.parse(options.body);
        assert.deepEqual(payload.to, ['customer@example.invalid']);
        assert.equal(payload.subject, mail.subject);
        assert.equal(payload.text, mail.text);
        assert.equal(payload.html, mail.html);
        for (const url of urls) {
          assert.ok(payload.text.includes(url));
          assert.ok(payload.html.includes('href="' + url + '"'));
        }
        return Response.json({ id: randomUUID() });
      });
    }
  } finally { process.env = saved; }
});
test('received-email adapter retrieves trusted auth and bounded files without forwarding credentials to CDN', async t => {
  const saved = process.env.RESEND_API_KEY; process.env.RESEND_API_KEY = 'synthetic-only';
  const id = randomUUID(), attachment = randomUUID(), otherId = randomUUID();
  const content = Buffer.from('Synthetic attachment for R-041 verification\n');
  assert.equal(content.length, 44);
  const input = { id, from: 'customer@example.invalid', to: ['support@mail.example.invalid'], subject: 'Help', text: 'Plain request', headers: { 'Auto-Submitted': 'no' }, authentication: { dmarc: 'pass' }, attachments: [{ id: attachment, filename: 'log.txt', size: content.length, content_type: 'text/plain' }] };
  let location = `https://inbound-cdn.resend.com/${id}/attachments/${attachment}?signature=synthetic`;
  let downloads = 0;
  const request = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.signal.aborted, false);
    if (String(url).startsWith('https://api.resend.com/')) {
      assert.equal(options.headers.Authorization, 'Bearer synthetic-only');
      return Response.json(String(url).endsWith(attachment) ? { download_url: location } : input);
    }
    downloads++;
    assert.equal(String(url), location); assert.equal(options.headers, undefined);
    return new Response(content);
  };
  try {
    for (const [name, base] of [['confirmed', `https://cdn.resend.app/receiving/${id}/attachments/${attachment}`], ['legacy', `https://inbound-cdn.resend.com/${id}/attachments/${attachment}`]]) {
      await t.test(`${name} host/path imports identical bytes without CDN credentials`, async () => {
        location = `${base}?signature=synthetic`;
        const before = downloads, mail = await retrieveReceived(id, request);
        assert.equal(downloads, before + 1);
        assert.deepEqual(mail.lost, []);
        assert.equal(mail.authentication.dmarc, 'pass'); assert.equal(mail.headers['auto-submitted'], 'no');
        assert.equal(mail.files.length, 1);
        assert.deepEqual(mail.files[0].content, content);
      });
    }
    const invalidLocations = [
      ['unexpected host', `https://example.invalid/receiving/${id}/attachments/${attachment}`],
      ['lookalike host suffix', `https://cdn.resend.app.example.invalid/receiving/${id}/attachments/${attachment}`],
      ['lookalike host prefix', `https://fake-cdn.resend.app/receiving/${id}/attachments/${attachment}`],
      ['lookalike legacy host', `https://inbound-cdn.resend.com.example.invalid/${id}/attachments/${attachment}`],
      ['confirmed host with legacy path', `https://cdn.resend.app/${id}/attachments/${attachment}`],
      ['legacy host with confirmed path', `https://inbound-cdn.resend.com/receiving/${id}/attachments/${attachment}`],
      ['local HTTP', 'http://127.0.0.1/internal'],
    ];
    for (const [name, host, prefix] of [['confirmed', 'cdn.resend.app', '/receiving'], ['legacy', 'inbound-cdn.resend.com', '']]) {
      invalidLocations.push(
        [`${name} mismatched message ID`, `https://${host}${prefix}/${otherId}/attachments/${attachment}`],
        [`${name} mismatched attachment ID`, `https://${host}${prefix}/${id}/attachments/${otherId}`],
        [`${name} HTTP`, `http://${host}${prefix}/${id}/attachments/${attachment}`],
        [`${name} credentials`, `https://synthetic:synthetic@${host}${prefix}/${id}/attachments/${attachment}`],
        [`${name} nondefault port`, `https://${host}:444${prefix}/${id}/attachments/${attachment}`],
        [`${name} extra path`, `https://${host}${prefix}/${id}/attachments/${attachment}/extra`],
      );
    }
    for (const [name, invalidLocation] of invalidLocations) {
      await t.test(`${name} rejected before download`, async () => {
        location = invalidLocation;
        const before = downloads, mail = await retrieveReceived(id, request);
        assert.deepEqual(mail.lost, ['log.txt']);
        assert.equal(mail.files.length, 0);
        assert.equal(downloads, before);
      });
    }
    location = `https://cdn.resend.app/receiving/${id}/attachments/${attachment}?signature=synthetic`;
    input.attachments[0].content_type = 'text/html';
    assert.deepEqual((await retrieveReceived(id, request)).lost, ['log.txt']);
    input.text = 'x'.repeat(20001);
    const long = await retrieveReceived(id, request);
    assert.equal(long.shortened, true); assert.equal(long.text.length, 20000);
  } finally { if (saved === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved; }
});

test('PDF and images require full structural decoding; preserve originals and reject mismatches/truncation', async () => {
  for (const file of attachmentFixtures) {
    const original = Buffer.from(file.content);
    assert.equal((await validateFile(file)).length, 64);
    assert.deepEqual(file.content, original);
    if (file.type === 'text/plain') continue;
    for (const content of [file.content.subarray(0, 8), file.content.subarray(0, -12), Buffer.concat([file.content, Buffer.from('garbage')]), Buffer.from('not a document')]) await assert.rejects(validateFile({ ...file, content }), error => error.status === 415);
    for (const other of attachmentFixtures.filter(other => other.type !== file.type)) await assert.rejects(validateFile({ ...file, content: other.content }), error => error.status === 415);
    await assert.rejects(validateFile({ ...file, type: 'application/octet-stream' }), error => error.status === 415);
  }
  const png = attachmentFixtures[3], corrupted = Buffer.from(png.content); corrupted[45] ^= 1;
  await assert.rejects(validateFile({ ...png, content: corrupted }), error => error.status === 415);
  const oversized = Buffer.from(png.content);
  oversized.writeUInt32BE(4000001, 16); oversized.writeUInt32BE(1, 20);
  oversized.writeUInt32BE(crc32(oversized.subarray(12, 29)), 29);
  await assert.rejects(validateFile({ ...png, content: oversized }), error => error.status === 415);
  const pdf = attachmentFixtures[1];
  await assert.rejects(validateFile({ ...pdf, content: Buffer.from(pdf.content.toString().replace('startxref\n', 'startxref\n9')) }), error => error.status === 415);
  for (const [filename, type] of [['evil.svg', 'image/svg+xml'], ['image.gif', 'image/gif'], ['archive.zip', 'application/zip']]) await assert.rejects(validateFile({ filename, type, content: png.content }), error => error.status === 415);
});

test('inbound adapter imports each format exactly and names the files it could not keep', async () => {
  const saved = process.env.RESEND_API_KEY; process.env.RESEND_API_KEY = 'synthetic-only';
  try {
    for (const file of attachmentFixtures) {
      const id = randomUUID(), attachment = randomUUID();
      const item = { id: attachment, filename: file.filename, content_type: file.type, size: file.content.length };
      let bytes = file.content;
      const request = async url => String(url).startsWith('https://cdn.resend.app/') ? new Response(bytes) : Response.json(String(url).endsWith(attachment) ? { download_url: `https://cdn.resend.app/receiving/${id}/attachments/${attachment}` } : { id, from: 'customer@example.invalid', to: ['support@example.invalid'], text: 'A request', attachments: [item] });
      const imported = await retrieveReceived(id, request);
      assert.deepEqual(imported.lost, []); assert.deepEqual(imported.files[0].content, file.content);
      for (const bad of [...(file.type === 'text/plain' ? [] : [Buffer.from('unsupported')]), attachmentFixtures.find(other => other.type !== file.type).content]) {
        bytes = bad; item.size = bytes.length;
        const mail = await retrieveReceived(id, request); assert.equal(mail.files.length, 0); assert.deepEqual(mail.lost, [file.filename]);
      }
      bytes = file.content; item.size = bytes.length + 1;
      assert.deepEqual((await retrieveReceived(id, request)).lost, [file.filename]);
      item.size = bytes.length; item.content_type = 'image/gif';
      assert.deepEqual((await retrieveReceived(id, request)).lost, [file.filename]);
    }
  } finally { if (saved === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved; }
});
