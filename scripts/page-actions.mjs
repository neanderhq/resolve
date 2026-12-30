// What a person does with the shared controls, for the browser checks.
/** Opens a list and picks an option by its value or its label. */
export async function choose(list, wanted) {
  const page = list.page(), options = page.getByRole('option');
  await list.click();
  const option = typeof wanted === 'object' ? options.filter({ hasText: wanted.label }).first() : page.locator(`[role="option"][data-value="${wanted}"]`);
  await option.click();
  await options.first().waitFor({ state: 'detached' });
}
export const chosen = list => list.getAttribute('data-value');
/** Presses a button that saves, and waits until the answer is on screen. The page itself is never loaded again. */
export async function saved(page, button) {
  const document = await page.evaluateHandle(() => window.document);
  const [response] = await Promise.all([page.waitForResponse(reply => new URL(reply.url()).pathname.startsWith('/api/actions/') && reply.request().method() === 'POST'), button.click()]);
  await page.waitForFunction(() => !window.document.querySelector(':is(form, [data-saving])[aria-busy="true"]'));
  if (!await document.evaluate(before => before === window.document)) throw new Error('Saving loaded the whole page again.');
  return response;
}
/** Opens the menu at the end of a row and picks what it offers. The answer is on screen afterwards. */
export async function rowAction(row, name) {
  const page = row.page();
  // The last menu may still be fading out.
  await page.getByRole('menu').waitFor({ state: 'detached' });
  await row.getByRole('button', { name: /^Actions for/ }).click();
  return saved(page, page.getByRole('menuitem', { name, exact: true }));
}
/** The labels a list offers. */
export async function offered(list) {
  const options = list.page().getByRole('option');
  await list.click();
  await options.first().waitFor();
  const labels = await options.allTextContents();
  await list.page().keyboard.press('Escape');
  await options.first().waitFor({ state: 'detached' });
  return labels;
}
/** Opens a folded part of the page and leaves it alone when it is open already. */
export async function unfold(title) {
  if (!await title.evaluate(element => element.closest('details').open)) await title.click();
}
/** Sign out is the last entry of the person's own menu. */
export async function signOut(page) {
  await page.getByRole('button', { name: /^User menu/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
}
