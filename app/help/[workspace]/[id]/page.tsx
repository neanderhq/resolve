import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { helpData } from '../../../../lib/knowledge.ts';
import { PageInfo } from '../../../app-frame';
import { handlePageError, sessionToken } from '../../../ui';
import { HelpFrame } from '../../help-frame';

export default async function HelpArticlePage({ params }: { params: Promise<{ workspace: string; id: string }> }) {
  const { workspace, id } = await params;
  const data = await helpData(await sessionToken(), workspace, { id }).catch(handlePageError), article = data.article!;
  return <HelpFrame user={data.user} business={data.business}><PageInfo label={article.title} />
    {!data.user && <Link href={`/help/${workspace}`} className="mb-3 inline-flex min-h-9 items-center gap-2 text-muted-foreground transition-colors hover:text-foreground"><ArrowLeft aria-hidden="true" className="size-4" />All articles</Link>}
    <article className="help-article mx-auto w-full max-w-3xl"><div data-page-heading=""><div><h1>{article.title}</h1><p>{data.categories.find(category => category.id === article.category_id)?.name}</p></div></div>
      <section data-panel="" className="p-6 max-sm:p-4"><p className="article-text">{article.body}</p></section></article></HelpFrame>;
}
