import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioStatus,
} from 'expo-audio';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const SILENCE = require('../../assets/sounds/silence.wav') as number;
const QUIET_MS = 3000;

export function remoteButtonSupported(): boolean {
  return true;
}

export function startRemoteButton(
  onPress: () => void,
  title: string,
  now: () => number = Date.now,
): () => void {
  let player: AudioPlayer | null = null;
  let stopped = false;
  let wasPlaying = false;
  let lastPress = -Infinity;
  void (async () => {
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: 'doNotMix',
      });
      if (stopped) return;
      const p = createAudioPlayer(SILENCE);
      player = p;
      p.loop = true;
      p.addListener('playbackStatusUpdate', (s: AudioStatus) => {
        if (stopped) return;
        const was = wasPlaying;
        wasPlaying = s.playing;
        if (was && !s.playing) {
          const at = now();
          if (at - lastPress >= QUIET_MS) {
            lastPress = at;
            onPress();
          }
          p.play();
        }
      });
      p.play();
      p.setActiveForLockScreen(true, { title, artist: '모두의 길' });
    } catch {
      /* 무시 */
    }
  })();
  return () => {
    stopped = true;
    try {
      player?.setActiveForLockScreen(false);
      player?.pause();
      player?.remove();
    } catch {
      /* 무시 */
    }
    player = null;
    void setAudioModeAsync({
      interruptionMode: 'mixWithOthers',
      shouldPlayInBackground: false,
    }).catch(() => undefined);
  };
}
