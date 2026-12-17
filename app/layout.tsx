import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "./globals.css";
import "./style.css";
import "./family-controls.css";
import type { ReactNode } from "react";
import project from '../project.json';
import { ComposerRecoveryCleanup } from './composer-recovery-cleanup';
export const metadata = { title: project.name };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><ComposerRecoveryCleanup />{children}</body></html>;
}
