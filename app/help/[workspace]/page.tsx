import Link from 'next/link';
import { helpData } from '../../../lib/knowledge.ts';
import { handlePageError, sessionToken } from '../../ui';
import { HelpFrame } from '../help-frame';

export default async function HelpPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ q?: string; category?: string; page?: string }> }) {
  const { workspace } = await params, search = await searchParams;
  const data = await helpData(await sessionToken(), workspace, { query: search.q, category: search.category, page: search.page }).catch(handlePageError);
  const href = (page: number) => `/help/${workspace}?${new URLSearchParams({ q: data.query, category: data.category || '', page: String(page) })}`;
  return <HelpFrame user={data.user} business={data.business}><div className="page-heading"><div><p className="eyebrow">{data.business.name}</p><h1>How can we help?</h1><p className="muted">Answers available to you, all in one place.</p></div>{data.user && data.user.role !== 'customer' && <Link href="/manage/knowledge">Manage articles ↗</Link>}</div>
    <section className="panel"><form method="get" className="help-search-form" role="search"><label>Search help<input name="q" defaultValue={data.query} maxLength={200} /></label><label>Help category<select name="category" defaultValue={data.category || ''}><option value="">All categories</option>{data.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><button className="primary">Search articles</button></form></section>
    <section className="panel"><h2>Help articles</h2><p className="muted">{data.total} matching articles</p>{!data.articles.length && <p>No matching articles available.</p>}{data.articles.map(article => <article key={article.id} className="help-result"><h3><Link href={`/help/${workspace}/${article.id}`}>{article.title}</Link></h3><p>{article.body.slice(0, 180)}</p><small>{data.categories.find(category => category.id === article.category_id)?.name}</small></article>)}<nav className="pagination" aria-label="Help pages">{data.page > 1 && <Link href={href(data.page - 1)}>← Previous</Link>}<span>Page {data.page}</span>{data.page * 25 < data.total && <Link href={href(data.page + 1)}>Next →</Link>}</nav></section>
  </HelpFrame>;
}
