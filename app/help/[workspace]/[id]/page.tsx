import Link from 'next/link';
import { helpData } from '../../../../lib/knowledge.ts';
import { handlePageError, sessionToken } from '../../../ui';
import { HelpFrame } from '../../help-frame';

export default async function HelpArticlePage({ params }: { params: Promise<{ workspace: string; id: string }> }) {
  const { workspace, id } = await params;
  const data = await helpData(await sessionToken(), workspace, { id }).catch(handlePageError);
  return <HelpFrame user={data.user} business={data.business}><Link className="back-link" href={`/help/${workspace}`}>← Help centre</Link><article className="panel help-article"><p className="eyebrow">{data.categories.find(category => category.id === data.article!.category_id)?.name}</p><h1>{data.article!.title}</h1><p className="article-text">{data.article!.body}</p></article></HelpFrame>;
}
