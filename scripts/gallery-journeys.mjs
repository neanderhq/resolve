import assert from 'node:assert/strict';
import { tickets } from './template-fixtures.mjs';

export async function openSetup(page, origin) {
  await page.goto(origin);
  await page.getByRole('link', { name: 'Set up Neander Customer Help Desk', exact: true }).press('Enter');
  await page.waitForURL(`${origin}/setup`);
  await page.getByRole('heading', { name: 'Set up your support workspace', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Send sign-in link', exact: true }).waitFor();
}

export async function openSetupClaim(page, origin) {
  await page.goto(`${origin}/setup?oobCode=visual-fixture`);
  await page.waitForURL(`${origin}/setup`);
  await page.getByLabel('Business name', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Create workspace', exact: true }).waitFor();
}

export const templateInbox = {
  path: '/', heading: 'Your inbox. A little clearer.', content: tickets[0].subject, file: 'cover.png',
};
export const templateViews = [
  { path: `/tickets/${tickets[0].id}`, heading: tickets[0].subject, content: tickets[0].body, file: 'conversation.png' },
  { path: '/manage/knowledge', heading: 'Knowledge base', content: 'Start with a clear support request', file: 'knowledge.png' },
  { path: '/reports', heading: 'Reports', content: 'Visible tickets', file: 'reports.png' },
];

export async function openTemplateView(page, origin, { path, heading, content }) {
  const response = await page.goto(origin + path);
  assert.equal(response.status(), 200, `Expected a successful page at ${path}`);
  assert.equal(page.url(), origin + path);
  await page.getByRole('heading', { name: heading, exact: true }).waitFor();
  await page.getByText(content, { exact: true }).first().waitFor();
}
