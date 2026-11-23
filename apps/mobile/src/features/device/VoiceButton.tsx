import { t, tSpeech } from '@modu/copy';
import { space } from '@modu/ui';
import { AppText, Button } from '@modu/ui/native';
import { useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { announce } from '../../platform/a11y.ts';
import { listenOnce, voicePermission } from '../../platform/voice.ts';
import { firstCommand, type VoiceCommand } from './voice-commands.ts';

export function VoiceButton(props: { onCommand: (c: VoiceCommand) => void; testID?: string }) {
  const [listening, setListening] = useState(false);
  const [help, setHelp] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const onCommand = useRef(props.onCommand);
  useEffect(() => {
    onCommand.current = props.onCommand;
  }, [props.onCommand]);
  useEffect(() => () => stop.current?.(), []);

  const done = () => {
    setListening(false);
    stop.current = null;
  };
  useSpeechRecognitionEvent('result', (e) => {
    if (!e.isFinal) return;
    done();
    const cmd = firstCommand(e.results.map((r) => r.transcript));
    if (cmd) {
      setHelp(false);
      onCommand.current(cmd);
    } else {
      setHelp(true);
      announce(tSpeech('voice.help'));
    }
  });
  useSpeechRecognitionEvent('end', done);
  useSpeechRecognitionEvent('error', (e) => {
    done();
    if (e.error !== 'aborted') announce(t('voice.not_heard'));
  });

  const start = async () => {
    if (listening) return;
    if (!(await voicePermission())) {
      announce(t('voice.no_permission'));
      return;
    }
    setHelp(false);
    setListening(true);
    announce(t('voice.listening'));
    stop.current = listenOnce();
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
