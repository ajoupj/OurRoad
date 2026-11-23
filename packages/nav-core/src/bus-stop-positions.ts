const positions = new Map([
  // OSM platform 7213601779, cross-checked with Kakao Maps for 03195.
  [
    '202000106',
    {
      code: '03195',
      gbis: { lat: 37.2673667, lng: 127.0008833 },
      position: { lat: 37.267347, lng: 127.0008422 },
    },
  ],
  // OSM platform 7213601776, cross-checked with the separate 03017 stop.
  [
    '202000219',
    {
      code: '03017',
      gbis: { lat: 37.2674667, lng: 127.0009167 },
      position: { lat: 37.2674459, lng: 127.0008489 },
    },
  ],
  // OSM platform 6286182952, cross-checked with Kakao Maps for 03164.
  [
    '202000224',
    {
      code: '03164',
      gbis: { lat: 37.2673, lng: 127.0033667 },
      position: { lat: 37.2673365, lng: 127.0033445 },
    },
  ],
  // Seongnam shelter inventory (15077307), corroborated by OSM platform 8870613456.
  [
    '206000305',
    {
      code: '07159',
      gbis: { lat: 37.3954667, lng: 127.1234333 },
      position: { lat: 37.395517, lng: 127.123417 },
    },
  ],
  // OSM platform 9073015397, corroborated by the Goyang inventory and Kakao Maps.
  [
    '219000653',
    {
      code: '20633',
      gbis: { lat: 37.667, lng: 126.73585 },
      position: { lat: 37.6670911, lng: 126.735792 },
    },
  ],
  // Gunpo shelter inventory (3071408), corroborated by OSM platform 4987423832.
  [
    '225000145',
    {
      code: '26034',
      gbis: { lat: 37.3521667, lng: 126.9284167 },
      position: { lat: 37.352032, lng: 126.928474 },
    },
  ],
]);

export function correctedBusStopPosition(
  stationId: string,
  stopCode: string | null,
  lat: number,
  lng: number,
) {
  const point = positions.get(stationId);
  // Retain a new GBIS position if the provider moves this stop after review.
  if (!point || point.code !== stopCode || point.gbis.lat !== lat || point.gbis.lng !== lng)
    return undefined;
  return point.position;
}
