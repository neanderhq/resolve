import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

export async function verifyActionSave(page, operation) {
  const ticket = operation === 'create-ticket';
  const button = page.getByRole('button', { name: ticket ? 'Create ticket ↗' : 'Save article', exact: true });
  const form = page.locator('form').filter({ has: button });
  const title = form.locator(ticket ? '[name=subject]' : '[name=title]');
  const body = form.locator('[name=body]');
  const originalTitle = await title.inputValue(), originalBody = await body.inputValue();
  const viewport = page.viewportSize();
  const endpoint = new URL(`/api/actions/${operation}`, page.url()).href;
  const destination = ticket ? /\/tickets\/[a-f0-9-]{36}$/ : /\/manage\/knowledge\/[a-f0-9-]{36}$/;
  const posts = [];
  function record(request) {
    if (request.method() === 'POST' && request.url() === endpoint) posts.push(request);
  }
  async function repeat() {
    await expect(button).toBeDisabled();
    await title.press('Enter', { noWaitAfter: true });
    await form.evaluate(element => {
      element.querySelector('button.primary').click();
      element.requestSubmit();
    });
  }

  await page.setViewportSize({ width: 375, height: 800 });
  await page.route(endpoint, route => {
    const input = new URLSearchParams(route.request().postData());
    input.set(ticket ? 'subject' : 'title', '   ');
    return route.continue({ postData: input.toString() });
  }, { times: 1 });
  await button.click();
  await expect(form.getByRole('alert')).toContainText(ticket ? 'Subject must contain' : 'Title must contain');
  await expect(button).toBeEnabled();
  await expect(title).toHaveValue(originalTitle);
  await expect(body).toHaveValue(originalBody);

  const save = Promise.withResolvers(), navigation = Promise.withResolvers();
  page.on('request', record);
  await page.route(endpoint, async route => { await save.promise; await route.continue(); }, { times: 1 });
  await page.route(destination, async route => {
    await navigation.promise;
    await route.fulfill({ status: 204 });
  }, { times: 1 });
  try {
    await form.evaluate(element => {
      element.querySelector('button.primary').click();
      element.requestSubmit();
    });
    const status = form.getByRole('status');
    await expect(status).toHaveText('Saving…');
    await repeat();
    await form.evaluate(element => {
      window.addEventListener('keydown', () => {
        const button = element.querySelector('button.primary');
        const status = element.querySelector('[role=status]');
        window.loadingSnapshot = {
          disabled: button.matches(':disabled'),
          text: status.textContent,
          href: status.querySelector('a')?.getAttribute('href'),
          fits: status.getBoundingClientRect().right <= innerWidth,
        };
        button.click();
        element.requestSubmit();
      }, { once: true });
    });
    const opening = page.waitForRequest(request => request.isNavigationRequest() && destination.test(request.url()));
    save.resolve();
    const request = await opening;
    await page.keyboard.press('Enter');
    const interrupted = page.waitForResponse(response => response.request() === request);
    navigation.resolve();
    assert.equal((await interrupted).status(), 204);
    const loading = await page.evaluate(() => window.loadingSnapshot);
    assert.ok(loading.disabled);
    assert.match(loading.text, /Saved\. Loading…/);
    assert.equal(loading.href, new URL(request.url()).pathname);
    assert.ok(loading.fits);
    await expect(button).toBeDisabled();
    const link = status.getByRole('link', { name: 'Continue' });
    await Promise.all([page.waitForURL(request.url()), link.click()]);
    assert.equal(posts.length, 1);
    assert.equal(new URLSearchParams(posts[0].postData()).get(ticket ? 'subject' : 'title'), originalTitle);
  } finally {
    save.resolve(); navigation.resolve();
    page.off('request', record);
    if (viewport) await page.setViewportSize(viewport);
  }
}
