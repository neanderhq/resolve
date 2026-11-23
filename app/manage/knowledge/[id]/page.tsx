import Link from 'next/link';
import { knowledgeEditorData } from '../../../../lib/knowledge.ts';
import { ActionForm } from '../../../forms';
import { KnowledgeEditor } from '../../../knowledge-editor';
import { DateLabel, Shell, handlePageError, sessionToken } from '../../../ui';

export default async function ArticleEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, article, categories, owners, revisions } = await knowledgeEditorData(await sessionToken(), id).catch(handlePageError);
  const publish = ['admin', 'manager'].includes(user.role);
  return <Shell user={user} active="knowledge"><Link className="back-link" href="/manage/knowledge">← All articles</Link><div className="page-heading"><div><h1>Edit article</h1><p className="muted">Revision {article!.version} · {article!.status}</p></div><Link href={`/help/${user.slug}/${id}`}>View published article ↗</Link></div>
    <section className="panel"><KnowledgeEditor article={article} actorId={user.id} categories={categories} owners={owners} publish={publish} /></section>
    <section className="panel"><h2>Revision history</h2><p className="muted">Saved versions cannot be rewritten. Restore creates a new draft; review and publish it separately. Reload if another editor has saved first.</p>{revisions.map(revision => <details key={revision.version}><summary>Revision {revision.version} · {revision.status} · <DateLabel date={revision.created_at} />{revision.restored_from && ` · restored from ${revision.restored_from}`}</summary><h3>{revision.title}</h3><p className="article-text">{revision.body}</p>{publish && <ActionForm operation="knowledge-restore"><input type="hidden" name="actor_id" value={user.id} /><input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={article!.version} /><input type="hidden" name="revision" value={revision.version} /><button className="secondary">Restore revision {revision.version} as draft</button></ActionForm>}</details>)}</section>
  </Shell>;
}
