export function remoteButtonSupported(): boolean {
  return false;
}
export function startRemoteButton(
  _onPress: () => void,
  _title: string,
  _now?: () => number,
): () => void {
  return () => {};
}
