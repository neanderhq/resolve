import { SettingsSection } from '@/components/ui/settings';
import { ThemeChoice } from '../../theme-choice';

export default function AppearancePage() {
  return <SettingsSection title="Appearance" description="Remembered on this device only."><ThemeChoice /></SettingsSection>;
}
