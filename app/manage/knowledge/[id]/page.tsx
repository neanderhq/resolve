import { cache } from 'react';
import Link from 'next/link';
import { PageHeading, PanelHeading } from '@/components/house/app-shell';
import { Button } from '@/components/ui/button';
import { Fold } from '@/components/ui/display';
import { knowledgeEditorData } from '../../../../lib/knowledge.ts';
import { notFoundTitle, titled } from '../../../../lib/page-title.ts';
import { PageInfo } from '../../../app-frame';
import { ArticleStatus, articleStatus } from '../../../article-status';
import { ActionForm, SubmitButton } from '../../../forms';
import { KnowledgeEditor } from '../../../knowledge-editor';
import { DateLabel, handlePageError, sessionToken } from '../../../ui';

type Props = { params: Promise<{ id: string }> };
const load = cache(async (id: string) => knowledgeEditorData(await sessionToken(), id));
export const generateMetadata = async ({ params }: Props) => load((await params).id).then(({ article }) => titled(article!.title), () => titled(notFoundTitle));
export default async function ArticleEditorPage({ params }: Props) {
  const { id } = await params;
  const { user, article, categories, owners, revisions } = await load(id).catch(handlePageError);
  const publish = ['admin', 'manager'].includes(user.role);
  return <><PageInfo label={article!.title} />
    <PageHeading title={article!.title} status={<ArticleStatus status={article!.status} />} description={<>Version {article!.version} · Updated <DateLabel date={article!.updated_at} /></>}>{article!.status === 'published' && <Button variant="secondary" asChild><Link href={`/help/${user.slug}/${id}`}>View published article</Link></Button>}</PageHeading>
    <section data-panel="" className="mb-4 p-6 max-sm:p-4"><KnowledgeEditor article={article} actorId={user.id} categories={categories} owners={owners} publish={publish} /></section>
    <section data-panel="" className="divide-y divide-edge"><PanelHeading title="Earlier versions" description="Restoring one makes a new draft from it. Saved versions never change." />
      {revisions.map(revision => <Fold key={revision.version} title={<span>Version {revision.version} · {articleStatus(revision.status)} · <DateLabel date={revision.created_at} time />{revision.restored_from && ` · restored from version ${revision.restored_from}`}</span>}><h3 className="font-medium">{revision.title}</h3><p className="article-text">{revision.body}</p>{publish && <ActionForm operation="knowledge-restore" actions={<SubmitButton variant="secondary" pending="Restoring…">{`Restore version ${revision.version} as draft`}</SubmitButton>}><input type="hidden" name="actor_id" value={user.id} /><input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={article!.version} /><input type="hidden" name="revision" value={revision.version} /></ActionForm>}</Fold>)}</section>
  </>;
}
