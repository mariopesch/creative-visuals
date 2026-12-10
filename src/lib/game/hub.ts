import type { RelayEvent } from "./protocol";

/**
 * Server side of the game relay (used by the route handlers in `src/app/api/game/`).
 * One room per host; the room code is made up by the host. Everything lives in memory:
 * it is a LAN relay for a workshop, not a service. Kept on globalThis because Next
 * bundles each route handler separately (and reloads them in dev).
 */

type Send = (data: string) => void;

interface Room {
  host: { id: string; send: Send } | null;
  pads: Map<string, Send>;
}

const g = globalThis as unknown as { __lichtwerkGameHub?: Map<string, Room> };
const rooms = (g.__lichtwerkGameHub ??= new Map<string, Room>());

const MAX_ROOMS = 50;
const MAX_PADS = 16;

function event(from: string, msg: unknown): string {
  const e: RelayEvent<unknown> = { from, msg };
  return `data: ${JSON.stringify(e)}\n\n`;
}

function room(code: string): Room | null {
  let r = rooms.get(code);
  if (!r) {
    if (rooms.size >= MAX_ROOMS) {
      // drop empty rooms first
      for (const [k, v] of rooms) if (!v.host && !v.pads.size) rooms.delete(k);
      if (rooms.size >= MAX_ROOMS) return null;
    }
    r = { host: null, pads: new Map() };
    rooms.set(code, r);
  }
  return r;
}

/** A listener connected. Returns a function to call when it disconnects, or null if refused. */
export function attach(code: string, role: "host" | "pad", id: string, send: Send): (() => void) | null {
  const r = room(code);
  if (!r) return null;
  if (role === "host") {
    // one host per room: a reload of the same tab keeps its id, anyone else is refused
    if (r.host && r.host.id !== id) return null;
    r.host = { id, send };
    for (const s of r.pads.values()) s(event("relay", { type: "hostBack" }));
  } else {
    if (!r.pads.has(id) && r.pads.size >= MAX_PADS) return null;
    r.pads.set(id, send);
  }
  return () => {
    const cur = rooms.get(code);
    if (!cur) return;
    if (role === "host") {
      if (cur.host?.send !== send) return; // replaced by a newer connection
      cur.host = null;
      for (const s of cur.pads.values()) s(event("relay", { type: "hostGone" }));
    } else {
      if (cur.pads.get(id) !== send) return;
      cur.pads.delete(id);
      cur.host?.send(event(id, { type: "gone" }));
    }
    if (!cur.host && !cur.pads.size) rooms.delete(code);
  };
}

/** Forward a message. Returns false if there is nobody to take it (no host in the room). */
export function deliver(code: string, role: "host" | "pad", id: string, msg: unknown, to?: string): boolean {
  const r = rooms.get(code);
  if (!r) return false;
  if (role === "pad") {
    if (!r.host) return false;
    r.host.send(event(id, msg));
    return true;
  }
  if (r.host?.id !== id) return false;
  const data = event("host", msg);
  if (to) r.pads.get(to)?.(data);
  else for (const s of r.pads.values()) s(data);
  return true;
}

export function keepAliveComment(): string {
  return `: ping\n\n`;
}
