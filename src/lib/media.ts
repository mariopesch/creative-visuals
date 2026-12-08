"use client";

/**
 * Pictures, GIFs and videos for the "Bild & Video" effect.
 *
 * The files are too big for localStorage, so they live in IndexedDB (database
 * `lichtwerk`, store `media`, key = asset id). The project only keeps a small
 * `MediaAsset` (name, kind, thumbnail). The output window is on the same
 * origin and reads the same database, so only the id travels over the sync
 * channel. Exported project files carry the files as data URLs.
 */
import { decodeGif, gifFrame, type Gif } from "./gif";
import { uid } from "./geometry";
import type { MediaAsset, MediaKind, Project } from "./types";

interface StoredMedia {
  id: string;
  kind: MediaKind;
  blob: Blob;
}

/* ---------- IndexedDB ---------- */

const DB_NAME = "lichtwerk";
const STORE = "media";
let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        t.oncomplete = () => resolve(req.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

const putMedia = (m: StoredMedia) => tx("readwrite", (s) => s.put(m));
const getMedia = (id: string) => tx<StoredMedia | undefined>("readonly", (s) => s.get(id));

/** Remove files that no asset of the project points to any more (e.g. after "Neues Projekt"). */
export async function pruneMedia(project: Project) {
  try {
    const keep = new Set((project.media ?? []).map((m) => m.id));
    const keys = await tx("readonly", (s) => s.getAllKeys());
    for (const k of keys) if (typeof k === "string" && !keep.has(k)) await tx("readwrite", (s) => s.delete(k));
  } catch {
    /* storage unavailable */
  }
}

/* ---------- adding files ---------- */

export const MAX_VIDEO_BYTES = 150 * 1024 * 1024;
const MAX_IMAGE_SIDE = 1920;
const THUMB = 160;

export function kindOf(file: Blob): MediaKind | null {
  if (file.type === "image/gif") return "gif";
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  return null;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = url;
  });
}

function canvasOf(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function thumbOf(src: CanvasImageSource, w: number, h: number): string {
  const s = Math.min(1, THUMB / Math.max(w, h));
  const c = canvasOf(w * s, h * s);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  try {
    return c.toDataURL("image/jpeg", 0.7);
  } catch {
    return "";
  }
}

function toBlob(c: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("blob"))), type, 0.88));
}

/** First picture of a video (for the thumbnail). Gives up after a few seconds. */
function videoThumb(url: string): Promise<string> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    const done = (s: string) => {
      clearTimeout(timer);
      v.removeAttribute("src");
      v.load();
      resolve(s);
    };
    const timer = setTimeout(() => done(""), 5000);
    v.onloadeddata = () => {
      v.currentTime = Math.min(0.5, (v.duration || 1) / 2);
    };
    v.onseeked = () => done(v.videoWidth ? thumbOf(v, v.videoWidth, v.videoHeight) : "");
    v.onerror = () => done("");
    v.src = url;
  });
}

export class MediaError extends Error {
  constructor(public reason: "type" | "size" | "broken" | "storage") {
    super(reason);
  }
}

/**
 * Store a file the kids picked and describe it. Big photos are scaled down
 * (they are projected, not printed). Throws a `MediaError`.
 */
export async function addMediaFile(file: File): Promise<MediaAsset> {
  const kind = kindOf(file);
  if (!kind) throw new MediaError("type");
  if (file.size > MAX_VIDEO_BYTES) throw new MediaError("size");
  const id = uid("m");
  const url = URL.createObjectURL(file);
  let blob: Blob = file;
  let thumb = "";
  try {
    if (kind === "video") {
      thumb = await videoThumb(url);
    } else {
      const img = await loadImage(url).catch(() => {
        throw new MediaError("broken");
      });
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      thumb = thumbOf(img, w, h);
      if (kind === "image" && Math.max(w, h) > MAX_IMAGE_SIDE) {
        const s = MAX_IMAGE_SIDE / Math.max(w, h);
        const c = canvasOf(w * s, h * s);
        c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
        blob = await toBlob(c, file.type === "image/png" ? "image/png" : "image/jpeg").catch(() => file);
      }
    }
  } finally {
    URL.revokeObjectURL(url);
  }
  try {
    await putMedia({ id, kind, blob });
  } catch {
    throw new MediaError("storage");
  }
  const name = file.name.replace(/\.[^.]+$/, "").slice(0, 40) || kind;
  return { id, name, kind, thumb };
}

/* ---------- export / import ---------- */

type ExportedAsset = MediaAsset & { data?: string };

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

/** The project with its files embedded, for "Exportieren". Assets whose file is gone are dropped. */
export async function projectWithMedia(p: Project): Promise<Project> {
  if (!p.media?.length) return p;
  const media: ExportedAsset[] = [];
  for (const a of p.media) {
    const stored = await getMedia(a.id).catch(() => undefined);
    if (stored) media.push({ ...a, data: await blobToDataUrl(stored.blob) });
  }
  return { ...p, media };
}

