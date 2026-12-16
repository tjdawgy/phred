// A button that opens the rear camera (or Photos) and hands back the picture.
// A real <input type="file"> inside a <label>, so iOS opens the camera from
// the tap itself. Reusable for a later barcode scanner.
import type { ReactNode } from 'react';

export function PhotoInput({ onPhoto, className = 'button primary', children }: { onPhoto: (file: File) => void; className?: string; children: ReactNode }) {
  return (
    <label className={`${className} photo-input`}>
      {children}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = ''; // the same photo can be picked again
          if (f) onPhoto(f);
        }}
      />
    </label>
  );
}
