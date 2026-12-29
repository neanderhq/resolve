import Link from 'next/link';
import { BookOpen, FolderOpen, Plus } from 'lucide-react';
import { PageHeading } from '@/components/house/app-shell';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Empty, TableFrame, type Tone } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PageTabs } from '@/components/ui/page-tabs';
import { knowledgeEditorData } from '../../../lib/knowledge.ts';
import { ActionForm, SubmitButton } from '../../forms';
import { KnowledgeEditor } from '../../knowledge-editor';
import { words } from '../../status';
import { handlePageError, sessionToken } from '../../ui';

const tone: Record<string, Tone> = { published: 'success', review: 'warning' };
const audience: Record<string, string> = { public: 'Anyone', customer: 'Customers and staff', staff: 'Staff only' };
export default async function KnowledgePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { user, categories, owners, articles } = await knowledgeEditorData(await sessionToken()).catch(handlePageError);
  const { tab } = await searchParams;
  return <><PageHeading title="Knowledge base" description="Articles for the help centre. The latest 100 edits are listed."><Button variant="secondary" asChild><Link href={`/help/${user.slug}`}>Open help centre</Link></Button>
    <Modal drawer at="article" look="default" label="New article" icon={<Plus aria-hidden="true" />} title="New article" description={categories.length ? undefined : 'Add a category first. Every article belongs to one.'}><KnowledgeEditor actorId={user.id} categories={categories} owners={owners} publish={['admin', 'manager'].includes(user.role)} /></Modal></PageHeading>
    <PageTabs label="Knowledge base" initial={tab} tabs={[
      { value: 'articles', label: 'Articles', count: articles.length, content: <TableFrame label="Articles" after={!articles.length && <Empty icon={BookOpen} title="No articles yet">Write the answer to a question you get often.</Empty>}>
        <thead><tr><th>Article</th><th className="max-md:hidden">Category</th><th className="max-md:hidden">Visible to</th><th>Status</th></tr></thead>
        <tbody>{articles.map(article => <tr key={article.id} data-row=""><td><Link data-row-link="" href={`/manage/knowledge/${article.id}`}>{article.title}</Link><p className="text-xs text-muted-foreground">Revision {article.version}</p></td><td className="max-md:hidden">{categories.find(category => category.id === article.category_id)?.name}</td><td className="max-md:hidden">{audience[article.visibility]}</td><td><Badge tone={tone[article.status]}>{words(article.status)}</Badge></td></tr>)}</tbody></TableFrame> },
      { value: 'categories', label: 'Categories', count: categories.length, content: <><div className="mb-3 flex min-h-9 items-center justify-between gap-3"><p className="text-muted-foreground">Customers filter the help centre by category.</p>
        <Modal drawer at="category" look="secondary" label="Add category" icon={<Plus aria-hidden="true" />} title="Add a category"><ActionForm operation="knowledge-category" layout="window" actions={<SubmitButton pending="Adding…">Add category</SubmitButton>}><input type="hidden" name="actor_id" value={user.id} /><Field label="Category name"><Input name="name" maxLength={100} required /></Field></ActionForm></Modal></div>
        <TableFrame label="Categories" after={!categories.length && <Empty icon={FolderOpen} title="No categories yet">Every article belongs to a category.</Empty>}><thead><tr><th>Name</th><th className="text-end">Articles</th></tr></thead><tbody>{categories.map(category => <tr key={category.id}><td>{category.name}</td><td className="text-end tabular-nums">{articles.filter(article => article.category_id === category.id).length}</td></tr>)}</tbody></TableFrame></> },
    ]} /></>;
}