/** Store the files embedded in an imported project and strip them from it. */
export async function importMedia<P extends Project>(p: P): Promise<P> {
  if (!Array.isArray(p.media)) return p;
  const media: MediaAsset[] = [];
  for (const a of p.media as ExportedAsset[]) {
    if (!a || typeof a.id !== "string") continue;
    const kind: MediaKind = a.kind === "gif" || a.kind === "video" ? a.kind : "image";
    if (typeof a.data === "string" && a.data.startsWith("data:")) {
      try {
        const blob = await (await fetch(a.data)).blob();
        await putMedia({ id: a.id, kind, blob });
      } catch {
        continue;
      }
    }
    media.push({ id: a.id, name: String(a.name ?? kind), kind, thumb: typeof a.thumb === "string" ? a.thumb : "" });
  }
  return { ...p, media };
}

/* ---------- playback ---------- */

type Entry =
  | { state: "loading" }
  | { state: "missing"; retryAt: number; tries: number }
  | { state: "image"; img: HTMLImageElement }
  | { state: "gif"; gif: Gif }
  | { state: "video"; video: HTMLVideoElement; url: string; sync: VideoSync };

interface VideoSync {
  /** effect time last seen, and when (performance.now) it last changed */
  lastT: number;
  changedAt: number;
  /** render time (`now`) the video was last synced for: the first shape per frame decides */
  syncedFor: number;
  drawnAt: number;
}

const cache = new Map<string, Entry>();

async function load(id: string, tries: number) {
  cache.set(id, { state: "loading" });
  try {
    const m = await getMedia(id);
    if (!m) {
      // the editor may still be writing it: try again a little later
      cache.set(id, { state: "missing", retryAt: performance.now() + 1500, tries: tries + 1 });
      return;
    }
    if (m.kind === "gif") {
      cache.set(id, { state: "gif", gif: await decodeGif(await m.blob.arrayBuffer()) });
    } else if (m.kind === "image") {
      const url = URL.createObjectURL(m.blob);
      const img = await loadImage(url);
      cache.set(id, { state: "image", img });
    } else {
      const url = URL.createObjectURL(m.blob);
      const video = document.createElement("video");
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = "auto";
      video.setAttribute("playsinline", "");
      video.setAttribute("muted", "");
      video.src = url;
      cache.set(id, { state: "video", video, url, sync: { lastT: -1, changedAt: 0, syncedFor: -1, drawnAt: 0 } });
      startIdleCheck();
    }
  } catch {
    cache.set(id, { state: "missing", retryAt: performance.now() + 5000, tries: tries + 3 });
  }
}

let idleTimer: ReturnType<typeof setInterval> | null = null;
/** Videos that are not on the stage any more stop playing. */
function startIdleCheck() {
  idleTimer ??= setInterval(() => {
    const now = performance.now();
    for (const e of cache.values()) {
      if (e.state === "video" && !e.video.paused && now - e.sync.drawnAt > 700) e.video.pause();
    }
  }, 500);
}

export interface MediaFrame {
  image: CanvasImageSource;
  width: number;
  height: number;
}

/**
 * What to draw for an asset at effect time `t` (seconds, speed already
 * applied). `now` identifies the render frame. Returns null while loading.
 */
export function mediaFrame(id: string, t: number, speed: number, now: number): MediaFrame | null {
  if (typeof document === "undefined") return null;
  let e = cache.get(id);
  if (!e) {
    void load(id, 0);
    return null;
  }
  if (e.state === "missing") {
    if (e.tries < 8 && performance.now() > e.retryAt) void load(id, e.tries);
    return null;
  }
  if (e.state === "loading") return null;
  if (e.state === "image") return { image: e.img, width: e.img.naturalWidth, height: e.img.naturalHeight };
  if (e.state === "gif") return { image: gifFrame(e.gif, t), width: e.gif.width, height: e.gif.height };

  const { video, sync } = e;
  const real = performance.now();
  sync.drawnAt = real;
  if (sync.syncedFor !== now) {
    sync.syncedFor = now;
    if (t !== sync.lastT) {
      sync.lastT = t;
      sync.changedAt = real;
    }
    // the stage clock stands still (paused timeline): the video stands still too
    const playing = real - sync.changedAt < 150;
    const dur = video.duration;
    if (Number.isFinite(dur) && dur > 0 && video.readyState >= 1) {
      const want = ((t % dur) + dur) % dur;
      let drift = Math.abs(video.currentTime - want);
      drift = Math.min(drift, dur - drift);
      if (!video.seeking && drift > (playing ? 0.35 : 0.04)) {
        try {
          video.currentTime = want;
        } catch {
          /* not seekable yet */
        }
      }
    }
    const rate = Math.min(4, Math.max(0.25, speed));
    if (video.playbackRate !== rate) video.playbackRate = rate;
    if (playing && video.paused) void video.play().catch(() => {});
    else if (!playing && !video.paused) video.pause();
  }
  if (video.readyState < 2 || !video.videoWidth) return null;
  return { image: video, width: video.videoWidth, height: video.videoHeight };
}
