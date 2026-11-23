import { Redirect } from 'expo-router';
import { displayOf, useSettings } from '../src/features/settings/index.ts';

export default function Index() {
  const { settings } = useSettings();
  const home = displayOf(settings).simple_home ? '/simple' : '/map';
  return <Redirect href={settings?.onboarding_done ? home : '/onboarding/permissions'} />;
}
