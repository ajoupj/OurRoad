export interface PhotoFileButtonProps {
  disabled?: boolean;
  onPicked: (uri: string, size: { width: number; height: number }) => void;
  onError: () => void;
}

export const HAS_PHOTO_FILE_FALLBACK = false;

export function PhotoFileButton(_props: PhotoFileButtonProps): null {
  return null;
}
