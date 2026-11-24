export type VoiceCommand = 'REPEAT' | 'REMAINING' | 'STOP' | 'BUS_WHEN';

const RULES: readonly [VoiceCommand, RegExp][] = [
  [
    'BUS_WHEN',
    /^버스(?:가|는)?(?:(?:언제|몇분(?:뒤|후)?|어디(?:쯤)?(?:에)?)(?:와|오(?:니|나요)|왔어|있어|이야|도착(?:해|하나요)?|남(?:았어|았나요))?|와|오나요|왔어)(?:요)?$/u,
  ],
  [
    'STOP',
    /^(?:(?:길|경로)?안내(?:를)?)?(?:멈춰|멈추세요|그만(?:해)?|끝(?:내)?|종료(?:해)?|중지(?:해)?)(?:줘(?:요)?|주세요|요)?$/u,
  ],
  [
    'REMAINING',
    /^(?:목적지까지)?(?:(?:얼마(?:나)?|몇(?:분|초|미터|킬로미터|걸음))(?:나)?(?:더)?(?:남(?:았(?:어|나(?:요)?|니|습니까)|아)?|가야(?:해|돼)|걸려)?|남은(?:거리|시간)(?:를|을)?(?:(?:알려|말해)(?:줘|주세요)?)?)(?:요)?$/u,
  ],
  [
    'REPEAT',
    /^(?:안내(?:를)?|방금(?:안내(?:를)?)?)?(?:다시(?:말해|들려|알려|읽어|안내해)?|한번(?:만)?더(?:말해|들려|알려|읽어|안내해)?|뭐라고(?:했어|했나요)?)(?:줘(?:요)?|주세요|요)?$/u,
  ],
];

const NEGATED =
  /(?:지(?:는|도)?(?:마|마요|마세요|말아|말아줘(?:요)?|말아주세요|말고|않아(?:요)?)|안(?:돼(?:요)?|됩니다|해(?:요)?|할래))$/u;

const squash = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}~]/gu, '');

export function matchVoiceCommand(text: string): VoiceCommand | null {
  const utterance = squash(text);
  return RULES.find(([, pattern]) => pattern.test(utterance))?.[0] ?? null;
}

export function firstCommand(transcripts: readonly string[]): VoiceCommand | null {
  for (const s of transcripts) {
    if (NEGATED.test(squash(s))) return null;
    const c = matchVoiceCommand(s);
    if (c) return c;
  }
  return null;
}
