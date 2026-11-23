import { Asset } from 'expo-asset';

export async function readWalkingAsset(moduleId: number): Promise<Uint8Array> {
  const uri = Asset.fromModule(moduleId).uri;
  const response = await fetch(uri);
  if (!response.ok) throw new Error('The hosted walking data could not be loaded.');
  return new Uint8Array(await response.arrayBuffer());
}
