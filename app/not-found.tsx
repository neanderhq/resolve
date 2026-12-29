import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { PageNotice } from './page-notice';

export default function NotFound() {
  return <PageNotice title="Page not found" action={<Button asChild><Link href="/">Go to tickets</Link></Button>}>It may have moved, or your account cannot open it.</PageNotice>;
}
