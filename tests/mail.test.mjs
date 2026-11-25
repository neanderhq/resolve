import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { validateFile, fileLimit } from '../lib/files.ts';
import { verifyWebhook, retrieveReceived } from '../lib/mail-inbound.ts';
import { sendProviderMail } from '../lib/mail-provider.ts';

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
test('bounded UTF-8 text files reject unsafe names, bytes, types, active markup and controls', () => {
  const safe = { filename: 'support-log.txt', type: 'text/plain', content: Buffer.from('Support log\nUser verified ✓\n') };
  assert.equal(validateFile(safe).length, 64);
  validateFile({ ...safe, content: Buffer.alloc(fileLimit, 65) });
  for (const patch of [{ filename: '../private.txt' }, { filename: 'evil.html' }, { filename: 'bad\r\nheader.txt' }, { type: 'text/html' }, { content: Buffer.alloc(0) }, { content: Buffer.alloc(fileLimit + 1) }, { content: Buffer.from([0xff, 0xfe]) }, { content: Buffer.from('binary\0content') }, { content: Buffer.from('<script>alert(1)</script>') }, { content: Buffer.from('#!/bin/sh\nrm') }, { content: Buffer.from('MZ\x01exe') }, { content: Buffer.from('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') }]) assert.throws(() => validateFile({ ...safe, ...patch }));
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
      assert.equal(body.from, 'Resolve <support@example.invalid>'); assert.equal(body.reply_to, mail.replyTo);
      assert.equal(body.text, 'Public only'); assert.ok(!body.cc); assert.ok(!body.attachments);
      return Response.json({ id: randomUUID() });
    });
    await assert.rejects(sendProviderMail(mail, async () => Response.json({}, { status: 429 })));
    await assert.rejects(sendProviderMail(mail, async () => Response.json({})));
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
        assert.equal(mail.issue, undefined);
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
        assert.match(mail.issue, /unsafe attachment/);
        assert.equal(mail.files.length, 0);
        assert.equal(downloads, before);
      });
    }
    location = `https://cdn.resend.app/receiving/${id}/attachments/${attachment}?signature=synthetic`;
    input.attachments[0].content_type = 'text/html';
    assert.match((await retrieveReceived(id, request)).issue, /unsafe attachment/);
    input.text = null;
    assert.match((await retrieveReceived(id, request)).issue, /Plain-text body missing/);
  } finally { if (saved === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved; }
});
