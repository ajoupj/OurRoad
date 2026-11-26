import { t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText } from '@modu/ui/native';
import { Pressable } from 'react-native';
import { guidanceOutput, type EventText } from '../guidance-output/index.ts';
import { Icon } from './Icon.tsx';

export function ReadAloud(props: { text: EventText; testID?: string; beforeRead?: () => void }) {
  return (
    <Pressable
      testID={props.testID ?? 'read-aloud'}
      accessibilityRole="button"
      accessibilityLabel={`${t('read.aloud')}, ${t('read.aloud.speech')}`}
      onPress={() => {
        props.beforeRead?.();
        guidanceOutput.previewVoice(props.text);
      }}
      style={({ pressed }) => ({
        minHeight: 48,
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: space['2'],
        paddingHorizontal: space['3'],
        borderRadius: radius.pill,
        borderWidth: 1.5,
        borderColor: colorAt('line.control'),
        backgroundColor: colorAt(pressed ? 'surface.sunken' : 'surface.card'),
      })}
    >
      <Icon name="volume-high" size={20} tone="brand.route" />
      <AppText variant="label" weight={700}>
        {t('read.aloud')}
      </AppText>
    </Pressable>
  );
}
