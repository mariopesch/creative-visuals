"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { CHARACTERS, EMPTY_PIXELS, PIXEL_PALETTE, PIXEL_SIZE, SPECIALS, cleanName, pixelColor } from "@/lib/game/pixels";
import { uid } from "@/lib/geometry";
import type { PixelCharacter, SpecialKind } from "@/lib/types";
import { Sprite } from "./Sprite";

type Tool = "pen" | "eraser" | "fill";

/** Draw your own pixel figure: 12 × 12 pixels, a fixed palette, mirror mode for symmetric figures. */
export default function PixelEditor({
  initial,
  onSave,
  onCancel,
  onDelete,
}: {
  initial?: PixelCharacter | null;
  onSave: (c: PixelCharacter) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const t = useT();
  const [pixels, setPixels] = useState(initial?.pixels ?? EMPTY_PIXELS);
  const [name, setName] = useState(initial?.name ?? "");
  const [special, setSpecial] = useState<SpecialKind>(initial?.special ?? "ball");
  const [color, setColor] = useState("m");
  const [tool, setTool] = useState<Tool>("pen");
  const [mirror, setMirror] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState(26);
  const painting = useRef<string | null>(null);
  const history = useRef<string[]>([]);

  // fit the grid into the space we have
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const fit = () => {
      const avail = Math.min(wrap.clientWidth, window.innerHeight * 0.55, 420);
      setCell(Math.max(14, Math.floor(avail / PIXEL_SIZE)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const size = cell * PIXEL_SIZE;
    ctx.clearRect(0, 0, size, size);
    for (let i = 0; i < PIXEL_SIZE * PIXEL_SIZE; i++) {
      const x = (i % PIXEL_SIZE) * cell;
      const y = Math.floor(i / PIXEL_SIZE) * cell;
      const col = pixelColor(pixels[i]);
      // empty pixels as a dark checkerboard (= no light)
      ctx.fillStyle = col ?? (((i % PIXEL_SIZE) + Math.floor(i / PIXEL_SIZE)) % 2 ? "#15171b" : "#1d2025");
      ctx.fillRect(x, y, cell, cell);
    }
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let k = 1; k < PIXEL_SIZE; k++) {
      ctx.beginPath();
      ctx.moveTo(k * cell + 0.5, 0);
      ctx.lineTo(k * cell + 0.5, size);
      ctx.moveTo(0, k * cell + 0.5);
      ctx.lineTo(size, k * cell + 0.5);
      ctx.stroke();
    }
    if (mirror) {
      ctx.strokeStyle = "rgba(110,231,200,0.5)";
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(size / 2, 0);
      ctx.lineTo(size / 2, size);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [pixels, cell, mirror]);

  const remember = () => {
    history.current = [...history.current.slice(-40), pixels];
  };

  const cellAt = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const cx = Math.floor(((e.clientX - r.left) / r.width) * PIXEL_SIZE);
    const cy = Math.floor(((e.clientY - r.top) / r.height) * PIXEL_SIZE);
    if (cx < 0 || cy < 0 || cx >= PIXEL_SIZE || cy >= PIXEL_SIZE) return null;
    return { cx, cy };
  };

  const paint = (cx: number, cy: number, value: string) => {
    setPixels((prev) => {
      const arr = prev.split("");
      arr[cy * PIXEL_SIZE + cx] = value;
      if (mirror) arr[cy * PIXEL_SIZE + (PIXEL_SIZE - 1 - cx)] = value;
      return arr.join("");
    });
  };

  const fill = (cx: number, cy: number, value: string) => {
    setPixels((prev) => {
      const arr = prev.split("");
      const from = arr[cy * PIXEL_SIZE + cx];
      if (from === value) return prev;
      const stack = [[cx, cy]];
      while (stack.length) {
        const [x, y] = stack.pop()!;
        if (x < 0 || y < 0 || x >= PIXEL_SIZE || y >= PIXEL_SIZE || arr[y * PIXEL_SIZE + x] !== from) continue;
        arr[y * PIXEL_SIZE + x] = value;
        stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
      }
      return arr.join("");
    });
  };

  const onDown = (e: React.PointerEvent) => {
    const at = cellAt(e);
    if (!at) return;
    capture(e);
    remember();
    const value = tool === "eraser" ? "." : color;
    if (tool === "fill") {
      fill(at.cx, at.cy, value);
      return;
    }
    painting.current = value;
    paint(at.cx, at.cy, value);
  };

  const onMove = (e: React.PointerEvent) => {
    if (painting.current === null) return;
    const at = cellAt(e);
    if (at) paint(at.cx, at.cy, painting.current);
  };

  const onUp = () => {
    painting.current = null;
  };

  const undo = () => {
    const prev = history.current.pop();
    if (prev) setPixels(prev);
  };

  const empty = !/[^.]/.test(pixels);
  const save = () => {
    if (empty) return;
    onSave({ id: initial?.id ?? uid("f"), name: cleanName(name) || t("pixel.defaultName"), pixels, special });
  };

  return (
    <div className="pixel-editor">
      <div className="pixel-main">
        <div className="pixel-grid-wrap" ref={wrapRef}>
          <canvas
            ref={canvasRef}
            className="pixel-grid"
            width={cell * PIXEL_SIZE}
            height={cell * PIXEL_SIZE}
            style={{ width: cell * PIXEL_SIZE, height: cell * PIXEL_SIZE }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          />
        </div>
        <div className="pixel-side">
          <div className="pixel-preview" aria-label={t("pixel.preview")}>
            <div className="pixel-preview-fig">
              <Sprite pixels={pixels} size={84} glow="#6EE7C8" />
            </div>
          </div>
          <input
            className="text-input"
            value={name}
            maxLength={14}
            placeholder={t("pixel.name")}
            aria-label={t("pixel.name")}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
      </div>

      <div className="pixel-colors" role="radiogroup" aria-label={t("effects.color")}>
        {PIXEL_PALETTE.map((p) => (
          <button
            key={p.key}
            role="radio"
            aria-checked={color === p.key && tool !== "eraser"}
            aria-label={p.color}
            className={`pixel-color${color === p.key && tool !== "eraser" ? " on" : ""}`}
            style={{ background: p.color }}
            onClick={() => {
              setColor(p.key);
              if (tool === "eraser") setTool("pen");
            }}
          />
        ))}
      </div>

      <div className="switch" role="radiogroup">
        {(["pen", "fill", "eraser"] as Tool[]).map((k) => (
          <button key={k} role="radio" aria-checked={tool === k} className={tool === k ? "on" : ""} onClick={() => setTool(k)}>
            {t(`pixel.tool.${k}`)}
          </button>
        ))}
      </div>

      <div className="row">
        <button className={`chip${mirror ? " on" : ""}`} aria-pressed={mirror} onClick={() => setMirror(!mirror)}>
          {t("pixel.mirror")}
        </button>
        <button className="ghost" onClick={undo}>
          {t("tool.undo")}
        </button>
        <button
          className="ghost"
          onClick={() => {
            remember();
            setPixels(EMPTY_PIXELS);
          }}
        >
          {t("pixel.clear")}
        </button>
      </div>

      <div className="section">
        <p className="lbl">{t("pixel.special")}</p>
        <div className="special-grid" role="radiogroup" aria-label={t("pixel.special")}>
          {SPECIALS.map((k) => (
            <button key={k} role="radio" aria-checked={special === k} className={`chip special-chip${special === k ? " on" : ""}`} onClick={() => setSpecial(k)}>
              <b>{t(`special.${k}`)}</b>
              <span>{t(`special.${k}.hint`)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="section">
        <p className="lbl">{t("pixel.templates")}</p>
        <div className="pixel-templates">
          {CHARACTERS.map((c) => (
            <button
              key={c.id}
              className="fig-tile"
              aria-label={c.name}
              title={c.name}
              onClick={() => {
                remember();
                setPixels(c.pixels);
                if (c.special) setSpecial(c.special);
              }}
            >
              <Sprite pixels={c.pixels} size={34} />
            </button>
          ))}
        </div>
      </div>

      <div className="row">
        <button className="primary" disabled={empty} onClick={save}>
          {t("pixel.save")}
        </button>
        <button className="ghost" onClick={onCancel}>
          {t("rename.cancel")}
        </button>
        {onDelete && (
          <button className="ghost danger" onClick={onDelete}>
            {t("pixel.delete")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Keep getting the pointer's events when it leaves the element (may throw for pointers that are already gone). */
function capture(e: React.PointerEvent) {
  try {
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
}
