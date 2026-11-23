import { useEffect } from 'react';
import type { ApiClient } from '../../api/client.ts';
import { setVisionRunner } from './runner.ts';

export function VisionHost(_props: { client?: ApiClient }) {
  useEffect(() => {
    setVisionRunner(null);
  }, []);
  return null;
}
