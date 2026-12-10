"use client";

import { create } from "zustand";
import { useProject } from "../store";
import { CHARACTERS, cleanCharacter, cleanName } from "./pixels";
import { GameEngine, NO_INPUT, type GameView, type InputSource, type PadInput } from "./engine";
import { connectRelay, customRelayServer, fetchRelayInfo, randomId, relayBase, type LinkStatus, type RelayLink } from "./net";
import { BTN_ATTACK, BTN_JUMP, BTN_SPECIAL, type GamePhase, type HostToPad, type PadToHost, type RelayToHost } from "./protocol";
import { Peer, webrtcAvailable } from "./peer";
import type { LineRole, PixelCharacter, Project } from "../types";

/**
 * The game host: runs the engine in the editor ("Spiel" mode), takes phones through the relay,
 * keyboard players (two on one keyboard) and gamepads. Phones are the main controllers; each one
 * gets a direct WebRTC link when the network allows it (`peer.ts`), the relay is the fallback.
 */

export const engine = new GameEngine();

/** Latest snapshot for the output window; `rev` counts frames (null = no game). */
export const liveGame: { view: GameView | null; rev: number } = { view: null, rev: 0 };

export type PlayerInfo = ReturnType<GameEngine["list"]>[number];

interface GameUi {
  room: string;
  status: LinkStatus;
  /** what phones open; null while unknown (e.g. no relay) */
  joinUrl: string | null;
  phase: GamePhase;
  players: PlayerInfo[];
  /** phones with an open direct link (the others go through the server) */
  direct: Record<string, boolean>;
  setPhase: (p: GamePhase) => void;
}

export const useGame = create<GameUi>((set) => ({
  room: "",
  status: "connecting",
  joinUrl: null,
  phase: "lobby",
  players: [],
  direct: {},
  setPhase: (phase) => set({ phase }),
}));

/** Every figure a player can pick: ready-made ones and the ones drawn in this project. */
export function allCharacters(): PixelCharacter[] {
  return [...CHARACTERS, ...(useProject.getState().project.game?.characters ?? [])];
}

// ---------- keyboard players ----------

interface KeyMap {
  left: string[];
  right: string[];
  up: string[];
  down: string[];
  jump: string[];
  attack: string[];
  special: string[];
}

export const KEYMAPS: Record<"keys1" | "keys2", KeyMap & { label: string }> = {
  keys1: { left: ["KeyA"], right: ["KeyD"], up: ["KeyW"], down: ["KeyS"], jump: ["KeyW", "Space"], attack: ["KeyF"], special: ["KeyG"], label: "W A S D · F · G" },
  keys2: {
    left: ["ArrowLeft"],
    right: ["ArrowRight"],
    up: ["ArrowUp"],
    down: ["ArrowDown"],
    jump: ["ArrowUp"],
    attack: ["Period", "KeyK"],
    special: ["Slash", "KeyL"],
    label: "← ↑ → ↓ · K · L",
  },
};

const keysDown = new Set<string>();
/** keys pressed since the last frame: a tap shorter than a frame still counts */
const keysTapped = new Set<string>();
const GAME_KEYS = new Set(Object.values(KEYMAPS).flatMap((m) => [...m.left, ...m.right, ...m.up, ...m.down, ...m.jump, ...m.attack, ...m.special]));

function keyInput(m: KeyMap): PadInput {
  const any = (codes: string[]) => codes.some((c) => keysDown.has(c) || keysTapped.has(c));
  return {
    x: (any(m.right) ? 1 : 0) - (any(m.left) ? 1 : 0),
    y: (any(m.down) ? 1 : 0) - (any(m.up) ? 1 : 0),
    jump: any(m.jump),
    attack: any(m.attack),
    special: any(m.special),
  };
}

export function addLocalPlayer(source: "keys1" | "keys2") {
  const used = new Set(engine.list().map((p) => p.pixels));
  const char = CHARACTERS.find((c) => !used.has(c.pixels)) ?? CHARACTERS[0];
  engine.addPlayer(source, char.name, char, source);
}

