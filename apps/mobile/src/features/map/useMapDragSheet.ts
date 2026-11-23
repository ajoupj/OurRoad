import { useMotionDuration } from '@modu/ui/native';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

const MAP_REST_MS = 100;
const MAX_RESTORE_WAIT_MS = 450;

type Phase = 'idle' | 'dragging' | 'settling' | 'waitingForHide' | 'restoring';

export function useMapDragSheet(waitingForContent = false) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress] = useState(() => new Animated.Value(0));
  const hideComplete = useRef(false);
  const duration = useMotionDuration('base') * 2;
  const hidden = phase === 'dragging' || phase === 'settling' || phase === 'waitingForHide';
  const restoring = phase === 'restoring';
  const presentationPhase = hidden ? 'hidden' : restoring ? 'restoring' : 'idle';
  const onDragStart = useCallback(() => setPhase('dragging'), []);
  const onDragEnd = useCallback(() => {
    setPhase((previous) => (previous === 'dragging' ? 'settling' : previous));
  }, []);
  const restore = useCallback(() => {
    const next = hideComplete.current ? 'restoring' : 'waitingForHide';
    setPhase((previous) => (previous === 'settling' ? next : previous));
  }, []);

  useFocusEffect(useCallback(() => () => setPhase('idle'), []));

  useEffect(() => {
    if (phase !== 'settling') return undefined;
    const timer = setTimeout(restore, MAX_RESTORE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [phase, restore]);

  useEffect(() => {
    if (phase !== 'settling' || waitingForContent) return undefined;
    const timer = setTimeout(restore, MAP_REST_MS);
    return () => clearTimeout(timer);
  }, [phase, restore, waitingForContent]);

  useEffect(() => {
    hideComplete.current = false;
    const toValue = hidden ? 1 : 0;
    const finish = () => {
      if (hidden) {
        hideComplete.current = true;
        setPhase((current) => (current === 'waitingForHide' ? 'restoring' : current));
      } else if (restoring) {
        setPhase((current) => (current === 'restoring' ? 'idle' : current));
      }
    };
    if (duration === 0 || (!hidden && !restoring)) {
      progress.setValue(toValue);
      finish();
      return undefined;
    }
    const motion = Animated.timing(progress, {
      toValue,
      duration,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: Platform.OS !== 'web',
    });
    motion.start(({ finished }) => {
      if (finished) finish();
    });
    return () => motion.stop();
  }, [duration, hidden, progress, restoring]);

  return {
    presentation: { progress, phase: presentationPhase } as const,
    // Keep tiles behind the panel until it has finished sliding into place.
    mapUncovered: phase !== 'idle',
    onDragStart,
    onDragEnd,
  };
}
