export type SettingsItem = { href: string; label: string };
/** What this person finds in Settings. The pages check access themselves; this only decides what is listed. */
export function settingsMenu(role: string): { caption: string; items: SettingsItem[] }[] {
  const item = (slug: string, label: string) => ({ href: `/settings/${slug}`, label });
  const you = { caption: 'You', items: [item('profile', 'Profile'), item('appearance', 'Appearance')] };
  if (role === 'customer') return [you];
  return [you, { caption: 'Workspace', items: role !== 'admin' ? [item('people', 'People'), item('groups', 'Groups'), item('replies', 'Team replies')] : [item('company', 'Company'),
    item('people', 'People'), item('organizations', 'Organizations'), item('groups', 'Groups'), item('replies', 'Team replies'), item('sla', 'SLA policies'), item('service-check', 'Service check'),
    item('departing', 'Departing staff'), item('archive', 'Archive'), item('activity', 'Activity')] }];
}
