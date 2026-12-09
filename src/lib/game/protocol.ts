import type { ItemKind, PixelCharacter } from "../types";

/**
 * Messages between the game host (the editor in "Spiel" mode) and the phones (/pad).
 * They travel through the relay in the Next server (`/api/game/*`): the phones POST,
 * everyone listens with Server-Sent Events. The relay only forwards, the host decides.
 */

export type GamePhase = "lobby" | "countdown" | "fight" | "over";

/** Button bits of an input message. */
export const BTN_JUMP = 1;
export const BTN_ATTACK = 2;
export const BTN_SPECIAL = 4;

export type PadToHost =
  | { type: "hello" }
  | { type: "join"; name: string; char: PixelCharacter }
  | { type: "input"; s: number; x: number; y: number; b: number }
  | { type: "leave" };

export type HostToPad =
  | { type: "roster"; characters: PixelCharacter[]; phase: GamePhase }
  | { type: "joined"; color: string }
  | { type: "full" }
  | { type: "kicked" }
  | {
      type: "status";
      phase: GamePhase;
      damage: number;
      stocks: number;
      lives: number;
      out: boolean;
      winner: string | null;
      /** the item the figure holds and its whole seconds left (✦ uses it) */
      item?: ItemKind | null;
      itemLeft?: number;
    }
  | { type: "hit" };

/** What the relay sends to the host about its pads. */
export type RelayToHost = { type: "gone" };

/** What the relay sends to the pads about the host. */
export type RelayToPad = { type: "hostGone" } | { type: "hostBack" };

/** One Server-Sent Event: who sent it ("relay" for the relay itself) and the message. */
export interface RelayEvent<M> {
  from: string;
  msg: M;
}

/** Body of POST /api/game/send */
export interface RelayPost {
  room: string;
  role: "host" | "pad";
  id: string;
  /** host only: one pad, or every pad if missing */
  to?: string;
  msg: unknown;
}

export function isRoomCode(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}$/.test(s);
}

export function isClientId(s: unknown): s is string {
  return typeof s === "string" && /^[\w-]{4,40}$/.test(s);
}
