import { t } from '@modu/copy';
import { Button } from '@modu/ui/native';
import { Alert } from 'react-native';
import { withFixDeadline } from '../../platform/foreground-location-permission.ts';
import { getAndroidForegroundPositionStatus } from './android-framework-position';
import { locationDiagnosticText } from './android-location-diagnostics.ts';
import type { Here } from './here.ts';

export function LocationFailureDetails({ here }: { here: Here }) {
  if (here.kind !== 'unavailable' || !here.diagnostics) return null;
  const diagnostics = here.diagnostics;
  const title = t('map.location.diag.title');
  return (
    <Button
      variant="secondary"
      label={title}
      onPress={async () => {
        const stream = await withFixDeadline(
          Promise.resolve()
            .then(() => getAndroidForegroundPositionStatus())
            .catch(() => null),
          1000,
        );
        Alert.alert(title, locationDiagnosticText(diagnostics, stream));
      }}
    />
  );
}
