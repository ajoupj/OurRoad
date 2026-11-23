export type VoiceCommand = 'REPEAT' | 'REMAINING' | 'STOP' | 'BUS_WHEN';

const RULES: readonly [VoiceCommand, readonly string[]][] = [
  ['BUS_WHEN', ['버스언제', '버스몇분', '버스어디', '버스와']],
  ['STOP', ['안내멈춰', '안내그만', '안내끝', '안내종료', '멈춰', '그만해']],
  ['REMAINING', ['얼마나남', '몇분남', '남은거리', '남은시간', '얼마나더', '얼마남']],
  ['REPEAT', ['다시말해', '다시들려', '한번더', '뭐라고', '다시']],
];

const squash = (s: string) => s.replace(/[\s.,!?~·'"]/g, '');

export function matchVoiceCommand(text: string): VoiceCommand | null {
  const t = squash(text);
  if (!t) return null;
  for (const [cmd, words] of RULES) if (words.some((w) => t.includes(w))) return cmd;
  return null;
}

export function firstCommand(transcripts: readonly string[]): VoiceCommand | null {
  for (const s of transcripts) {
    const c = matchVoiceCommand(s);
    if (c) return c;
  }
  return null;
}
