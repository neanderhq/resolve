import { AppError, choice, text } from './security.ts';

export const articleVisibilities = ['public', 'customer', 'staff'] as const;
export const articleStatuses = ['draft', 'review', 'published', 'archived'] as const;
export function articleFields(input: Record<string, unknown>) {
  return { title: text(input.title, 'Title', 200), body: text(input.body, 'Article', 20000), visibility: choice(input.visibility, articleVisibilities), status: choice(input.status, articleStatuses) };
}
export function articleVersion(value: unknown, current: number) {
  if (!/^\d+$/.test(String(value)) || Number(value) !== current) throw new AppError('This article changed. Reload before saving.', 409);
}
export function satisfactionAnswer(input: Record<string, unknown>) {
  if (!/^[1-5]$/.test(String(input.rating))) throw new AppError('Choose a rating from 1 to 5.');
  return { rating: Number(input.rating), comment: text(input.comment ?? '', 'Comment', 2000, 0) };
}
