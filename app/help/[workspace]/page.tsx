import Form from 'next/form';
import Link from 'next/link';
import { Search, SearchX } from 'lucide-react';
import { PageHeading } from '@/components/house/app-shell';
import { Button } from '@/components/ui/button';
import { Empty } from '@/components/ui/display';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { helpData } from '../../../lib/knowledge.ts';
import { handlePageError, sessionToken } from '../../ui';
import { HelpFrame } from '../help-frame';

export default async function HelpPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ q?: string; category?: string; page?: string }> }) {
  const { workspace } = await params, search = await searchParams;
  const data = await helpData(await sessionToken(), workspace, { query: search.q, category: search.category, page: search.page }).catch(handlePageError);
  const href = (page: number) => `/help/${workspace}?${new URLSearchParams({ q: data.query, category: data.category || '', page: String(page) })}`;
  const last = Math.max(1, Math.ceil(data.total / 25)), narrowed = Boolean(data.query || data.category);
  return <HelpFrame user={data.user} business={data.business}>
    <PageHeading title="How can we help?" description={`Answers from ${data.business.name}.`}>{data.user && data.user.role !== 'customer' && <Button variant="secondary" asChild><Link href="/manage/knowledge">Manage articles</Link></Button>}</PageHeading>
    <Form action={`/help/${workspace}`} scroll={false} role="search" className="mb-4 flex flex-wrap items-center gap-2">
      <label className="relative min-w-0 flex-1 basis-60"><span className="sr-only">Search help</span><Search aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground" /><Input name="q" defaultValue={data.query} maxLength={200} placeholder="Search articles" className="ps-9" /></label>
      <label className="max-sm:flex-1"><span className="sr-only">Help category</span><Select name="category" defaultValue={data.category || ''} className="sm:w-52" options={[{ value: '', label: 'All categories' }, ...data.categories.map(category => ({ value: category.id, label: category.name }))]} /></label>
      <Button className="max-md:h-11">Search articles</Button></Form>
    <section data-panel="" aria-labelledby="articles-heading" className="overflow-clip"><h2 id="articles-heading" className="sr-only">Help articles</h2>
      {data.articles.length ? <ul className="divide-y divide-edge">{data.articles.map(article => <li key={article.id} className="help-result relative px-6 py-4 transition-colors hover:bg-[var(--sidebar)] max-sm:px-4"><h3><Link data-row-link="" href={`/help/${workspace}/${article.id}`}>{article.title}</Link></h3><p className="line-clamp-2 text-muted-foreground">{article.body.slice(0, 180)}</p><p className="mt-1 text-xs text-muted-foreground">{data.categories.find(category => category.id === article.category_id)?.name}</p></li>)}</ul>
        : <Empty icon={SearchX} title={narrowed ? 'No matching articles' : 'No articles yet'} action={narrowed && <Button variant="secondary" asChild><Link href={`/help/${workspace}`}>Clear search</Link></Button>}>{narrowed ? 'Try other words or another category.' : 'Published articles appear here.'}</Empty>}</section>
    <nav aria-label="Help pages" className="mt-4 flex min-h-9 items-center justify-between gap-3 text-muted-foreground"><p>{data.total} {data.total === 1 ? 'article' : 'articles'}</p>{last > 1 && <div className="flex items-center gap-2"><span className="me-2">Page {data.page} of {last}</span>
      {([['Previous', data.page - 1], ['Next', data.page + 1]] as const).map(([label, page]) => page >= 1 && page <= last ? <Button key={label} variant="secondary" asChild><Link href={href(page)}>{label}</Link></Button> : <Button key={label} type="button" variant="secondary" disabled>{label}</Button>)}</div>}</nav>
  </HelpFrame>;
}
