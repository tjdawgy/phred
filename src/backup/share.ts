// The iOS share sheet ("Save to Files"), with a download-link fallback.

export type ShareResult = 'shared' | 'cancelled' | 'needs-tap' | 'unsupported';

/**
 * A File the share sheet accepts. Tries the proper type first, then plain
 * text (some browsers only share certain types); the name keeps its extension.
 */
export function shareableFile(name: string, text: string, types: string[]): File {
  for (const type of types) {
    const f = new File([text], name, { type });
    if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [f] })) return f;
  }
  return new File([text], name, { type: types[0] });
}

export function canShareFiles(files: File[]): boolean {
  return typeof navigator !== 'undefined' && !!navigator.canShare?.({ files });
}

/**
 * Opens the share sheet. "needs-tap": iOS wants a fresh tap (preparing the
 * file took too long), so the caller shows a button that calls this again.
 */
export async function shareFiles(files: File[], title: string): Promise<ShareResult> {
  if (!canShareFiles(files)) return 'unsupported';
  try {
    await navigator.share({ files, title });
    return 'shared';
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === 'AbortError') return 'cancelled';
    if (name === 'NotAllowedError') return 'needs-tap';
    throw err;
  }
}
