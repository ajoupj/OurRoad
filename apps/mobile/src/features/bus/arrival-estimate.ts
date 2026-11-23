import { t, tSpeech } from '@modu/copy';

export function arrivalEta(
  secondsAtFetch: number,
  precision: 'seconds' | 'minutes' | undefined | null,
  elapsed: number,
) {
  const seconds = precision === 'seconds' ? Math.max(0, secondsAtFetch - elapsed) : secondsAtFetch;
  if (seconds === 0) {
    const soon = t('bus.home.arrival_soon');
    return { screen: soon, speech: soon };
  }
  if (precision !== 'seconds') {
    const min = Math.ceil(seconds / 60);
    return {
      screen: t('bus.home.arrival_in', { min }),
      speech: tSpeech('bus.home.arrival_in', { min }),
    };
  }
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  if (min === 0) {
    return {
      screen: t('bus.home.arrival_seconds', { sec }),
      speech: tSpeech('bus.home.arrival_seconds', { sec }),
    };
  }
  return {
    screen: t('bus.home.arrival_countdown', { min, sec: String(sec).padStart(2, '0') }),
    speech: tSpeech('bus.home.arrival_countdown', { min, sec }),
  };
}
