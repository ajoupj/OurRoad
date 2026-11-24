import { t, tSpeech } from '@modu/copy';
import { space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { announce } from '../../platform/a11y.ts';
import { listenOnce, voicePermission } from '../../platform/voice.ts';
import { firstCommand, type VoiceCommand } from './voice-commands.ts';

type VoiceRun = { cancel?: () => void };

export function VoiceButton(props: { onCommand: (c: VoiceCommand) => void; testID?: string }) {
  const [listening, setListening] = useState(false);
  const [help, setHelp] = useState(false);
  const active = useRef<VoiceRun | null>(null);
  const onCommand = useRef(props.onCommand);
  useEffect(() => {
    onCommand.current = props.onCommand;
  }, [props.onCommand]);
  useFocusEffect(
    useCallback(() => {
      setListening(false);
      return () => {
        const run = active.current;
        active.current = null;
        run?.cancel?.();
      };
    }, []),
  );

  const start = async () => {
    if (active.current) return;
    const run: VoiceRun = {};
    active.current = run;
    const done = () => {
      if (active.current !== run) return false;
      active.current = null;
      setListening(false);
      return true;
    };

    const granted = await voicePermission();
    if (active.current !== run) return;
    if (!granted) {
      done();
      announce(t('voice.no_permission'));
      return;
    }
    setHelp(false);
    setListening(true);
    announce(t('voice.listening'));
    run.cancel = listenOnce({
      onResult: (transcripts) => {
        if (!done()) return;
        const cmd = firstCommand(transcripts);
        if (cmd) onCommand.current(cmd);
        else {
          setHelp(true);
          announce(tSpeech('voice.help'));
        }
      },
      onEnd: done,
      onError: (error) => {
        if (done() && error !== 'aborted') announce(t('voice.not_heard'));
      },
    });
    if (active.current !== run) run.cancel();
  };

  const id = props.testID ?? 'voice-button';
  return (
    <View style={{ gap: space['2'] }}>
      <Button
        testID={id}
        variant="secondary"
        label={listening ? t('voice.listening') : t('voice.button')}
        labelSuffix={t('voice.button.suffix')}
        busy={listening}
        onPress={() => void start()}
      />
      {help ? (
        <AppText testID={`${id}-help`} tone="ink.600" accessibilityLabel={tSpeech('voice.help')}>
          {t('voice.help')}
        </AppText>
      ) : null}
    </View>
  );
}
