import type { Article } from '../lib/knowledge.ts';
import { articleStatuses, articleVisibilities } from '../lib/knowledge-rules.ts';
import { Field, FieldRow } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { ActionForm, SubmitButton } from './forms';
import { LeaveGuard } from './leave-guard';
import { articleStatus } from './article-status';

export function KnowledgeEditor({ article, actorId, categories, owners, publish }: { article?: Article; actorId: string; categories: { id: string; name: string }[]; owners: { id: string; name: string }[]; publish: boolean }) {
  return <ActionForm operation="knowledge-save" layout={article ? 'page' : 'window'} actions={<SubmitButton disabled={!categories.length || (!publish && !!article && ['published', 'archived'].includes(article.status))}>Save article</SubmitButton>}>
    <input type="hidden" name="actor_id" value={actorId} />
    {article && <><LeaveGuard /><input type="hidden" name="id" value={article.id} /><input type="hidden" name="version" value={article.version} /></>}
    <Field label="Article title"><Input name="title" defaultValue={article?.title} required maxLength={200} /></Field>
    <FieldRow>
      <Field label="Category"><Select name="category_id" defaultValue={article?.category_id} required options={[{ value: '', label: 'Choose a category' }, ...categories.map(category => ({ value: category.id, label: category.name }))]} /></Field>
      <Field label="Owner"><Select name="owner_id" defaultValue={article?.owner_id || actorId} required options={[{ value: '', label: 'Choose active staff' }, ...owners.map(owner => ({ value: owner.id, label: owner.name }))]} /></Field>
      <Field label="Visibility"><Select name="visibility" defaultValue={article?.visibility || 'staff'} options={[...articleVisibilities.map(visibility => ({ value: visibility, label: visibility === 'public' ? 'Public · anyone' : visibility === 'customer' ? 'Signed-in customers and staff' : 'Staff only' }))]} /></Field>
      <Field label="Status"><Select name="status" defaultValue={article?.status || 'draft'} options={[...articleStatuses.map(status => ({ value: status, label: articleStatus(status), disabled: !publish && ['published', 'archived'].includes(status) }))]} /></Field>
    </FieldRow>
    <Field label="Article text" hint={`Plain text only. Only published articles appear in the help centre.${publish ? '' : ' Managers and administrators publish and archive.'}`}><Textarea name="body" defaultValue={article?.body} required maxLength={20000} rows={14} /></Field>
  </ActionForm>;
}
