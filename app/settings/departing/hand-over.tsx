'use client';
import { useState } from 'react';
import { Field, FieldRow } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { ActionForm, ConfirmSubmit } from '../../forms';
import { amount } from '../../status';

type Person = { id: string; name: string };
type Props = { actorId: string; from: string; people: Person[]; work: Record<string, { tickets: number; articles: number }> };
export function HandOver(props: Props) {
  return <ActionForm operation="ops-depart" stay done="Handed over and deactivated" className="p-6 max-sm:p-4"><Choices {...props} /></ActionForm>;
}
function Choices({ actorId, from, people, work }: Props) {
  const others = people.filter(person => person.id !== actorId);
  const [source, setSource] = useState(others.some(person => person.id === from) ? from : ''), [target, setTarget] = useState('');
  const leaves = people.find(person => person.id === source)?.name, takes = people.find(person => person.id === target)?.name, { tickets, articles } = work[source] ?? { tickets: 0, articles: 0 };
  const choices = (list: Person[]) => [{ value: '', label: 'Choose staff' }, ...list.map(person => ({ value: person.id, label: person.name }))];
  return <>
    <input type="hidden" name="actor_id" value={actorId} />
    <FieldRow>
      <Field label="Who leaves"><Select name="source_id" required value={source} onValueChange={value => { setSource(value); if (value === target) setTarget(''); }} options={choices(others)} /></Field>
      <Field label="Who takes over"><Select name="replacement_id" required value={target} onValueChange={setTarget} options={choices(people.filter(person => person.id !== source))} /></Field>
    </FieldRow>
    <p className="text-xs text-muted-foreground">Whoever takes over must be in the group of every ticket. Anyone can take tickets without a group.</p>
    <ConfirmSubmit label="Hand over and deactivate" pending="Handing over…" title={`Hand over and deactivate ${leaves}?`}>
      <p>{tickets + articles ? <>{amount(tickets, 'ticket')} and {amount(articles, 'article')} move to {takes}.</> : <>{leaves} has no tickets or articles to hand over.</>}</p>
      <p>{leaves} is signed out at once, leaves all groups and cannot sign in. No record is deleted.</p>
    </ConfirmSubmit>
  </>;
}
