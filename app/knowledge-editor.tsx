import type { Article } from '../lib/knowledge.ts';
import { articleStatuses, articleVisibilities } from '../lib/knowledge-rules.ts';
import { ActionForm } from './forms';

export function KnowledgeEditor({ article, actorId, categories, owners, publish }: { article?: Article; actorId: string; categories: { id: string; name: string }[]; owners: { id: string; name: string }[]; publish: boolean }) {
  return <ActionForm operation="knowledge-save">
    <input type="hidden" name="actor_id" value={actorId} />
    {article && <><input type="hidden" name="id" value={article.id} /><input type="hidden" name="version" value={article.version} /></>}
    <label>Article title<input name="title" defaultValue={article?.title} required maxLength={200} /></label>
    <div className="article-properties">
    <label>Category<select name="category_id" defaultValue={article?.category_id} required><option value="">Choose a category</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
    <label>Owner<select name="owner_id" defaultValue={article?.owner_id || actorId} required><option value="">Choose active staff</option>{owners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}</select></label>
    <label>Visibility<select name="visibility" defaultValue={article?.visibility || 'staff'}>{articleVisibilities.map(visibility => <option key={visibility} value={visibility}>{visibility === 'public' ? 'Public · anyone' : visibility === 'customer' ? 'Signed-in customers and staff' : 'Staff only'}</option>)}</select></label>
    <label>Publication state<select name="status" defaultValue={article?.status || 'draft'}>{articleStatuses.map(status => <option key={status} value={status} disabled={!publish && ['published', 'archived'].includes(status)}>{status}</option>)}</select></label>
    </div>
    <label>Article text<textarea name="body" defaultValue={article?.body} required maxLength={20000} rows={14} /></label>
    <p className="muted">Plain text only. HTML is displayed as text, never executed. Drafts, review copies and archived articles are not available in help search or customer links. Managers and administrators publish, archive and restore.</p>
    <button className="primary" disabled={!categories.length || (!publish && !!article && ['published', 'archived'].includes(article.status))}>Save article</button>
  </ActionForm>;
}
