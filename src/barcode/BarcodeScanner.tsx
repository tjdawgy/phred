// Full-screen barcode scanner (D66), reusable (supplements now, Food v2 later):
// live rear-camera preview, a target box, the torch when the phone offers it,
// closes by itself on a read, and "Type barcode" for when the camera can't.
import { useEffect, useRef, useState } from 'react';
import { normalizeBarcode, type Barcode } from './barcode';
import { zxingEngine, type BarcodeEngine } from './engine';

/** How often a frame is decoded (ms). */
const FRAME_MS = 150;
/** The middle of the frame that is decoded: the target box with room to spare. */
const CROP_W = 0.9;
const CROP_H = 0.5;
/** Decoded frames are scaled down to at most this width (speed). */
const MAX_DECODE_W = 1280;

type CameraState = { kind: 'starting' } | { kind: 'live' } | { kind: 'error'; message: string };

export function BarcodeScanner(props: { onCode: (b: Barcode) => void; onClose: () => void; engine?: BarcodeEngine; hint?: string }) {
  const engine = props.engine ?? zxingEngine;
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<CameraState>({ kind: 'starting' });
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | null>(null);
  const [torch, setTorch] = useState<null | boolean>(null); // null = not offered
  const track = useRef<MediaStreamTrack | null>(null);
  const done = useRef(false);
  const onCode = useRef(props.onCode);
  onCode.current = props.onCode;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let stopped = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const finish = (b: Barcode) => {
      if (done.current) return;
      done.current = true;
      stop();
      onCode.current(b);
    };

    const tick = async () => {
      if (stopped) return;
      const v = video.current;
      try {
        if (v && ctx && v.readyState >= 2 && v.videoWidth > 0) {
          const sw = Math.round(v.videoWidth * CROP_W);
          const sh = Math.round(v.videoHeight * CROP_H);
          const sx = Math.round((v.videoWidth - sw) / 2);
          const sy = Math.round((v.videoHeight - sh) / 2);
          const scale = Math.min(1, MAX_DECODE_W / sw);
          canvas.width = Math.round(sw * scale);
          canvas.height = Math.round(sh * scale);
          ctx.drawImage(v, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
          const found = await engine.decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
          if (found) {
            const n = normalizeBarcode(found.text, found.format);
            if (n.ok) return finish(n.barcode);
          }
        }
      } catch (err) {
        if (!stopped) setCamera({ kind: 'error', message: `The barcode reader couldn't start: ${err instanceof Error ? err.message : String(err)}` });
        return;
      }
      if (!stopped) timer = window.setTimeout(tick, FRAME_MS);
    };

    function stop() {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
    }

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamera({ kind: 'error', message: "The camera isn't available here. Type the barcode instead." });
        setTyping(true);
        return;
      }
      try {
        const [s] = await Promise.all([
          navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          }),
          engine.load(),
        ]);
        if (stopped) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const t = s.getVideoTracks()[0] ?? null;
        track.current = t;
        const caps = (t?.getCapabilities?.() ?? {}) as MediaTrackCapabilities & { torch?: boolean };
        if (caps.torch) setTorch(false);
        const v = video.current!;
        v.srcObject = s;
        await v.play().catch(() => undefined);
        setCamera({ kind: 'live' });
        tick();
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        const message =
          name === 'NotAllowedError' || name === 'SecurityError'
            ? 'Phred isn’t allowed to use the camera. Allow it (Settings → Safari → Camera, or tap Allow when asked), or type the barcode.'
            : name === 'NotFoundError' || name === 'OverconstrainedError'
              ? 'No camera found. Type the barcode instead.'
              : `The camera couldn't start: ${err instanceof Error ? err.message : String(err)}`;
        setCamera({ kind: 'error', message });
        setTyping(true);
      }
    })();

    return stop;
  }, [engine]);

  const toggleTorch = async () => {
    const t = track.current;
    if (!t || torch == null) return;
    try {
      await t.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  };

  const submitTyped = () => {
    const n = normalizeBarcode(typed);
    if (!n.ok) return setTypedError(n.error);
    if (done.current) return;
    done.current = true;
    track.current?.stop();
    props.onCode(n.barcode);
  };

  return (
    <div className="scanner" role="dialog" aria-label="Scan barcode">
      <video ref={video} className="scanner-video" playsInline muted autoPlay />
      {camera.kind === 'live' && !typing && <div className="scanner-target" aria-hidden />}
      <div className="scanner-top">
        <span className="scanner-title">Scan barcode</span>
        <button className="sheet-close scanner-close" onClick={props.onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="scanner-bottom">
        {camera.kind === 'starting' && <p className="scanner-note">Starting the camera…</p>}
        {camera.kind === 'live' && !typing && <p className="scanner-note">{props.hint ?? 'Hold the barcode inside the box. It reads by itself.'}</p>}
        {camera.kind === 'error' && <p className="scanner-note error">{camera.message}</p>}
        {typing ? (
          <div className="scanner-type">
            <label className="field">
              <span className="label">Barcode (the numbers under the bars)</span>
              <input
                className="text"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                value={typed}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setTypedError(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && submitTyped()}
                placeholder="0 31604 02616 5"
              />
            </label>
            {typedError && <p className="error small-text">{typedError}</p>}
            <button className="button primary" disabled={!typed.trim()} onClick={submitTyped}>
              Look up
            </button>
          </div>
        ) : (
          <div className="button-row">
            {torch != null && (
              <button className={`button secondary small${torch ? ' on' : ''}`} onClick={toggleTorch} aria-pressed={torch}>
                {torch ? 'Light off' : 'Light on'}
              </button>
            )}
            <button className="button secondary small" onClick={() => setTyping(true)}>
              Type barcode
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
