import Link from 'next/link';
import { Brand } from '../ui';

export default function HelpLandingPage() {
  return <main className="simple-auth"><Brand /><section className="panel"><h1>Find your help centre</h1><p>Use the help link shared by your support team, or enter their workspace below. Public articles do not require an account.</p><form action="/help/open" method="get"><label>Business workspace<input name="workspace" required pattern="[a-z0-9][a-z0-9-]{1,62}" maxLength={63} /></label><button className="primary">Open help centre</button></form><Link href="/login">Sign in for customer articles</Link></section></main>;
}