/** Pick the next figure for a keyboard / gamepad player. */
export function setPlayerCharacter(id: string, char: PixelCharacter) {
  engine.setCharacter(id, char);
}

export function removePlayer(id: string) {
  if (!isLocal(id)) sendTo(id, { type: "kicked" });
  closePeer(id);
  engine.removePlayer(id);
}

function isLocal(id: string) {
  return id === "keys1" || id === "keys2" || id.startsWith("gamepad");
}

// ---------- gamepads ----------

function pollGamepads() {
  const pads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : [];
  for (const gp of pads) {
    if (!gp) continue;
    const id = `gamepad${gp.index}`;
    const b = (i: number) => !!gp.buttons[i]?.pressed;
    const stickX = gp.axes[0] ?? 0;
    const stickY = gp.axes[1] ?? 0;
    const input: PadInput = {
      x: b(15) ? 1 : b(14) ? -1 : Math.abs(stickX) > 0.2 ? stickX : 0,
      y: b(13) ? 1 : b(12) ? -1 : Math.abs(stickY) > 0.2 ? stickY : 0,
      jump: b(0) || b(3),
      attack: b(2),
      special: b(1),
    };
    if (!engine.has(id)) {
      // a gamepad joins with its first button press
      if (!gp.buttons.some((x) => x.pressed) || engine.full()) continue;
      const n = engine.list().length;
      const char = CHARACTERS[n % CHARACTERS.length];
      engine.addPlayer(id, char.name, char, "gamepad" satisfies InputSource);
      continue;
    }
    engine.setInput(id, input);
  }
}

// ---------- hosting ----------

let link: RelayLink | null = null;
const lastSeq = new Map<string, number>();
/** press counters of the last input message per phone */
const lastPress = new Map<string, number[]>();
/** direct links to the phones */
const peers = new Map<string, Peer>();
const sentStatus = new Map<string, string>();

/** Same id for the whole tab, so a reload gets its room back (the relay refuses other hosts). */
function hostIdentity(): string {
  try {
    const s = window.sessionStorage.getItem("lichtwerk.gameHost");
    if (s) return s;
    const id = randomId("host");
    window.sessionStorage.setItem("lichtwerk.gameHost", id);
    return id;
  } catch {
    return randomId("host");
  }
}

function roomCode(): string {
  try {
    const s = window.sessionStorage.getItem("lichtwerk.gameRoom");
    if (s && /^\d{4}$/.test(s)) return s;
    const r = String(1000 + Math.floor(Math.random() * 9000));
    window.sessionStorage.setItem("lichtwerk.gameRoom", r);
    return r;
  } catch {
    return String(1000 + Math.floor(Math.random() * 9000));
  }
}

/** To one phone: over its direct link if there is one, else through the relay. */
function sendTo(id: string, msg: HostToPad) {
  if (peers.get(id)?.send(msg)) return;
  void link?.send(msg, id);
}

function closePeer(id: string) {
  const p = peers.get(id);
  if (!p) return;
  peers.delete(id);
  p.close();
  showDirect();
}

function showDirect() {
  const direct: Record<string, boolean> = {};
  for (const [id, p] of peers) if (p.state === "open") direct[id] = true;
  useGame.setState({ direct });
}

/** A phone offers a direct link (after joining). */
function onRtc(from: string, msg: Extract<PadToHost, { type: "rtc" }>) {
  if (!engine.has(from) || !webrtcAvailable()) return;
  if (msg.sdp) {
    // a new offer replaces the old link (the phone reconnected)
    closePeer(from);
    const peer: Peer = new Peer(
      "answer",
      (sig) => void link?.send(sig, from),
      (m) => {
        // only what is time-critical comes this way; joining etc. stays on the relay
        const t = (m as { type?: unknown })?.type;
        if (t === "input" || t === "leave") onPadMessage(from, m);
      },
      (state) => {
        if (state === "closed" && peers.get(from) === peer) peers.delete(from);
        showDirect();
      },
    );
    peers.set(from, peer);
  }
  void peers.get(from)?.handle(msg);
}

