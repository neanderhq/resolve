import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { notFoundTitle, titled } from '../lib/page-title.ts';
import { PageNotice } from './page-notice';

export const metadata = titled(notFoundTitle);
export default function NotFound() {
  return <PageNotice title="Page not found" action={<Button asChild><Link href="/">Go to tickets</Link></Button>}>It may have moved, or your account cannot open it.</PageNotice>;
}
