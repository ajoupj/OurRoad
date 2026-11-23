import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

export async function readWalkingAsset(moduleId: number): Promise<Uint8Array> {
  const asset = await Asset.fromModule(moduleId).downloadAsync();
  if (!asset.localUri) throw new Error('The packaged walking data could not be loaded.');
  return new File(asset.localUri).bytes();
}
