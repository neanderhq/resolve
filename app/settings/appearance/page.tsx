import { SettingsSection } from '@/components/ui/settings';
import { ThemeChoice } from '../../theme-choice';
import { titled } from '../../../lib/page-title.ts';

export const metadata = titled('Appearance');
export default function AppearancePage() {
  return <SettingsSection title="Appearance" description="Remembered on this device only."><ThemeChoice /></SettingsSection>;
}
