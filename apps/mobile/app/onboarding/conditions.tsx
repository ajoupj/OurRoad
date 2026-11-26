import { Redirect, useLocalSearchParams } from 'expo-router';

export default function ConditionsRedirect() {
  const edit = useLocalSearchParams<{ mode?: string }>().mode === 'edit';
  return <Redirect href={edit ? '/settings/custom-route' : '/onboarding/route-type'} />;
}
