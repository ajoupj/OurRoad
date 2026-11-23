export async function lightAvailable(): Promise<boolean> {
  return false;
}
export function watchLight(_onLux: (lux: number, at: number) => void): () => void {
  return () => {};
}
