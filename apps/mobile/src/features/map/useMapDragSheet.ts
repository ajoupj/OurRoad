import { useMotionDuration } from '@modu/ui/native';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';

const MAP_REST_MS = 100;
const MAX_RESTORE_WAIT_MS = 300;
const DRAG_END_WATCHDOG_MS = 3_000;

type Phase = 'idle' | 'dragging' | 'settling' | 'waitingForHide' | 'restoring';
type DragState = { phase: Phase; interaction: number };

function isHidden(phase: Phase): boolean {
  return phase === 'dragging' || phase === 'settling' || phase === 'waitingForHide';
}

export function useMapDragSheet(waitingForContent = false) {
  const [state, setState] = useState<DragState>({ phase: 'idle', interaction: 0 });
  const current = useRef(state);
  const focused = useRef(false);
  const lastDragActivity = useRef(0);
  const [progress] = useState(() => new Animated.Value(0));
  const hideComplete = useRef(false);
  const { phase, interaction } = state;
  const hidden = isHidden(phase);
  const restoring = phase === 'restoring';
  const duration = useMotionDuration('base');
  const restoringInteraction = restoring ? interaction : null;
  const presentationPhase = hidden ? 'hidden' : restoring ? 'restoring' : 'idle';

  const transition = useCallback((next: Phase, id = current.current.interaction) => {
    const updated = { phase: next, interaction: id };
    current.current = updated;
    setState(updated);
  }, []);
  const onDragStart = useCallback(() => {
    if (!focused.current) return;
    lastDragActivity.current = performance.now();
    const previous = current.current;
    if (previous.phase !== 'dragging') transition('dragging', previous.interaction + 1);
  }, [transition]);
  const onDragEnd = useCallback(() => {
    if (focused.current && current.current.phase === 'dragging') transition('settling');
  }, [transition]);
  const restore = useCallback(
    (id: number) => {
      if (
        focused.current &&
        current.current.interaction === id &&
        current.current.phase === 'settling'
      ) {
        transition(hideComplete.current ? 'restoring' : 'waitingForHide');
      }
    },
    [transition],
  );

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
        transition('idle', current.current.interaction + 1);
      };
    }, [transition]),
  );

  useEffect(() => {
    if (phase !== 'dragging') return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Repeated start notifications report movement without restarting the hide animation.
    const check = () => {
      if (current.current.interaction !== interaction || current.current.phase !== 'dragging')
        return;
      const remaining = DRAG_END_WATCHDOG_MS - (performance.now() - lastDragActivity.current);
      if (remaining > 0) timer = setTimeout(check, remaining);
      else onDragEnd();
    };
    check();
    return () => clearTimeout(timer);
  }, [interaction, onDragEnd, phase]);

  useEffect(() => {
    if (phase !== 'settling') return undefined;
    const timer = setTimeout(() => restore(interaction), MAX_RESTORE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [interaction, phase, restore]);

  useEffect(() => {
    if (phase !== 'settling' || waitingForContent) return undefined;
    const timer = setTimeout(() => restore(interaction), MAP_REST_MS);
    return () => clearTimeout(timer);
  }, [interaction, phase, restore, waitingForContent]);

  useEffect(() => {
    hideComplete.current = false;
    const toValue = hidden ? 1 : 0;
    const motionIsCurrent = () =>
      focused.current &&
      (hidden
        ? isHidden(current.current.phase)
        : current.current.phase === 'restoring' &&
          current.current.interaction === restoringInteraction);
    const finish = () => {
      if (!motionIsCurrent()) return;
      if (hidden) {
        hideComplete.current = true;
        if (current.current.phase === 'waitingForHide') transition('restoring');
      } else {
        transition('idle');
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
      // The location button follows the sheet height, which uses the native driver on Android.
      useNativeDriver: Platform.OS === 'android',
    });
    let completed = false;
    const complete = () => {
      if (completed) return;
      completed = true;
      clearTimeout(timer);
      finish();
    };
    const timer = setTimeout(() => {
      if (!motionIsCurrent()) return;
      motion.stop();
      progress.setValue(toValue);
      complete();
    }, duration + MAP_REST_MS);
    motion.start(({ finished }) => {
      if (finished) complete();
    });
    return () => {
      completed = true;
      clearTimeout(timer);
      motion.stop();
    };
  }, [duration, hidden, progress, restoring, restoringInteraction, transition]);

  return {
    presentation: { progress, phase: presentationPhase } as const,
    // Keep tiles behind the panel until it has finished sliding into place.
    mapUncovered: phase !== 'idle',
    onDragStart,
    onDragEnd,
  };
}