function onPadMessage(from: string, raw: unknown) {
  const msg = raw as PadToHost | RelayToHost;
  switch (msg.type) {
    case "hello":
      sendTo(from, { type: "roster", characters: useProject.getState().project.game?.characters ?? [], phase: engine.phase });
      break;
    case "join": {
      const char = cleanCharacter(msg.char);
      if (!char) return;
      const name = cleanName(typeof msg.name === "string" ? msg.name : "") || char.name;
      const color = engine.addPlayer(from, name, char, "phone");
      lastSeq.delete(from);
      lastPress.delete(from);
      sentStatus.delete(from);
      sendTo(from, color ? { type: "joined", color } : { type: "full" });
      break;
    }
    case "input": {
      if (!engine.has(from) || typeof msg.s !== "number") return;
      // messages can overtake each other: keep only the newest
      if (msg.s <= (lastSeq.get(from) ?? -1)) return;
      lastSeq.set(from, msg.s);
      const clamp = (v: unknown) => (typeof v === "number" && isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
      const b = typeof msg.b === "number" ? msg.b : 0;
      // presses counted since the last message: a tap that is already over still counts
      const c = Array.isArray(msg.c) && msg.c.length === 3 && msg.c.every((n) => typeof n === "number") ? msg.c : null;
      const prev = lastPress.get(from);
      if (c) {
        if (prev) engine.tap(from, { jump: c[0] !== prev[0], attack: c[1] !== prev[1], special: c[2] !== prev[2] });
        lastPress.set(from, c);
      }
      engine.setInput(from, { x: clamp(msg.x), y: clamp(msg.y), jump: !!(b & BTN_JUMP), attack: !!(b & BTN_ATTACK), special: !!(b & BTN_SPECIAL) });
      break;
    }
    case "rtc":
      onRtc(from, msg);
      break;
    case "leave":
      closePeer(from);
      engine.removePlayer(from);
      break;
    case "gone":
      // the phone lost the connection (screen off, Wi-Fi). It joins again by itself when it is back.
      closePeer(from);
      if (engine.phase === "lobby") engine.removePlayer(from);
      else engine.setOffline(from, true);
      break;
  }
}

function sendStatuses() {
  if (!link) return;
  const winner = engine.phase === "over" ? (liveGame.view?.winner?.name ?? null) : null;
  for (const p of engine.list()) {
    if (isLocal(p.id)) continue;
    const st: HostToPad = {
      type: "status",
      phase: engine.phase,
      damage: Math.round(p.damage),
      stocks: p.stocks,
      lives: engine.lives,
      out: p.out,
      winner,
      item: p.item,
      itemLeft: p.itemLeft,
    };
    const key = JSON.stringify(st);
    if (sentStatus.get(p.id) === key) continue;
    sentStatus.set(p.id, key);
    sendTo(p.id, st);
  }
}

async function findJoinUrl(base: string, room: string) {
  const path = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/pad?room=${room}`;
  const custom = customRelayServer();
  if (custom) return `${custom.replace(/\/+$/, "")}/pad?room=${room}`;
  const info = await fetchRelayInfo(base);
  // the server knows its public address (LICHTWERK_PUBLIC_URL, e.g. in a Docker container)
  if (info?.publicUrl) return `${info.publicUrl}/pad?room=${room}`;
  // opened via an address phones can use already
  const host = window.location.hostname;
  if (host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]") return `${window.location.origin}${path}`;
  if (!info?.addresses.length) return null;
  return `${info.protocol}://${info.addresses[0]}${info.port ? `:${info.port}` : ""}${path}`;
}

/** Apply the project's game settings (lives, size, items, line roles) to the engine. */
export function applySettings() {
  const { project } = useProject.getState();
  const g = project.game ?? {};
  engine.lives = g.lives ?? 3;
  engine.sizeKey = g.size ?? "m";
  engine.itemMode = g.items ?? "normal";
  engine.closedSides = g.sides === "closed";
  const roles: Record<string, LineRole> = {};
  for (const grp of project.groups) roles[grp.id] = groupRole(project, grp.id);
  engine.setArena(project, roles);
}

/** What a group's lines are in the game (older projects: groups left out of `platformGroups` are "off"). */
export function groupRole(project: Project, groupId: string): LineRole {
  const g = project.game;
  const role = g?.groupRoles?.[groupId];
  if (role) return role;
  const legacy = g?.platformGroups?.filter((id) => project.groups.some((x) => x.id === id));
  return legacy?.length && !legacy.includes(groupId) ? "off" : "solid";
}

/** Start hosting (when "Spiel" mode opens). Returns the cleanup. */
export function startHosting(): () => void {
  const room = roomCode();
  const hostId = hostIdentity();
  const base = relayBase();
  useGame.setState({ room, status: "connecting", joinUrl: null, phase: engine.phase, players: engine.list() });
  applySettings();

  engine.onEvent = (e) => {
    switch (e.type) {
      case "players":
        // players that are gone don't keep their direct link
        for (const id of [...peers.keys()]) if (!engine.has(id)) closePeer(id);
        useGame.setState({ players: engine.list() });
        break;
      case "phase":
        useGame.setState({ phase: e.phase, players: engine.list() });
        break;
      case "hit":
        if (!isLocal(e.target)) sendTo(e.target, { type: "hit" });
        break;
      case "ko":
        break;
    }
  };

  link = connectRelay({
    base,
    room,
    role: "host",
    id: hostId,
    onEvent: (e) => {
      if (e.from === "host") return;
      onPadMessage(e.from, e.msg);
    },
    onStatus: (status) => {
      useGame.setState({ status });
      if (status === "online") {
        void findJoinUrl(base, room).then((joinUrl) => {
          useGame.setState({ joinUrl });
          engine.join = joinUrl ? { url: joinUrl, room } : null;
        });
      }
    },
  });

  const unsubProject = useProject.subscribe((s, prev) => {
    if (s.project.strokes !== prev.project.strokes || s.project.game !== prev.project.game || s.project.aspect !== prev.project.aspect || s.project.groups !== prev.project.groups) {
      applySettings();
    }
  });

  const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    if (!GAME_KEYS.has(e.code)) return;
    if (e.type === "keydown") {
      keysDown.add(e.code);
      if (!e.repeat) keysTapped.add(e.code);
      e.preventDefault();
    } else keysDown.delete(e.code);
  };
  const clearKeys = () => keysDown.clear();
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  window.addEventListener("blur", clearKeys);

  let raf = 0;
  let statusAt = 0;
  const loop = () => {
    raf = requestAnimationFrame(loop);
    for (const id of ["keys1", "keys2"] as const) if (engine.has(id)) engine.setInput(id, keyInput(KEYMAPS[id]));
    keysTapped.clear();
    pollGamepads();
    const now = performance.now();
    engine.update(now);
    liveGame.view = engine.view();
    liveGame.rev++;
    if (now - statusAt > 200) {
      statusAt = now;
      sendStatuses();
    }
  };
  raf = requestAnimationFrame(loop);

  return () => {
    cancelAnimationFrame(raf);
    unsubProject();
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("keyup", onKey);
    window.removeEventListener("blur", clearKeys);
    keysDown.clear();
    for (const id of [...peers.keys()]) closePeer(id);
    link?.close();
    link = null;
    engine.onEvent = null;
    liveGame.view = null;
    liveGame.rev++;
    for (const p of engine.list()) engine.setInput(p.id, NO_INPUT);
  };
}

export function startFight(): boolean {
  return engine.start();
}

export function backToLobby() {
  engine.toLobby();
}
