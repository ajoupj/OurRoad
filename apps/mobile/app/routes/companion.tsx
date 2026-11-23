import type { ConstraintKey } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import { space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { CONSTRAINT_ICON } from '../../src/features/onboarding/forms.tsx';
import { Scaffold } from '../../src/features/onboarding/Scaffold.tsx';
import { tripStore, useTrip } from '../../src/features/search/stores.ts';
import { ALL_CONSTRAINTS, inOrder, useSettings } from '../../src/features/settings/index.ts';
import { IconTile, SectionCard, ToggleRow } from '../../src/ui/ListRow.tsx';

export default function CompanionScreen() {
  const { settings } = useSettings();
  const trip = useTrip();
  const mine = settings?.constraints ?? [];
  const [picked, setPicked] = useState<ConstraintKey[]>(trip.companion);
  const toggle = (c: ConstraintKey, on: boolean) =>
    setPicked((p) => inOrder(ALL_CONSTRAINTS, on ? [...p, c] : p.filter((x) => x !== c)));

  return (
    <Scaffold
      title={t('route.companion.title')}
      sub={t('route.companion.detail')}
      subIcon="account-multiple-plus-outline"
      backTo="/routes"
      surface="card"
      footer={
        <Button
          testID="companion-done"
          label={t('route.companion.done')}
          onPress={() => {
            tripStore.setCompanion(picked.filter((c) => !mine.includes(c)));
            if (router.canGoBack()) router.back();
            else router.replace('/routes');
          }}
        />
      }
    >
      <SectionCard>
        {ALL_CONSTRAINTS.map((c) =>
          mine.includes(c) ? (
            <View
              key={c}
              testID={`companion-mine-${c}`}
              accessible
              accessibilityLabel={`${t(`cond.${c}` as CopyKey)}, ${t('route.companion.mine')}`}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: space['3'],
                padding: space['3'],
                minHeight: 64,
              }}
            >
              <IconTile icon={CONSTRAINT_ICON[c]} tone="teal" />
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="headline">{`${t(`cond.${c}` as CopyKey)} `}</AppText>
                <AppText tone="ink.600">{t('route.companion.mine')}</AppText>
              </View>
            </View>
          ) : (
            <ToggleRow
              key={c}
              testID={`companion-${c}`}
              icon={CONSTRAINT_ICON[c]}
              title={t(`cond.${c}` as CopyKey)}
              value={picked.includes(c)}
              onChange={(on) => toggle(c, on)}
            />
          ),
        )}
      </SectionCard>
    </Scaffold>
  );
}
