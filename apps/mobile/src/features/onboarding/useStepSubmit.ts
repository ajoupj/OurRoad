import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

export function useStepSubmit() {
  const pending = useRef<symbol | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'failed'>('idle');

  useFocusEffect(
    useCallback(() => {
      setStatus('idle');
      return () => {
        pending.current = null;
      };
    }, []),
  );

  const submit = async (save: () => Promise<void>, onSaved: () => void) => {
    if (pending.current) return;
    const operation = Symbol();
    pending.current = operation;
    setStatus('saving');
    try {
      await save();
      if (pending.current === operation) onSaved();
    } catch {
      if (pending.current === operation) {
        pending.current = null;
        setStatus('failed');
      }
    }
  };

  return { submit, saving: status === 'saving', failed: status === 'failed' };
}
