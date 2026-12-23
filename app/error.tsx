'use client';
import Link from 'next/link';
export default function ErrorPage({ reset }: { reset: () => void }) { return <main className="simple-auth"><div className="panel"><p className="eyebrow">Neander Customer Help Desk</p><h1>We couldn’t load your workspace.</h1><p>Ask your administrator to check the database connection and migrations. Your records have not been replaced with demo data.</p><button className="primary" onClick={reset}>Try again</button><Link className="back-link" href="/login">Return to sign in</Link></div></main>; }
