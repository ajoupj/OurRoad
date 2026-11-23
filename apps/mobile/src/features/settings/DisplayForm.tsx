import { t, type CopyKey } from '@modu/copy';
import { space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { announce } from '../../platform/a11y.ts';
import { lightAvailable } from '../../platform/light.ts';
import { remoteButtonSupported } from '../../platform/remote-button.ts';
import { voiceAvailable } from '../../platform/voice.ts';
import { TileGrid, ToggleTile } from '../../ui/Tile.tsx';
import type { IconName } from '../../ui/Icon.tsx';
import { SectionCard, ToggleRow } from '../../ui/ListRow.tsx';
import { Segmented } from '../../ui/Segmented.tsx';
import { radioGroupKeys } from '../../ui/web-choice-keys.ts';
import { displayOf, type DeviceSettings, type DisplaySettings, type SpeechRate } from './schema.ts';

const RATES: readonly SpeechRate[] = ['SLOW', 'NORMAL', 'FAST'];
const RATE_ICON: Record<SpeechRate, IconName> = {
  SLOW: 'tortoise',
  NORMAL: 'walk',
  FAST: 'rabbit',
};

export function DisplayForm(props: {
  settings: DeviceSettings;
  onChange: (next: DisplaySettings) => void;
  compact?: boolean;
}) {
  const quiet = props.compact === true;
  const value = displayOf(props.settings);
  const rateLabel = (r: SpeechRate) => t(`view.rate.${r}` as CopyKey);
  const [hasLight, setHasLight] = useState(false);
  useEffect(() => {
    let alive = true;
    void lightAvailable().then((ok) => {
      if (alive) setHasLight(ok);
    });
    return () => {
      alive = false;
    };
  }, []);
  const hasRemote = remoteButtonSupported();
  const hasVoice = voiceAvailable();
  return (
    <View style={{ gap: space['4'] }}>
      <SectionCard>
        <ToggleRow
          quiet={quiet}
          testID="toggle-contrast"
          icon="contrast-box"
          title={t('view.contrast.title')}
          detail={t('view.contrast.detail')}
          value={value.high_contrast}
          onChange={(high_contrast) => {
            props.onChange({ ...value, high_contrast, auto_contrast: false });
            announce(
              value.auto_contrast === true
                ? `${t(high_contrast ? 'view.contrast.on' : 'view.contrast.off')}. ${t('view.auto_contrast.stopped')}`
                : t(high_contrast ? 'view.contrast.on' : 'view.contrast.off'),
            );
          }}
        />
        {hasLight ? (
          <ToggleRow
            quiet={quiet}
            testID="toggle-auto-contrast"
            icon="brightness-auto"
            title={t('view.auto_contrast.title')}
            detail={t('view.auto_contrast.detail')}
            value={value.auto_contrast === true}
            onChange={(auto_contrast) => props.onChange({ ...value, auto_contrast })}
          />
        ) : null}
        <ToggleRow
          quiet={quiet}
          testID="toggle-big-guide"
          icon="arrow-up-bold-box-outline"
          title={t('view.big_guide.title')}
          detail={t('view.big_guide.detail')}
          value={value.big_guide}
          onChange={(big_guide) => props.onChange({ ...value, big_guide })}
        />
        <ToggleRow
          quiet={quiet}
          testID="toggle-simple-home"
          icon="view-agenda-outline"
          title={t('view.simple.title')}
          detail={t('view.simple.detail')}
          value={value.simple_home === true}
          onChange={(simple_home) => props.onChange({ ...value, simple_home })}
        />
      </SectionCard>
      <View style={{ gap: space['2'] }}>
        <AppText variant="headline" accessibilityRole="header">
          {t('view.more.title')}
        </AppText>
        <SectionCard>
          <ToggleRow
            quiet={quiet}
            testID="toggle-clock"
            icon="clock-outline"
            title={t('view.clock.title')}
            detail={t('view.clock.detail')}
            value={value.clock_direction === true}
            onChange={(clock_direction) => props.onChange({ ...value, clock_direction })}
          />
          <ToggleRow
            quiet={quiet}
            testID="toggle-near"
            icon="vibrate"
            title={t('view.near.title')}
            detail={t('view.near.detail')}
            value={value.near_pulse === true}
            onChange={(near_pulse) => props.onChange({ ...value, near_pulse })}
          />
          <ToggleRow
            quiet={quiet}
            testID="toggle-often"
            icon="map-marker-distance"
            title={t('view.often.title')}
            detail={t('view.often.detail')}
            value={value.remaining_often === true}
            onChange={(remaining_often) => props.onChange({ ...value, remaining_often })}
          />
          {hasRemote ? (
            <ToggleRow
              quiet={quiet}
              testID="toggle-earphone"
              icon="headphones"
              title={t('view.earphone.title')}
              detail={t('view.earphone.detail')}
              value={value.earphone_replay === true}
              onChange={(earphone_replay) => props.onChange({ ...value, earphone_replay })}
            />
          ) : null}
          {hasVoice ? (
            <ToggleRow
              quiet={quiet}
              testID="toggle-voice-command"
              icon="microphone-outline"
              title={t('view.voice.title')}
              detail={t('view.voice.detail')}
              value={value.voice_command === true}
              onChange={(voice_command) => props.onChange({ ...value, voice_command })}
            />
          ) : null}
        </SectionCard>
      </View>
      <View
        testID="speech-rate"
        accessibilityRole={quiet ? undefined : 'radiogroup'}
        accessibilityLabel={quiet ? undefined : t('view.rate.title')}
        {...(quiet ? {} : radioGroupKeys)}
        style={{ gap: space['2'] }}
      >
        <AppText variant="headline" accessibilityRole="header">
          {t('view.rate.title')}
        </AppText>
        {quiet ? (
          <Segmented
            label={t('view.rate.title')}
            value={value.speech_rate}
            options={RATES.map((r, i) => ({
              value: r,
              label: rateLabel(r),
              speech: `${rateLabel(r)}, ${t('route.position', { n: RATES.length, i: i + 1 })}`,
              testID: `speech-rate-${r}`,
            }))}
            onChange={(r) => {
              props.onChange({ ...value, speech_rate: r });
              announce(t('view.rate.saved', { rate: rateLabel(r) }));
            }}
          />
        ) : (
          <TileGrid>
            {RATES.map((r, i) => (
              <ToggleTile
                key={r}
                role="radio"
                columns={3}
                testID={`speech-rate-${r}`}
                icon={RATE_ICON[r]}
                label={rateLabel(r)}
                speech={`${rateLabel(r)}, ${t('route.position', { n: RATES.length, i: i + 1 })}`}
                checked={value.speech_rate === r}
                onChange={() => {
                  props.onChange({ ...value, speech_rate: r });
                  announce(t('view.rate.saved', { rate: rateLabel(r) }));
                }}
              />
            ))}
          </TileGrid>
        )}
      </View>
    </View>
  );
}
