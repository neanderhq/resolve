import Link from 'next/link';
import { knowledgeEditorData } from '../../../lib/knowledge.ts';
import { ActionForm } from '../../forms';
import { KnowledgeEditor } from '../../knowledge-editor';
import { Shell, handlePageError, sessionToken } from '../../ui';

export default async function KnowledgePage() {
  const data = await knowledgeEditorData(await sessionToken()).catch(handlePageError);
  const { user, categories, owners, articles } = data;
  return <Shell user={user} active="knowledge"><div className="page-heading"><div><p className="eyebrow">Shared knowledge</p><h1>Knowledge base</h1><p className="muted">Write clearly. Review together. Publish deliberately.</p></div><Link href={`/help/${user.slug}`}>Open help centre ↗</Link></div>
    <div className="knowledge-sections">
    <section className="panel"><h2>Categories</h2><p>{categories.map(category => category.name).join(' · ') || 'Create a category to start.'}</p><ActionForm operation="knowledge-category" className="inline-form"><input type="hidden" name="actor_id" value={user.id} /><label>Category name<input name="name" maxLength={100} required /></label><button className="secondary">Add category</button></ActionForm></section>
    <section className="panel"><h2>Articles</h2><p className="muted">Latest 100 edits. Every article remains reachable through its saved editor link.</p>{articles.length ? <ul>{articles.map(article => <li key={article.id}><Link href={`/manage/knowledge/${article.id}`}>{article.title}</Link> · {article.status} · {article.visibility} · revision {article.version}</li>)}</ul> : <p>No articles yet.</p>}</section>
    <section className="panel"><h2>New article</h2><KnowledgeEditor actorId={user.id} categories={categories} owners={owners} publish={['admin', 'manager'].includes(user.role)} /></section>
    </div>
  </Shell>;
}
