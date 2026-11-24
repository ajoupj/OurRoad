import { PLACE_QUERY_MAX } from '@modu/contracts';
import { t, type CopyKey } from '@modu/copy';
import { colorAt, radius, size, space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, View } from 'react-native';
import { announce } from '../../platform/a11y.ts';
import { startPlaceVoice } from '../../platform/place-voice.ts';
import type { PlaceVoiceError, PlaceVoiceSession } from '../../platform/place-voice.types.ts';
import { Icon } from '../../ui/Icon.tsx';
import { spokenPlaceQuery } from './place-voice-query.ts';

type Phase = 'idle' | 'opening' | 'recording' | 'processing';
type Run = { handle: PlaceVoiceSession | null };

const errors: Record<PlaceVoiceError, CopyKey> = {
  permission: 'search.voice.permission',
  unavailable: 'search.voice.unavailable',
  'no-speech': 'search.voice.no_speech',
  failed: 'search.voice.failed',
};

export function usePlaceVoiceInput(onQuery: (query: string) => void) {
  const [state, setState] = useState<{ phase: Phase; message?: string }>({ phase: 'idle' });
  const active = useRef<Run | null>(null);
  const onQueryRef = useRef(onQuery);
  useEffect(() => {
    onQueryRef.current = onQuery;
  }, [onQuery]);

  const stop = useCallback(() => {
    const run = active.current;
    active.current = null;
    run?.handle?.cancel();
  }, []);
  useFocusEffect(
    useCallback(() => {
      setState((previous) =>
        previous.phase === 'idle' && !previous.message ? previous : { phase: 'idle' },
      );
      return stop;
    }, [stop]),
  );

  const show = (phase: Phase, message: string, speak = true) => {
    setState((previous) =>
      previous.phase === phase && previous.message === message ? previous : { phase, message },
    );
    if (speak) announce(message);
  };

  const clear = () => {
    stop();
    setState((previous) =>
      previous.phase === 'idle' && !previous.message ? previous : { phase: 'idle' },
    );
  };
  const cancel = () => {
    stop();
    show('idle', t('search.voice.cancelled'));
  };
  const finish = () => active.current?.handle?.finish();

  const start = () => {
    if (active.current) return;
    Keyboard.dismiss();
    const run: Run = { handle: null };
    active.current = run;
    show('opening', t('search.voice.opening'), false);
    const fail = (reason: PlaceVoiceError) => {
      if (active.current !== run) return;
      active.current = null;
      show('idle', t(errors[reason]));
    };

    try {
      run.handle = startPlaceVoice({
        onRecording: () => {
          if (active.current !== run) return;
          // A spoken prompt can become part of the microphone's recording.
          show('recording', t('search.voice.recording'), false);
          if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
        },
        onProcessing: () => {
          if (active.current === run) show('processing', t('search.voice.processing'));
        },
        onResult: (text) => {
          if (active.current !== run) return;
          const query = spokenPlaceQuery(text).slice(0, PLACE_QUERY_MAX);
          if (!query) {
            fail('no-speech');
            return;
          }
          active.current = null;
          onQueryRef.current(query);
          show('idle', t('search.voice.recognized', { place: query }));
        },
        onError: fail,
      });
    } catch {
      fail('failed');
    }
  };

  return { ...state, start, finish, cancel, clear };
}

type PlaceVoice = ReturnType<typeof usePlaceVoiceInput>;

export function PlaceVoiceButton({
  voice,
  testID,
  label,
}: {
  voice: PlaceVoice;
  testID: string;
  label: string;
}) {
  const idle = voice.phase === 'idle';
  const recording = voice.phase === 'recording';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={
        idle ? label : t(recording ? 'search.voice.finish' : 'search.voice.cancel')
      }
      accessibilityHint={idle ? t('search.voice.hint') : undefined}
      onPress={idle ? voice.start : recording ? voice.finish : voice.cancel}
      style={({ pressed }) => ({
        width: size['touch-min-android-dp'],
        height: size['touch-min-android-dp'],
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radius.pill,
        backgroundColor: colorAt(recording || pressed ? 'surface.selected' : 'surface.card'),
      })}
    >
      <Icon
        name={idle ? 'microphone-outline' : recording ? 'stop-circle-outline' : 'close'}
        tone="brand.route-ink"
      />
    </Pressable>
  );
}

export function PlaceVoiceStatus({ voice, testID }: { voice: PlaceVoice; testID: string }) {
  if (!voice.message) return null;
  return (
    <View
      style={{
        gap: space['2'],
        padding: space['2'],
        borderRadius: radius.control,
        backgroundColor: colorAt('surface.card'),
      }}
    >
      <AppText testID={testID} variant="label" tone="ink.600">
        {voice.message}
      </AppText>
      {voice.phase === 'recording' ? (
        <Button
          testID={`${testID}-cancel`}
          label={t('search.voice.cancel')}
          variant="secondary"
          onPress={voice.cancel}
        />
      ) : null}
    </View>
  );
}
