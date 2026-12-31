import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "./globals.css";
import type { ReactNode } from "react";
import project from '../project.json';
import { themeScript } from '@/components/house/theme';
import { transaction } from '../lib/db.ts';
import { authorized, unreadNotifications } from '../lib/resolve.ts';
import { logoAddress, soleCompany } from '../lib/company.ts';
import { AppFrame } from './app-frame';
import { CompanyProvider } from './company-brand';
import { ComposerRecoveryCleanup } from './composer-recovery-cleanup';
import { sessionToken } from './ui';

export const metadata = {
  title: project.name,
  icons: {
    icon: [{ url: '/icons/icon.svg', type: 'image/svg+xml', sizes: 'any' }, ...[16, 32, 48].map(size => ({ url: `/icons/icon-${size}.png`, type: 'image/png', sizes: `${size}x${size}` }))],
    apple: [{ url: '/icons/icon-180.png', type: 'image/png', sizes: '180x180' }],
  },
};

// The frame around the pages only needs the person's name and role. Every page still checks access itself.
async function signedIn() {
  const session = await sessionToken();
  if (!session) return null;
  return transaction(async client => { const user = await authorized(client, session); return { ...user, unread: await unreadNotifications(client, user) }; }).then(
    ({ id, name, email, role, business_name, slug, logo, unread }) => ({ id, name, email, role, business: business_name, slug, logo: logoAddress(logo), unread }),
    () => null,
  );
}

export default async function Layout({ children }: { children: ReactNode }) {
  const user = await signedIn(), company = user ? null : await soleCompany().catch(() => null);
  return <html lang="en" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
    <body><ComposerRecoveryCleanup /><CompanyProvider company={company}><AppFrame user={user}>{children}</AppFrame></CompanyProvider></body>
  </html>;
}
