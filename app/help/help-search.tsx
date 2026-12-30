'use client';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';

/** Answers while somebody types. Without scripts, Enter sends the same search. */
export function HelpSearch({ workspace, query, category, categories }: { workspace: string; query: string; category: string; categories: { id: string; name: string }[] }) {
  const router = useRouter(), [waiting, start] = useTransition();
  const [text, setText] = useState(query), [sent, setSent] = useState(query), [seen, setSeen] = useState(query);
  if (seen !== query) { setSeen(query); if (query !== sent) { setText(query); setSent(query); } }
  const go = (q: string, chosen: string) => start(() => {
    const search = new URLSearchParams({ ...(q ? { q } : {}), ...(chosen ? { category: chosen } : {}) }).toString();
    router.replace(`/help/${workspace}${search ? `?${search}` : ''}`, { scroll: false });
  });
  useEffect(() => {
    if (text.trim() === sent) return;
    const timer = setTimeout(() => { setSent(text.trim()); go(text.trim(), category); }, 300);
    return () => clearTimeout(timer);
  });
  return <form action={`/help/${workspace}`} role="search" aria-busy={waiting} onSubmit={event => { event.preventDefault(); setSent(text.trim()); go(text.trim(), category); }} className="mb-4 flex flex-wrap items-center gap-2">
    <label className="relative min-w-0 flex-1 basis-60"><span className="sr-only">Search help</span><Search aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground" /><Input type="search" name="q" value={text} onChange={event => setText(event.target.value)} maxLength={200} placeholder="Search articles" className="ps-9" /></label>
    <label className="max-sm:flex-1"><span className="sr-only">Help category</span><Select name="category" value={category} onValueChange={next => { setSent(text.trim()); go(text.trim(), next); }} className="sm:w-52" options={[{ value: '', label: 'All categories' }, ...categories.map(item => ({ value: item.id, label: item.name }))]} /></label>
  </form>;
}
