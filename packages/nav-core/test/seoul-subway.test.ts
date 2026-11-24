import { describe, expect, it } from 'vitest';
import { groupSeoulSubwayArrivals } from '../src/seoul-subway.ts';

const now = Date.parse('2026-11-24T17:30:00Z');
const station = '서울';
const lines = ['1호선'];
const arriving = {
  statnNm: station,
  subwayId: '1001',
  updnLine: '상행',
  btrainNo: 'fixture-train',
  bstatnNm: 'fixture destination',
  ordkey: '010000',
  recptnDt: '2026-11-25 02:29:30',
  arvlCd: '0',
  barvlDt: '60',
};
const departed = {
  ...arriving,
  recptnDt: '2026-11-25 02:29:55',
  arvlCd: '2',
  barvlDt: '0',
  bstatnNm: '',
};

const visibleTrains = (rows: unknown[]) =>
  groupSeoulSubwayArrivals(rows, station, lines, now).groups.flatMap((group) => group.trains);

describe('Seoul subway arrival observations', () => {
  it('does not show an older countdown if the same train has departed', () => {
    expect(visibleTrains([arriving, departed])).toEqual([]);
    expect(visibleTrains([departed, arriving])).toEqual([]);
  });

  it('gives a departure priority over a countdown with the same timestamp', () => {
    const sameTimeDeparture = { ...departed, recptnDt: arriving.recptnDt };
    expect(visibleTrains([arriving, sameTimeDeparture])).toEqual([]);
    expect(visibleTrains([sameTimeDeparture, arriving])).toEqual([]);
  });

  it('preserves newer arrivals and other directions when a departure does not supersede them', () => {
    const earlierDeparture = { ...departed, recptnDt: '2026-11-25 02:29:19' };
    expect(visibleTrains([arriving, earlierDeparture])).toHaveLength(1);
    const oppositeDirection = { ...arriving, updnLine: '하행' };
    const response = groupSeoulSubwayArrivals([oppositeDirection, departed], station, lines, now);
    expect(response.groups.map(({ direction, trains }) => [direction, trains.length])).toEqual([
      ['상행', 0],
      ['하행', 1],
    ]);
  });
});
