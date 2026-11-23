import { isCopyKey, t } from '@modu/copy';
import { colorAt, radius, space } from '@modu/ui';
import { AppText, SwitchRow } from '@modu/ui/native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { reportDraft, useReportDraft } from '../report/draft.ts';
import { analyzePhoto } from './runner.ts';

const labelOf = (raw: string) => {
  const key = `vision.label.${raw.replace(/ /g, '_')}`;
  return isCopyKey(key) ? t(key) : raw;
};

export function VisionHintCard() {
  const draft = useReportDraft();
  const [state, setState] = useState<'loading' | 'done'>('loading');
  const uri = draft.photoUri;
  useEffect(() => {
    let alive = true;
    if (!uri) return;
    analyzePhoto(uri).then((hint) => {
      if (!alive) return;
      reportDraft.update({ aiHint: hint, aiHintAttach: false });
      setState('done');
    });
    return () => {
      alive = false;
    };
  }, [uri]);
  if (!uri) return null;
  const hint = draft.aiHint;
  return (
    <View
      testID="vision-hint"
      style={{
        gap: space['2'],
        padding: space['3'],
        borderRadius: radius.card,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: colorAt('line.card'),
      }}
    >
      <AppText variant="label">{t('vision.title')}</AppText>
      {state === 'loading' ? (
        <AppText testID="vision-loading">{t('vision.loading')}</AppText>
      ) : !hint ? (
        <AppText testID="vision-unavailable">{t('vision.unavailable')}</AppText>
      ) : (
        <>
          <AppText testID="vision-labels">
            {hint.labels.length
              ? hint.labels
                  .map((l) =>
                    t('vision.item', {
                      label: labelOf(l.label),
                      pct: Math.round(l.confidence * 100),
                    }),
                  )
                  .join(', ')
              : t('vision.none')}
          </AppText>
          <AppText tone="ink.600">{t('vision.note')}</AppText>
          {hint.labels.length ? (
            <SwitchRow
              testID="vision-attach"
              label={t('vision.attach')}
              value={draft.aiHintAttach}
              onValueChange={(on) => reportDraft.update({ aiHintAttach: on })}
            />
          ) : null}
        </>
      )}
    </View>
  );
}
