import { t } from '@modu/copy';
import { Button } from '@modu/ui/native';
import { useRef } from 'react';
import type { PhotoFileButtonProps } from './PhotoFileButton.tsx';

export const HAS_PHOTO_FILE_FALLBACK = true;

export function PhotoFileButton(props: PhotoFileButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        testID="photo-file"
        label={t('report.camera.file_fallback')}
        disabled={props.disabled}
        onPress={() => input.current?.click()}
      />
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (!file) return;
          const url = URL.createObjectURL(file);
          const img = new Image();
          img.onload = () =>
            props.onPicked(url, { width: img.naturalWidth, height: img.naturalHeight });
          img.onerror = () => {
            URL.revokeObjectURL(url);
            props.onError();
          };
          img.src = url;
        }}
      />
    </>
  );
}
