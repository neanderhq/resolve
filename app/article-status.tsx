import { Badge, type Tone } from '@/components/ui/display';

const known: Record<string, [string, Tone]> = { draft: ['Draft', 'neutral'], review: ['In review', 'warning'], published: ['Published', 'success'], archived: ['Archived', 'neutral'] };
export const articleStatus = (status: string) => known[status]?.[0] ?? status;
export function ArticleStatus({ status }: { status: string }) { return <Badge tone={known[status]?.[1]}>{articleStatus(status)}</Badge>; }
