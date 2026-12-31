import Link from 'next/link';
import { BookOpen, ChevronRight, FolderOpen, Plus } from 'lucide-react';
import { PageHeading } from '@/components/house/app-shell';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Empty, Person, TableFrame } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PageTabs } from '@/components/ui/page-tabs';
import { knowledgeEditorData } from '../../../lib/knowledge.ts';
import { articleStatuses } from '../../../lib/knowledge-rules.ts';
import { ArticleStatus, articleStatus } from '../../article-status';
import { FilterTable } from '../../filter-table';
import { ActionForm, SubmitButton } from '../../forms';
import { KnowledgeEditor } from '../../knowledge-editor';
import { DateLabel, handlePageError, sessionToken } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

const audience: Record<string, string> = { public: 'Anyone', customer: 'Customers and staff', staff: 'Staff only' };
export const metadata = titled('Knowledge base');
export default async function KnowledgePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { user, categories, owners, articles } = await knowledgeEditorData(await sessionToken()).catch(handlePageError);
  const { tab } = await searchParams;
  return <><PageHeading title="Knowledge base" description="Articles for the help centre. The latest 100 edits are listed."><Button variant="secondary" asChild><Link href={`/help/${user.slug}`}>Open help centre</Link></Button>
    <Modal drawer at="article" look="default" label="New article" icon={<Plus aria-hidden="true" />} title="New article" description={categories.length ? undefined : 'Add a category first. Every article belongs to one.'}><KnowledgeEditor actorId={user.id} categories={categories} owners={owners} publish={['admin', 'manager'].includes(user.role)} /></Modal></PageHeading>
    <PageTabs label="Knowledge base" initial={tab} tabs={[
      { value: 'articles', label: 'Articles', count: articles.length, content: <FilterTable label="Articles" search="Search articles" noun={['article', 'articles']} empty={<Empty icon={BookOpen} title="No articles yet">Write the answer to a question you get often.</Empty>}
        filters={[{ key: 'status', label: 'Status', any: 'All statuses', options: articleStatuses.map(value => ({ value, label: articleStatus(value) })) }, { key: 'category', label: 'Category', any: 'All categories', options: categories.map(category => ({ value: category.id, label: category.name })) }]}
        head={<tr><th>Article</th><th className="max-sm:hidden">Status</th><th className="max-md:hidden">Visible to</th><th className="max-lg:hidden">Owner</th><th className="max-lg:hidden">Updated</th><th className="w-12"><span className="sr-only">Open</span></th></tr>}
        rows={articles.map(article => { const owner = owners.find(person => person.id === article.owner_id); return { id: article.id, text: article.title, facets: { status: article.status, category: article.category_id }, row: <tr key={article.id} data-row="">
          <td className="w-full"><Link prefetch={false} data-row-link="" href={`/manage/knowledge/${article.id}`} className="[overflow-wrap:anywhere]">{article.title}</Link><p className="text-xs text-muted-foreground">{categories.find(category => category.id === article.category_id)?.name}</p><div className="mt-2 sm:hidden"><ArticleStatus status={article.status} /></div></td>
          <td className="max-sm:hidden"><ArticleStatus status={article.status} /></td><td className="whitespace-nowrap max-md:hidden">{audience[article.visibility]}</td><td className="max-lg:hidden">{owner ? <Person id={owner.id} name={owner.name} /> : <span className="text-muted-foreground">Nobody</span>}</td><td className="text-muted-foreground max-lg:hidden"><DateLabel date={article.updated_at} /></td><td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td></tr> }; })} /> },
      { value: 'categories', label: 'Categories', count: categories.length, content: <><div className="mb-3 flex min-h-9 items-center justify-between gap-3"><p className="text-muted-foreground">Customers filter the help centre by category.</p>
        <Modal drawer at="category" look="default" label="Add category" icon={<Plus aria-hidden="true" />} title="Add a category"><ActionForm operation="knowledge-category" layout="window" actions={<SubmitButton pending="Adding…">Add category</SubmitButton>}><input type="hidden" name="actor_id" value={user.id} /><Field label="Category name"><Input name="name" maxLength={100} required /></Field></ActionForm></Modal></div>
        <TableFrame label="Categories" after={!categories.length && <Empty icon={FolderOpen} title="No categories yet">Every article belongs to a category.</Empty>}><thead><tr><th>Name</th><th className="text-end">Articles</th></tr></thead><tbody>{categories.map(category => <tr key={category.id}><td>{category.name}</td><td className="text-end tabular-nums">{articles.filter(article => article.category_id === category.id).length}</td></tr>)}</tbody></TableFrame></> },
    ]} /></>;
}
