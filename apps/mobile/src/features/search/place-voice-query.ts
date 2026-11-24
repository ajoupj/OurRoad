const FIELD_PREFIX = /^(?:목적지|도착지|출발지)(?:(?:는|가|를)?\s+|\s*[:,]\s*)/u;
const REQUEST_END =
  /\s*(?:가는\s*(?:길|법|방법)(?:을)?(?:\s*(?:찾아|알려|안내해)\s*(?:줘(?:요)?|주세요))?|(?:\s+길\s*안내해|찾아|알려|안내해|데려다|가)\s*(?:줘(?:요)?|주세요)|가고\s*싶(?:어요|어|습니다)|길\s*찾기)$/u;
const PLACE_ENDING =
  /(역|학교|대학|병원|시청|구청|공원|도서관|터미널|정류장|마트|아파트)(?:로|에|이요|요|이에요|예요|입니다)$/u;

export function spokenPlaceQuery(transcript: string): string {
  const text = transcript
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/[\s.!?…。，！？]+$/u, '');
  const named = text.replace(FIELD_PREFIX, '');
  const request = REQUEST_END.exec(named);
  const place = (request ? named.slice(0, request.index) : named).trim();
  return place
    .replace(/(?:으로|까지)$/u, '')
    .replace(PLACE_ENDING, '$1')
    .trim();
}
