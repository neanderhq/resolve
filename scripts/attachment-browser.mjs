import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { attachmentFixtures } from '../tests/attachment-fixtures.mjs';
import { database } from '../lib/db.ts';

export async function browserAttachments({ browser, fixture, origin }) {
  await database().query('DELETE FROM rate_limits');
  const contexts = await Promise.all(Array.from({ length: 4 }, () => browser.newContext()));
  const [customer, admin, foreign, anonymous] = await Promise.all(contexts.map(context => context.newPage()));
  const errors = [];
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
  const upload = async (page, file, expected = 200, number = 1, privateNote = false) => {
    const audience = privateNote ? 'Staff only' : 'Public (customer-visible)';
    const target = `Message #${number} · ${audience}`;
    const cue = page.getByRole('button', { name: `Attach a file to ${target}`, exact: true });
    await cue.click({ trial: true }); await cue.press('Enter');
    const message = page.locator('article.message').nth(number - 1);
    const details = message.locator('details[open]');
    await details.locator('summary').getByText(target, { exact: true }).waitFor();
    assert.ok(await details.locator('input[type=file]').evaluate(input => document.activeElement === input));
    assert.match(await details.getByLabel('Attachment', { exact: true }).getAttribute('accept'), /application\/pdf/);
    await details.getByLabel('Attachment', { exact: true }).setInputFiles({ name: file.filename, mimeType: file.type, buffer: file.content });
    const pending = page.waitForResponse(response => new URL(response.url()).pathname === '/api/files' && response.request().method() === 'POST');
    await details.getByRole('button', { name: 'Upload file', exact: true }).click();
    const response = await pending;
    assert.equal(response.status(), expected, `Attachment upload (${file.type}, ${file.content.length} bytes): expected ${expected}, received ${response.status()}`);
    const result = await response.json();
    if (expected === 200) {
      const link = message.getByRole('link', { name: `Download ${file.filename}`, exact: true });
      await link.waitFor();
      assert.equal(await link.getAttribute('href'), `/api/files/${result.id}`);
      await link.locator('..').getByText(audience, { exact: true }).waitFor();
    } else {
      await details.getByRole('alert').waitFor();
      assert.equal(await details.locator('input[type=file]').evaluate(input => input.files[0].name), file.filename);
    }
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
    const created = await action(customer, 'customer', 'create-ticket', { subject: 'Attachment browser ' + randomUUID(), body: 'Original byte regression' });
    const ticketUrl = origin + created.redirect, ticket = created.redirect.split('/').pop();
    await customer.goto(ticketUrl);
    for (const file of attachmentFixtures) {
      const id = await upload(customer, file);
      await download(customer, id, file); await download(admin, id, file);
      await download(foreign, id, file, 404); await download(anonymous, id, file, 401);
    }
    const pdf = attachmentFixtures[1];
    for (const file of [{ ...pdf, content: attachmentFixtures[3].content }, { ...pdf, content: pdf.content.subarray(0, -10) }, { ...pdf, filename: 'unsupported.svg', type: 'image/svg+xml' }]) {
      await upload(customer, file, 415); await customer.reload();
    }
    assert.equal((await database().query('SELECT count(*)::int count FROM attachments WHERE ticket_id=$1', [ticket])).rows[0].count, 4);
    await admin.goto(ticketUrl);
    await admin.getByText(/To attach a file, send a public reply first/).waitFor();
    await admin.getByText('Add a private note', { exact: true }).click();
    await admin.getByText(/To attach a file, save a private note first/).waitFor();
    await admin.getByLabel('Private note', { exact: true }).fill('Private attachment browser');
    await admin.getByRole('button', { name: 'Save private note', exact: true }).click();
    await admin.locator('article.message').getByText('Private attachment browser', { exact: true }).waitFor();
    const reply = admin.getByRole('textbox', { name: 'Public reply', exact: true });
    const note = admin.getByRole('textbox', { name: 'Private note', exact: true });
    await reply.fill('Public attachment browser');
    await admin.getByRole('button', { name: /Send public reply/ }).click();
    await admin.locator('article.message').getByText('Public attachment browser', { exact: true }).waitFor();
    await admin.getByText('Add a private note', { exact: true }).click();
    await reply.fill('Keep this public draft'); await note.fill('Keep this private draft');
    const checkDrafts = async () => {
      assert.equal(await reply.inputValue(), 'Keep this public draft');
      assert.equal(await note.inputValue(), 'Keep this private draft');
    };
    await admin.setViewportSize({ width: 375, height: 812 });
    const publicFile = { ...attachmentFixtures[0], filename: 'public-reply.txt' };
    const publicId = await upload(admin, publicFile, 200, 3);
    await checkDrafts(); await download(customer, publicId, publicFile);
    await upload(admin, { ...pdf, content: attachmentFixtures[3].content }, 415, 2, true);
    await checkDrafts();
    for (const file of attachmentFixtures) {
      const id = await upload(admin, file, 200, 2, true);
      await checkDrafts();
      await download(admin, id, file); await download(customer, id, file, 404);
      await download(foreign, id, file, 404); await download(anonymous, id, file, 401);
    }
    await customer.reload();
    assert.equal(await customer.getByText('Private attachment browser', { exact: true }).count(), 0);
    assert.equal(await customer.locator('a[href^="/api/files/"]').count(), 5);
    assert.equal(await customer.getByText('Staff only', { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS: built-app TXT/PDF/JPEG/PNG UI uploads, exact download bytes/disposition/type, malformed/mismatched/unsupported rejection, signed-out/foreign/private-note denials.');
  } finally { await Promise.all(contexts.map(context => context.close())); }
}
