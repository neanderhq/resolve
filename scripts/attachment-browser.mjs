import { unfold } from './page-actions.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { attachmentFixtures } from '../tests/attachment-fixtures.mjs';
import { database } from '../lib/db.ts';

export async function browserAttachments({ browser, fixture, origin }) {
  await database().query('DELETE FROM rate_limits');
  const contexts = await Promise.all(Array.from({ length: 4 }, () => browser.newContext()));
  const [customer, admin, foreign, anonymous] = await Promise.all(contexts.map(context => context.newPage()));
  const errors = [];
  const publicFiles = 'Public (customer-visible)', staffFiles = 'Staff only';
  for (const page of [customer, admin, foreign, anonymous]) page.on('pageerror', error => errors.push(error.message));
  const login = async (page, key) => {
    await page.goto(origin + '/login');
    await page.getByLabel('Business workspace').fill(fixture.users[key].workspace);
    await page.getByLabel('Email address').fill(fixture.users[key].email);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await Promise.all([page.waitForURL(origin + '/'), page.getByRole('button', { name: 'Sign in', exact: true }).click()]);
  };
  const action = async (page, key, operation, form) => {
    const response = await page.request.post(origin + '/api/actions/' + operation, { headers: { origin }, form: { actor_id: fixture.users[key].id, ...form } });
    assert.equal(response.status(), 200); return response.json();
  };
  const upload = async (page, file, expected = 200) => {
    const details = page.locator('details').filter({ has: page.getByText('Attach a file to this message', { exact: true }) }).last();
    const audience = page === admin ? staffFiles : publicFiles;
    await details.locator('summary').getByText(audience, { exact: true }).waitFor();
    await details.locator('summary').press('Enter');
    assert.match(await details.getByLabel('Attachment', { exact: true }).getAttribute('accept'), /application\/pdf/);
    await details.getByLabel('Attachment', { exact: true }).setInputFiles({ name: file.filename, mimeType: file.type, buffer: file.content });
    const pending = page.waitForResponse(response => new URL(response.url()).pathname === '/api/files' && response.request().method() === 'POST');
    await details.getByRole('button', { name: 'Upload file', exact: true }).click();
    const response = await pending;
    assert.equal(response.status(), expected, `Attachment upload (${file.type}, ${file.content.length} bytes): expected ${expected}, received ${response.status()}`);
    const result = await response.json();
    if (expected === 200) {
      const link = page.getByRole('group', { name: `Attachments · ${audience}`, exact: true }).getByRole('link', { name: `Download ${file.filename}`, exact: true });
      await link.waitFor(); assert.equal(await link.getAttribute('href'), `/api/files/${result.id}`); await page.reload();
    }
    else await details.getByRole('alert').waitFor();
    return result.id;
  };
  const download = async (page, id, file, expected = 200) => {
    const response = await page.request.get(origin + '/api/files/' + id);
    assert.equal(response.status(), expected);
    if (expected !== 200) return;
    assert.deepEqual(await response.body(), file.content);
    assert.equal(response.headers()['content-disposition'], `attachment; filename="${file.filename}"`);
    assert.equal(response.headers()['content-type'], file.type === 'text/plain' ? 'text/plain; charset=utf-8' : file.type);
    assert.equal(response.headers()['x-content-type-options'], 'nosniff');
    assert.equal(response.headers()['cache-control'], 'private, no-store');
    assert.match(response.headers()['content-security-policy'], /sandbox/);
    const policy = response.headers()['content-security-policy'].split(';').map(directive => directive.trim());
    for (const directive of ["default-src 'none'", 'sandbox', "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"]) {
      assert.ok(policy.includes(directive), `Download CSP missing ${directive}`);
    }
  };
  try {
    await login(customer, 'customer'); await login(admin, 'admin'); await login(foreign, 'otherCustomer');
    // Files chosen in the new-ticket form belong to its first message. One that is refused is named, and the ticket stays.
    await customer.goto(origin + '/tickets/new');
    await customer.getByLabel('Subject', { exact: true }).fill('Files with the ticket ' + randomUUID());
    await customer.getByLabel('Tell us more', { exact: true }).fill('Both files belong to this message.');
    const [chosen] = attachmentFixtures, picker = customer.getByLabel('Files (optional)', { exact: true });
    await picker.setInputFiles([{ name: chosen.filename, mimeType: chosen.type, buffer: chosen.content }, { name: 'too-large.txt', mimeType: 'text/plain', buffer: Buffer.alloc(10485761, 97) }]);
    await customer.getByRole('alert').filter({ hasText: 'too-large.txt is larger than 10 MB.' }).waitFor();
    await picker.setInputFiles([{ name: 'not-a-picture.png', mimeType: 'image/png', buffer: Buffer.from('plain words') }]);
    await customer.getByText('This file is damaged, or it is not a real PDF, JPEG or PNG.', { exact: true }).waitFor();
    // Nothing is sent while a file has a problem.
    await customer.getByRole('button', { name: 'Create ticket', exact: true }).click();
    assert.equal(new URL(customer.url()).pathname, '/tickets/new');
    await customer.getByRole('button', { name: 'Remove not-a-picture.png', exact: true }).click();
    await customer.getByRole('button', { name: 'Create ticket', exact: true }).click();
    await customer.waitForURL(/\/tickets\/[a-f0-9-]{36}$/);
    const kept = customer.getByRole('link', { name: /^Download / }); assert.equal(await kept.count(), 1);
    await download(customer, (await kept.getAttribute('href')).split('/').pop(), chosen);
    const created = await action(customer, 'customer', 'create-ticket', { subject: 'Attachment browser ' + randomUUID(), body: 'Original byte regression' });
    const ticketUrl = origin + created.redirect, ticket = created.redirect.split('/').pop();
    await customer.goto(ticketUrl);
    for (const file of attachmentFixtures) {
      const id = await upload(customer, file);
      await download(customer, id, file); await download(admin, id, file);
      await download(foreign, id, file, 404); await download(anonymous, id, file, 401);
    }
    const pdf = attachmentFixtures[1];
    for (const file of [{ ...pdf, content: attachmentFixtures[3].content }, { ...pdf, content: pdf.content.subarray(0, -10) }]) {
      await upload(customer, file, 415); await customer.reload();
    }
    // The screen refuses other kinds before sending them, and the server refuses them on its own.
    const later = customer.locator('details').filter({ has: customer.getByText('Attach a file to this message', { exact: true }) }).last();
    await later.locator('summary').click();
    await later.getByLabel('Attachment', { exact: true }).setInputFiles({ name: 'unsupported.svg', mimeType: 'image/svg+xml', buffer: pdf.content });
    await later.getByRole('button', { name: 'Upload file', exact: true }).click();
    await later.getByRole('alert').getByText('unsupported.svg is not a TXT, PDF, JPEG or PNG file.', { exact: true }).waitFor();
    const message = await later.locator('input[name="message"]').inputValue();
    const direct = await customer.request.post(origin + '/api/files', { headers: { origin }, multipart: { ticket, message, id: randomUUID(), file: { name: 'unsupported.svg', mimeType: 'image/svg+xml', buffer: pdf.content } } });
    assert.equal(direct.status(), 415);
    await customer.reload();
    assert.equal((await database().query('SELECT count(*)::int count FROM attachments WHERE ticket_id=$1', [ticket])).rows[0].count, 4);
    await admin.goto(ticketUrl);
    await unfold(admin.getByText('Add a private note', { exact: true }));
    await admin.getByLabel('Private note', { exact: true }).fill('Private attachment browser');
    await admin.getByRole('button', { name: 'Save private note', exact: true }).click();
    await admin.locator('article.message').getByText('Private attachment browser', { exact: true }).waitFor();
    for (const file of attachmentFixtures) {
      const id = await upload(admin, file);
      await download(admin, id, file); await download(customer, id, file, 404);
      await download(foreign, id, file, 404); await download(anonymous, id, file, 401);
    }
    await customer.reload();
    assert.equal(await customer.getByText('Private attachment browser', { exact: true }).count(), 0);
    assert.equal(await customer.locator('a[href^="/api/files/"]').count(), 4);
    await admin.setViewportSize({ width: 360, height: 800 });
    for (const [audience, label, send, filename] of [
      [publicFiles, 'Public reply', 'Send public reply', 'reply-draft.txt'],
      [staffFiles, 'Private note', 'Save private note', 'note-draft.txt'],
    ]) {
      const privateNote = audience === staffFiles, file = { ...chosen, filename }, body = `Draft with ${filename}`;
      const openNote = async () => { if (privateNote) await unfold(admin.getByText('Add a private note', { exact: true })); };
      await openNote();
      const editor = admin.getByRole('textbox', { name: label, exact: true }), group = admin.getByRole('group', { name: audience, exact: true });
      await editor.fill(body);
      const chooser = admin.waitForEvent('filechooser');
      await group.getByRole('button', { name: 'Attach files', exact: true }).press('Enter');
      await (await chooser).setFiles({ name: filename, mimeType: file.type, buffer: file.content });
      const selected = group.locator('[data-added-file="ready"]').getByText(filename, { exact: true });
      await selected.waitFor();
      await admin.reload(); await openNote();
      await selected.waitFor(); assert.equal(await editor.inputValue(), body);
      assert.ok(await group.evaluate(element => element.scrollWidth <= element.clientWidth));
      await admin.getByRole('button', { name: send, exact: true }).click();
      const posted = admin.locator('article.message').filter({ has: admin.getByText(body, { exact: true }) });
      const downloads = posted.getByRole('group', { name: `Attachments · ${audience}`, exact: true });
      const link = downloads.getByRole('link', { name: `Download ${filename}`, exact: true });
      await link.waitFor();
      assert.ok(await posted.evaluate(element => element.scrollWidth <= element.clientWidth));
      const id = (await link.getAttribute('href')).split('/').pop();
      await download(admin, id, file); await download(customer, id, file, privateNote ? 404 : 200);
      await customer.reload();
      assert.equal(await customer.getByRole('link', { name: `Download ${filename}`, exact: true }).count(), privateNote ? 0 : 1);
    }
    assert.deepEqual(errors, []);
    console.log('PASS: built-app TXT/PDF/JPEG/PNG UI uploads, exact download bytes/disposition/type, malformed/mismatched/unsupported rejection, signed-out/foreign/private-note denials.');
  } finally { await Promise.all(contexts.map(context => context.close())); }
}
