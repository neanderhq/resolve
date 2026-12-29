import Link from 'next/link';
import { PageHeading, PanelHeading } from '@/components/house/app-shell';
import { Button } from '@/components/ui/button';
import { Badge, Fold } from '@/components/ui/display';
import { knowledgeEditorData } from '../../../../lib/knowledge.ts';
import { PageInfo } from '../../../app-frame';
import { ActionForm, SubmitButton } from '../../../forms';
import { KnowledgeEditor } from '../../../knowledge-editor';
import { words } from '../../../status';
import { DateLabel, handlePageError, sessionToken } from '../../../ui';

export default async function ArticleEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, article, categories, owners, revisions } = await knowledgeEditorData(await sessionToken(), id).catch(handlePageError);
  const publish = ['admin', 'manager'].includes(user.role);
  return <div className="mx-auto w-full max-w-4xl"><PageInfo label={article!.title} />
    <PageHeading title="Edit article" status={<Badge tone={article!.status === 'published' ? 'success' : article!.status === 'review' ? 'warning' : 'neutral'}>{words(article!.status)}</Badge>} description={`Revision ${article!.version}`}>{article!.status === 'published' && <Button variant="secondary" asChild><Link href={`/help/${user.slug}/${id}`}>View published article</Link></Button>}</PageHeading>
    <section data-panel="" className="mb-4 p-6 max-sm:p-4"><KnowledgeEditor article={article} actorId={user.id} categories={categories} owners={owners} publish={publish} /></section>
    <section data-panel="" className="divide-y divide-edge"><PanelHeading title="Revision history" description="Restoring one creates a new draft. Saved versions never change." />
      {revisions.map(revision => <Fold key={revision.version} title={<span>Revision {revision.version} · {words(revision.status)} · <DateLabel date={revision.created_at} />{revision.restored_from && ` · restored from ${revision.restored_from}`}</span>}><h3 className="font-medium">{revision.title}</h3><p className="article-text">{revision.body}</p>{publish && <ActionForm operation="knowledge-restore" actions={<SubmitButton variant="secondary" pending="Restoring…">{`Restore revision ${revision.version} as draft`}</SubmitButton>}><input type="hidden" name="actor_id" value={user.id} /><input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={article!.version} /><input type="hidden" name="revision" value={revision.version} /></ActionForm>}</Fold>)}</section>
  </div>;
}
