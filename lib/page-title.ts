import project from '../project.json' with { type: 'json' };

/** What the browser tab says: the page first, then whose place it is. The same words as in the side panel and the page's heading. */
export const tabTitle = (page: string, place: string = project.name) => page === place ? place : `${page} · ${place}`;
/** For a page's `metadata`. Every page has one: tests/page-title.test.mjs looks. */
export const titled = (page: string, place?: string) => ({ title: { absolute: tabTitle(page, place) } });
export const notFoundTitle = 'Page not found';
