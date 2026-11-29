import { useEffect, useRef, useState } from "react";
import { CameraOff } from "lucide-react";

// Live camera view that reads QR codes. Uses the browser's BarcodeDetector where it exists
// (Chrome on Android) and the jsQR library elsewhere (iPhone Safari, Firefox).
// Phone browsers only give camera access on https:// pages (or localhost).
// onScan(text) is called once per code; the same code is ignored for `repeatMs`.
export default function QrScanner({ onScan, paused = false, repeatMs = 3000 }) {
  const video = useRef(null);
  const last = useRef({ text: "", at: 0 });
  const cb = useRef(onScan);
  cb.current = onScan;
  const [error, setError] = useState(null);

  useEffect(() => {
    if (paused) return;
    let stream;
    let stop = false;
    let timer;
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("2d", { willReadFrequently: true });

    (async () => {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError("The camera only works on an https:// address. Type the code below instead.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      } catch (e) {
        setError(e.name === "NotAllowedError" ? "Camera access is blocked. Allow it in the browser's site settings, then reload." : "No camera found. Type the code below instead.");
        return;
      }
      if (stop) return stream.getTracks().forEach((t) => t.stop());
      setError(null);
      const v = video.current;
      v.srcObject = stream;
      await v.play().catch(() => {});

      let detect;
      if ("BarcodeDetector" in window && (await window.BarcodeDetector.getSupportedFormats?.())?.includes("qr_code")) {
        const d = new window.BarcodeDetector({ formats: ["qr_code"] });
        detect = async () => (await d.detect(v))[0]?.rawValue ?? null;
      } else {
        const jsQR = (await import("jsqr")).default;
        detect = async () => {
          const w = v.videoWidth;
          const h = v.videoHeight;
          if (!w || !h) return null;
          // Scale down: faster, and QR labels are large in the picture
          const k = Math.min(1, 640 / Math.max(w, h));
          canvas.width = Math.round(w * k);
          canvas.height = Math.round(h * k);
          g.drawImage(v, 0, 0, canvas.width, canvas.height);
          const img = g.getImageData(0, 0, canvas.width, canvas.height);
          return jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" })?.data ?? null;
        };
      }

      const loop = async () => {
        if (stop) return;
        try {
          const text = v.readyState >= 2 ? await detect() : null;
          const now = Date.now();
          if (text && (text !== last.current.text || now - last.current.at > repeatMs)) {
            last.current = { text, at: now };
            navigator.vibrate?.(60);
            cb.current(text);
          }
        } catch {
          // a frame that could not be read; try the next one
        }
        timer = setTimeout(loop, 150);
      };
      loop();
    })();

    return () => {
      stop = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [paused, repeatMs]);

  if (error)
    return (
      <div className="qr-view qr-off" role="status">
        <CameraOff size={28} aria-hidden="true" />
        <p>{error}</p>
      </div>
    );
  return (
    <div className="qr-view">
      <video ref={video} muted playsInline aria-label="Camera: point it at a QR label" />
      <span className="qr-frame" aria-hidden="true" />
      {paused && <span className="qr-paused">Paused</span>}
    </div>
  );
}
