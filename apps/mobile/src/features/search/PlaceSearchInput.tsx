import { useEffect, useEffectEvent, useRef, useState, type ComponentRef } from 'react';
import { Platform, TextInput, type TextInputProps } from 'react-native';

type Props = TextInputProps & { value: string; onChangeText: (value: string) => void };

export function PlaceSearchInput({ value, onChangeText, ...props }: Props) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const composing = useRef(false);
  const finishedComposition = useRef<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const commit = useEffectEvent(onChangeText);

  useEffect(() => {
    if (finishedComposition.current !== value) finishedComposition.current = null;
  }, [value]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !input.current) return undefined;
    // React Native Web forwards the ref to the input, but filters composition props.
    const element = input.current as unknown as HTMLInputElement;
    const start = () => {
      composing.current = true;
      finishedComposition.current = null;
    };
    const finish = () => {
      if (!composing.current) return;
      composing.current = false;
      finishedComposition.current = element.value;
      setDraft(null);
      commit(element.value);
    };
    element.addEventListener('compositionstart', start);
    element.addEventListener('compositionend', finish);
    element.addEventListener('blur', finish);
    return () => {
      element.removeEventListener('compositionstart', start);
      element.removeEventListener('compositionend', finish);
      element.removeEventListener('blur', finish);
    };
  }, []);

  return (
    <TextInput
      {...props}
      ref={input}
      value={draft ?? value}
      onChangeText={(next) => {
        if (composing.current) {
          setDraft(next);
        } else {
          const finished = finishedComposition.current;
          finishedComposition.current = null;
          if (next !== finished) onChangeText(next);
        }
      }}
    />
  );
}
