"use client";

import { useEffect, useMemo, useRef } from "react";
import qrcode from "qrcode-generator";
import { PIXEL_SIZE, pixelColor } from "@/lib/game/pixels";

/** A pixel figure, drawn crisp at any size. */
export function Sprite({ pixels, size = 40, glow }: { pixels: string; size?: number; glow?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, PIXEL_SIZE, PIXEL_SIZE);
    for (let i = 0; i < pixels.length; i++) {
      const c = pixelColor(pixels[i]);
      if (!c) continue;
      ctx.fillStyle = c;
      ctx.fillRect(i % PIXEL_SIZE, Math.floor(i / PIXEL_SIZE), 1, 1);
    }
  }, [pixels]);
  return (
    <canvas
      ref={ref}
      width={PIXEL_SIZE}
      height={PIXEL_SIZE}
      className="sprite"
      style={{ width: size, height: size, filter: glow ? `drop-shadow(0 0 ${size / 8}px ${glow})` : undefined }}
      aria-hidden="true"
    />
  );
}

/** A QR code as SVG (dark on white, so every phone camera reads it). */
export function QrCode({ text, size = 168 }: { text: string; size?: number }) {
  const path = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
    return { d, n: n + 4 };
  }, [text]);
  return (
    <svg className="qr" width={size} height={size} viewBox={`0 0 ${path.n} ${path.n}`} shapeRendering="crispEdges" role="img" aria-label={text}>
      <rect width={path.n} height={path.n} fill="#fff" />
      <path d={path.d} fill="#000" />
    </svg>
  );
}
