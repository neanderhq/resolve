import type { Article } from '../lib/knowledge.ts';
import { articleStatuses, articleVisibilities } from '../lib/knowledge-rules.ts';
import { Field, FieldRow } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { ActionForm, SubmitButton } from './forms';
import { words } from './status';

export function KnowledgeEditor({ article, actorId, categories, owners, publish }: { article?: Article; actorId: string; categories: { id: string; name: string }[]; owners: { id: string; name: string }[]; publish: boolean }) {
  return <ActionForm operation="knowledge-save" layout={article ? 'page' : 'window'} actions={<SubmitButton disabled={!categories.length || (!publish && !!article && ['published', 'archived'].includes(article.status))}>Save article</SubmitButton>}>
    <input type="hidden" name="actor_id" value={actorId} />
    {article && <><input type="hidden" name="id" value={article.id} /><input type="hidden" name="version" value={article.version} /></>}
    <Field label="Article title"><Input name="title" defaultValue={article?.title} required maxLength={200} /></Field>
    <FieldRow>
      <Field label="Category"><Select name="category_id" defaultValue={article?.category_id} required><option value="">Choose a category</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</Select></Field>
      <Field label="Owner"><Select name="owner_id" defaultValue={article?.owner_id || actorId} required><option value="">Choose active staff</option>{owners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}</Select></Field>
      <Field label="Visibility"><Select name="visibility" defaultValue={article?.visibility || 'staff'}>{articleVisibilities.map(visibility => <option key={visibility} value={visibility}>{visibility === 'public' ? 'Public · anyone' : visibility === 'customer' ? 'Signed-in customers and staff' : 'Staff only'}</option>)}</Select></Field>
      <Field label="Publication state"><Select name="status" defaultValue={article?.status || 'draft'}>{articleStatuses.map(status => <option key={status} value={status} disabled={!publish && ['published', 'archived'].includes(status)}>{words(status)}</option>)}</Select></Field>
    </FieldRow>
    <Field label="Article text" hint={`Plain text only. Only published articles appear in the help centre.${publish ? '' : ' Managers and administrators publish and archive.'}`}><Textarea name="body" defaultValue={article?.body} required maxLength={20000} rows={14} /></Field>
  </ActionForm>;
}
