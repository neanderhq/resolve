import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

export function TicketClassification({ category = '', product = '', tags = [] }: { category?: string; product?: string; tags?: string[] }) {
  return <>
    <Field label="Category"><Input name="category" maxLength={80} defaultValue={category} placeholder="e.g. Account access" /></Field>
    <Field label="Product"><Input name="product" maxLength={80} defaultValue={product} placeholder="e.g. Customer portal" /></Field>
    <Field label="Tags (comma separated)" hint="Up to 20 tags, 60 characters each. Tags are saved in lowercase."><Input name="tags" maxLength={2000} defaultValue={tags.join(', ')} placeholder="onboarding, billing-question" /></Field>
  </>;
}
