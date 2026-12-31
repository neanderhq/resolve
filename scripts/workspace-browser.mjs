import { choose, saved } from './page-actions.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { database } from '../lib/db.ts';

export async function browserWorkspace({ browser, fixture, origin }) {
  const context = await browser.newContext(), page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const marker = 'Workspace browser ' + randomUUID();
  async function login(key) {
    await page.goto(origin + '/login');
    await page.getByLabel('Business workspace').fill(fixture.users[key].workspace);
    await page.getByLabel('Email address').fill(fixture.users[key].email);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await page.getByRole('button', { name: 'Sign in', exact: false }).click();
    await page.waitForURL(origin + '/');
  }
  async function filter(extra = {}) {
    await page.goto(origin + '/?' + new URLSearchParams({ queue: 'all', category: marker, ...extra }));
    await page.getByRole('heading', { name: 'Tickets', exact: true }).waitFor();
  }
  async function create(channel) {
    await page.goto(origin + '/tickets/new');
    await choose(page.getByRole('combobox', { name: 'Customer', exact: true }), fixture.users.customer.id);
    await choose(page.getByRole('combobox', { name: 'Group', exact: true }), fixture.groups.cedar);
    await choose(page.getByRole('combobox', { name: 'Channel', exact: true }), channel);
    await page.getByLabel('Subject', { exact: true }).fill(marker + ' ' + channel);
    await page.getByLabel('Category', { exact: true }).fill(marker);
    await page.getByLabel('Product', { exact: true }).fill('Portal');
    await page.getByLabel('Tags (comma separated)', { exact: true }).fill('Setup, review');
    await page.getByLabel('Tell us more', { exact: true }).fill('Synthetic phone or walk-up contact.');
    await page.getByRole('button', { name: 'Create ticket', exact: false }).click();
    await page.waitForURL(/\/tickets\/[a-f0-9-]+$/);
    return new URL(page.url()).pathname.split('/').pop();
  }
  try {
    await login('admin');
    const phone = await create('phone'), walkUp = await create('walk_up');
    await page.getByRole('button', { name: 'Edit classification', exact: true }).click();
    await page.getByLabel('Product', { exact: true }).fill('Desktop');
    await saved(page, page.getByRole('button', { name: 'Save classification', exact: true }));
    await page.getByRole('button', { name: 'Edit classification', exact: true }).click();
    assert.equal(await page.getByLabel('Product', { exact: true }).inputValue(), 'Desktop');
    await filter();
    assert.equal(await page.locator('.ticket-row').count(), 2);
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await choose(page.getByRole('combobox', { name: 'Product', exact: true }), 'Portal');
    await page.waitForURL(/product=Portal/);
    await page.getByRole('button', { name: 'Tags: Any tag', exact: true }).click();
    for (const tag of ['review', 'setup']) await page.getByRole('menuitemcheckbox', { name: tag, exact: true }).click();
    await page.waitForURL(url => url.searchParams.get('tags') === 'review, setup');
    await page.keyboard.press('Escape');
    await choose(page.getByRole('combobox', { name: 'Channel', exact: true }), 'phone');
    await page.waitForURL(/channel=phone/);
    await page.keyboard.press('Escape');
    await choose(page.getByRole('combobox', { name: 'Sort by', exact: true }), 'priority_desc');
    await page.waitForURL(/sort=priority_desc/);
    await page.getByRole('button', { name: 'Remove filter Channel: Phone', exact: true }).waitFor();
    assert.equal(await page.locator('.ticket-row').count(), 1);
    assert.ok((await page.locator('.ticket-row').getAttribute('href')).endsWith(phone));
    await page.getByRole('button', { name: 'Save view', exact: true }).click();
    await page.getByLabel('View name', { exact: true }).fill(marker);
    await page.getByRole('dialog').getByRole('button', { name: 'Save view', exact: true }).click();
    await page.waitForURL(/\?view=/);
    const savedUrl = page.url();
    assert.equal(await page.locator('.ticket-row').count(), 1);
    // The column beside a ticket stays in view and scrolls inside. The end of it never moves the page.
    const wide = page.viewportSize(); await page.setViewportSize({ width: 1280, height: 520 });
    await page.goto(origin + '/tickets/' + phone);
    const panel = page.getByRole('complementary', { name: 'Ticket details', exact: true }), inside = panel.locator('[data-side-scroll]');
    await page.waitForFunction(() => document.querySelector('[data-side-scroll]')?.dataset.scrolls === 'true');
    const place = () => panel.evaluate(element => { const box = element.getBoundingClientRect(); return { top: Math.round(box.top), below: Math.round(innerHeight - box.bottom) }; });
    // The page comes in with a short motion; afterwards the panel ends 24 px above the bottom, and stays there.
    await page.waitForFunction(() => document.getAnimations().every(motion => motion.playState !== 'running' || motion.effect?.getTiming().iterations === Infinity));
    assert.equal((await place()).below, 24);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => { const box = document.querySelector('[data-side-panel]').getBoundingClientRect(); return Math.round(box.top) === 80 && Math.round(innerHeight - box.bottom) === 24; });
    assert.deepEqual(await place(), { top: 80, below: 24 });
    await inside.evaluate(element => { element.scrollTop = element.scrollHeight; });
    assert.ok(await inside.evaluate(element => element.scrollTop > 0 && getComputedStyle(element).overscrollBehaviorY === 'contain'));
    await page.setViewportSize({ width: 900, height: 700 });
    assert.equal(await inside.evaluate(element => getComputedStyle(element).overflowY), 'visible');
    await page.setViewportSize({ width: 1024, height: 700 });
    await page.goto(origin + '/');
    assert.ok(await page.locator('[data-table-scroll]').evaluate(element => element.scrollWidth <= element.clientWidth), 'The ticket table fits');
    await page.setViewportSize(wide);
    await page.getByRole('link', { name: marker, exact: true }).click();
    await page.waitForURL(savedUrl);
    await filter();
    await page.getByRole('checkbox', { name: 'Select all tickets on this page', exact: true }).check();
    const bar = page.getByRole('group', { name: 'Selected tickets', exact: true });
    await bar.getByText('2 tickets', { exact: true }).waitFor();
    await page.getByRole('columnheader', { name: '2 of 2 selected', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('columnheader', { name: '2 tickets', exact: true }).waitFor();
    await bar.waitFor({ state: 'hidden' });
    await page.getByRole('checkbox', { name: 'Select all tickets on this page', exact: true }).check();
    await bar.getByRole('button', { name: 'Update', exact: true }).click();
    // A click on the dimmed page closes the window, but never while it is saving.
    const window = page.getByRole('dialog');
    const settled = async target => { await target.waitFor(); await target.evaluate(element => Promise.all(element.getAnimations().map(motion => motion.finished))); };
    await settled(window);
    await page.mouse.click(20, 300);
    await window.waitFor({ state: 'detached' });
    await bar.getByRole('button', { name: 'Update', exact: true }).click();
    let answer; const held = new Promise(resolve => { answer = resolve; });
    await page.route(origin + '/api/actions/bulk-update', async route => { await held; await route.fulfill({ status: 409, json: { error: 'Held answer' } }); });
    await window.getByRole('button', { name: 'Apply to 2 tickets', exact: true }).click();
    await window.locator('form[aria-busy=true]').waitFor();
    await page.mouse.click(20, 300);
    assert.equal(await page.getByRole('alertdialog').count(), 0);
    answer();
    await window.getByText('Held answer', { exact: true }).waitFor();
    await page.unroute(origin + '/api/actions/bulk-update');
    await choose(page.getByRole('combobox', { name: 'New priority', exact: true }), 'urgent');
    await saved(page, page.getByRole('button', { name: 'Apply to 2 tickets', exact: true }));
    // On a phone a click beside the side menu closes only what is on top: first the user menu, then the side menu.
    const size = page.viewportSize(); await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole('button', { name: 'Open menu', exact: true }).click();
    const side = page.getByRole('dialog', { name: 'Workspace menu', exact: true });
    await side.getByRole('button', { name: /^User menu/ }).click();
    await settled(page.getByRole('menu'));
    await page.mouse.click(340, 400);
    await page.getByRole('menu').waitFor({ state: 'detached' });
    assert.equal(await side.count(), 1);
    await page.mouse.click(340, 400);
    await side.waitFor({ state: 'detached' });
    await page.setViewportSize(size);
    const updated = (await database().query('SELECT id,priority FROM tickets WHERE tenant_id=$1 AND id=ANY($2::uuid[])', [fixture.businesses.cedar, [phone, walkUp]])).rows;
    assert.equal(updated.length, 2); assert.ok(updated.every(ticket => ticket.priority === 'urgent'));
    await database().query(`INSERT INTO tickets(id,tenant_id,requester_id,group_id,subject,category)
      SELECT gen_random_uuid(),$1,$2,$3,$4 || ' page ' || sequence,$4 FROM generate_series(1,26) sequence`, [fixture.businesses.cedar, fixture.users.customer.id, fixture.groups.cedar, marker]);
    await filter({ sort: 'created_asc' });
    assert.equal(await page.locator('.ticket-row').count(), 25);
    const firstPage = await page.locator('.ticket-row').evaluateAll(elements => elements.map(element => element.getAttribute('href')));
    await page.getByRole('link', { name: 'Next', exact: true }).click();
    await page.waitForURL(/page=2/);
    assert.equal(await page.locator('.ticket-row').count(), 3);
    const secondPage = await page.locator('.ticket-row').evaluateAll(elements => elements.map(element => element.getAttribute('href')));
    assert.ok(secondPage.every(href => !firstPage.includes(href)));
    await page.getByRole('link', { name: 'Previous', exact: true }).click();
    await page.waitForURL(/page=1/);
    assert.deepEqual(await page.locator('.ticket-row').evaluateAll(elements => elements.map(element => element.getAttribute('href'))), firstPage);
    await login('manager');
    assert.equal((await page.goto(savedUrl)).status(), 404);
    await login('otherAdmin');
    await page.goto(origin + '/?' + new URLSearchParams({ queue: 'all', category: marker }));
    assert.equal(await page.locator('.ticket-row').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS: workspace phone/walk-up intake, classification, combined filters/sorting, private saved views, bulk priority and real pagination in Chromium.');
  } finally { await context.close(); }
}
