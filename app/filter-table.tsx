'use client';
import { useState, type ReactNode } from 'react';
import { Search, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Empty, TableFrame } from '@/components/ui/display';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';

export type FilterRow = { id: string; /** What the search looks in. */ text: string; facets?: Record<string, string>; row: ReactNode };
/** A list that is already here in full: search first, then its filters, then the rows. */
export function FilterTable({ label, search, noun, filters = [], head, rows, empty }: {
  label: string; search: string; noun: [one: string, many: string]; filters?: { key: string; label: string; any: string; options: { value: string; label: string }[] }[]; head: ReactNode; rows: FilterRow[]; empty: ReactNode;
}) {
  const [text, setText] = useState(''), [chosen, setChosen] = useState<Record<string, string>>({});
  if (!rows.length) return <TableFrame label={label} after={empty} >{null}</TableFrame>;
  const wanted = text.trim().toLowerCase();
  const shown = rows.filter(row => row.text.toLowerCase().includes(wanted) && Object.entries(chosen).every(([key, value]) => !value || row.facets?.[key] === value));
  return <>
    <div role="search" className="mb-3 flex flex-wrap items-center gap-2">
      <label className="relative min-w-0 flex-1 basis-56 max-sm:basis-full"><span className="sr-only">{search}</span><Search aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground" />
        <Input type="search" value={text} onChange={event => setText(event.target.value)} placeholder={search} className="ps-9" /></label>
      {filters.map(filter => <Select key={filter.key} aria-label={filter.label} value={chosen[filter.key] ?? ''} className="w-44 max-sm:w-0 max-sm:flex-1" onValueChange={value => setChosen({ ...chosen, [filter.key]: value })} options={[{ value: '', label: filter.any }, ...filter.options]} />)}
    </div>
    <TableFrame label={label} after={!shown.length && <Empty icon={SearchX} title={`No matching ${noun[1]}`} action={<Button type="button" variant="secondary" onClick={() => { setText(''); setChosen({}); }}>Clear filters</Button>}>Try another search or clear your filters.</Empty>}>
      <thead>{head}</thead><tbody>{shown.map(row => row.row)}</tbody></TableFrame>
    <p role="status" className="mt-3 text-muted-foreground">{shown.length} {shown.length === 1 ? noun[0] : noun[1]}</p>
  </>;
}
