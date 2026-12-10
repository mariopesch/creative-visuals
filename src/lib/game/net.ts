"use client";

import type { RelayEvent, RelayPost } from "./protocol";

/**
 * Client side of the game relay: listen with EventSource, send with fetch.
 * The relay runs in the Next server (`npm run dev` / `npm run start -- -H 0.0.0.0`).
 * Another server can be set (e.g. for the iOS app or the static GitHub Pages build).
 */

const SERVER_KEY = "lichtwerk.gameServer";

/** Base URL of the relay, without a trailing slash ("" = this server). */
export function relayBase(): string {
  try {
    const s = window.localStorage.getItem(SERVER_KEY);
    if (s) return s.replace(/\/+$/, "");
  } catch {
    /* ignore */
  }
  return process.env.NEXT_PUBLIC_BASE_PATH ?? "";
}

export function setRelayServer(url: string) {
  try {
    if (url.trim()) window.localStorage.setItem(SERVER_KEY, normaliseServer(url));
    else window.localStorage.removeItem(SERVER_KEY);
  } catch {
    /* ignore */
  }
}

export function customRelayServer(): string {
  try {
    return window.localStorage.getItem(SERVER_KEY) ?? "";
  } catch {
    return "";
  }
}

function normaliseServer(url: string): string {
  let u = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(u)) u = `http://${u}`;
  return u;
}

export function randomId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

export type LinkStatus = "connecting" | "online" | "offline";

export interface RelayLink {
  send: (msg: unknown, to?: string) => Promise<boolean>;
  close: () => void;
}

/**
 * Connect to a room. `onEvent` gets every message, `onStatus` the connection state.
 * `send` resolves to false if nobody took the message (e.g. no host in the room).
 */
export function connectRelay(opts: {
  base: string;
  room: string;
  role: "host" | "pad";
  id: string;
  onEvent: (e: RelayEvent<unknown>) => void;
  onStatus: (s: LinkStatus) => void;
}): RelayLink {
  const { base, room, role, id } = opts;
  let closed = false;
  let es: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const open = () => {
    if (closed) return;
    opts.onStatus("connecting");
    es = new EventSource(`${base}/api/game/events?room=${room}&role=${role}&id=${encodeURIComponent(id)}`);
    es.onopen = () => opts.onStatus("online");
    es.onmessage = (m) => {
      try {
        opts.onEvent(JSON.parse(m.data as string) as RelayEvent<unknown>);
      } catch {
        /* ignore broken messages */
      }
    };
    es.onerror = () => {
      opts.onStatus("offline");
      // EventSource retries by itself while the server answers; if it gave up, start again
      if (es?.readyState === EventSource.CLOSED) {
        es = null;
        retry = setTimeout(open, 2000);
      }
    };
  };
  open();

  const send = async (msg: unknown, to?: string) => {
    if (closed) return false;
    const body: RelayPost = { room, role, id, msg, ...(to ? { to } : {}) };
    try {
      // text/plain keeps it a "simple" request: no CORS preflight when the relay is on another origin
      const r = await fetch(`${base}/api/game/send`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify(body),
        keepalive: false,
      });
      return r.ok;
    } catch {
      return false;
    }
  };

  return {
    send,
    close: () => {
      closed = true;
      if (retry) clearTimeout(retry);
      es?.close();
      es = null;
    },
  };
}

/** Addresses under which phones can reach the relay server (asks the server). */
export async function fetchRelayInfo(base: string): Promise<{ addresses: string[]; port: string; protocol: string; publicUrl?: string | null } | null> {
  try {
    const r = await fetch(`${base}/api/game/info`, { cache: "no-store" });
    if (!r.ok) return null;
    return (await r.json()) as { addresses: string[]; port: string; protocol: string; publicUrl?: string | null };
  } catch {
    return null;
  }
}
