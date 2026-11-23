import { useEffect, useState } from 'react';

export function useArrivalClock(running: boolean, reference = 0): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      timer = setTimeout(tick, 1000 - (Math.max(0, time - reference) % 1000));
    };
    let timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [reference, running]);
  return now;
}
