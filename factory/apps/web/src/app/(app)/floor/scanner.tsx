"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { btnGhost, btnPrimary, input } from "@/components/ui";

type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;

export function Scanner() {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const running = useRef(false);
  const [camera, setCamera] = useState(false);
  const [message, setMessage] = useState("");
  function stop() {
    running.current = false;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }
  useEffect(() => () => stop(), []);
  async function start() {
    const Detector = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      setMessage("המצלמה אינה נתמכת כאן. אפשר להשתמש בסורק מקלדת או להזין קוד ידנית."); return;
    }
    try {
      const detector = new Detector({ formats: ["qr_code", "code_128", "code_39"] });
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      setCamera(true); setMessage(""); running.current = true;
      // Wait for the video element to render before starting detection.
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (!video.current) { stop(); setCamera(false); return; }
      video.current.srcObject = stream.current;
      await video.current.play();
      while (running.current && video.current) {
        const codes = await detector.detect(video.current);
        if (codes.length) {
          const value = codes[0]!.rawValue.trim().toUpperCase();
          stop(); setCamera(false);
          if (/^[A-Z0-9-]{3,80}$/.test(value)) router.push(`/floor?code=${encodeURIComponent(value)}`);
          else setMessage("הקוד לא מזוהה. יש להזין מזהה מקומי תקין.");
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } catch {
      stop(); setCamera(false); setMessage("המצלמה אינה זמינה. אפשר להמשיך בהזנה ידנית.");
    }
  }
  return <div className="space-y-3">
    <form action="/floor" method="get" className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 space-y-1"><span className="text-sm">קוד מסמך, יחידה או נשא</span>
        <input name="code" required maxLength={80} autoComplete="off" dir="ltr" className={input} placeholder="SO-DEMO-24" /></label>
      <button className={btnPrimary}>זיהוי קוד</button>
    </form>
    {camera ? <><video ref={video} muted playsInline className="max-h-72 w-full rounded-card bg-bg" />
      <button className={btnGhost} onClick={() => { stop(); setCamera(false); }}>עצירת מצלמה</button></>
      : <button className={btnGhost} onClick={start}>סריקה במצלמה</button>}
    {message && <p role="status" className="text-sm text-warning">{message}</p>}
  </div>;
}
