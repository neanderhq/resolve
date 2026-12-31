import Link from 'next/link';
import { Button } from '@/components/ui/button';

export const pageCount = (total: number, size = 25) => Math.max(1, Math.ceil(total / size));
export function Pager({ label, page, pages, href }: { label: string; page: number; pages: number; href: (page: number) => string }) {
  if (pages < 2 && page < 2) return null;
  return <nav aria-label={label} className="mt-4 flex items-center justify-end gap-2 text-muted-foreground"><p className="me-2">Page {page} of {pages}</p>
    {([['Previous', page - 1], ['Next', page + 1]] as const).map(([name, to]) => to >= 1 && to <= pages ? <Button key={name} variant="secondary" asChild><Link href={href(to)}>{name}</Link></Button> : <Button key={name} type="button" variant="secondary" disabled>{name}</Button>)}</nav>;
}
