'use client';
import { Button } from '@/components/ui/button';
import { PageNotice } from './page-notice';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <PageNotice title="This page could not be loaded" action={<><Button onClick={reset}>Try again</Button><Button variant="secondary" asChild><a href="/login">Return to sign in</a></Button></>}>
    Nothing was changed. If it keeps happening, ask your administrator to check the database connection and migrations.
  </PageNotice>;
}
