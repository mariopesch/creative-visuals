import type { Aspect, ItemKind, LineRole, PixelCharacter, Project, SpecialKind } from "../types";
import { PLAYER_COLORS, MAX_PLAYERS, ITEM_KINDS } from "./pixels";
import type { GamePhase } from "./protocol";

/**
 * The jump-and-run fight: drawn strokes are solid ground and walls, players fall, run, jump and
 * push each other off the stage. Damage (%) makes a figure fly further; leaving the stage costs a life.
 * Every figure has its own special move (✦), up + ✦ is a recovery jump for everyone.
 * Item boxes fall from the top: whoever touches one gets that item's attack on ✦ for ITEM_TIME seconds.
 *
 * World units: y goes down, the stage is 1 high and `ar` wide (so physics is the same in x and y).
 * The editor runs the engine; the output window only gets `view()` snapshots.
 */

export interface PadInput {
  /** stick, -1..1 (y < 0 = up) */
  x: number;
  y: number;
  jump: boolean;
  attack: boolean;
  special: boolean;
}

export const NO_INPUT: PadInput = { x: 0, y: 0, jump: false, attack: false, special: false };

export type InputSource = "phone" | "keys1" | "keys2" | "gamepad";

/** Attacks with a hitbox on the figure: the three normal ones and the melee specials. */
export type MoveKind = "side" | "up" | "down" | "zap" | "dash" | "boo" | "spin" | "tongue" | "wave" | "hammer";

export type ShotKind = "ball" | "homing" | "fire" | "rocket" | "ice" | "bomb" | "star";

interface Seg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  minX: number;
  maxX: number;
  /** flat enough to stand on (else a wall) */
  floor: boolean;
  /** touching it hurts */
  hazard: boolean;
  /** a breakable line: it disappears when its hit points are gone */
  br: Breakable | null;
}

interface Breakable {
  /** id of the stroke */
  id: string;
  hp: number;
  segs: Seg[];
  /** the stroke in world units, flat x, y list */
  pts: number[];
  hitAt: number;
  brokeAt: number;
}

/**
 * A breakable line has BREAK_HP points: an attack or shot takes HIT_PTS (3 hits), heavy moves and
 * explosions twice that, landing on it from a jump LAND_PTS (5 jumps). It grows back after
 * BREAK_REGROW s in the lobby and at every new round.
 */
const BREAK_HP = 30;
const HIT_PTS = 10;
const LAND_PTS = 6;
const BREAK_REGROW = 10;
const HAZARD_DAMAGE = 10;

/** how long a figure keeps an item, and how long a box nobody takes stays on the stage (s) */
export const ITEM_TIME = 12;
const BOX_LIFE = 12;
/** the item boxes fall slowly, like on a parachute (stage heights per second) */
const BOX_FALL = 0.3;
/** box edge in figure heights */
const BOX_SIZE = 0.6;
/** seconds between two boxes, and how many can be on the stage */
const ITEM_RATE = { normal: { min: 7, max: 11, most: 2 }, many: { min: 3, max: 6, most: 4 } };

interface Player {
  id: string;
  name: string;
  color: string;
  pixels: string;
  special: SpecialKind;
  source: InputSource;
  slot: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  grounded: boolean;
  ground: Seg | null;
  jumps: number;
  jumpCut: boolean;
  recoveryUsed: boolean;
  /** a dash in the air (Mika) only once until landing */
  airDashUsed: boolean;
  dashUntil: number;
  /** ground pound (Brummi) on its way down */
  pound: boolean;
  damage: number;
  stocks: number;
  /** out of the fight (no lives left) */
  out: boolean;
  /** joined during a fight: plays from the next round */
  waiting: boolean;
  respawnAt: number | null;
  invulnUntil: number;
  hitstunUntil: number;
  attack: { kind: MoveKind; start: number; hit: Set<string> } | null;
  attackReady: number;
  specialReady: number;
  landAt: number;
  hitAt: number;
  /** a hazard hurts only every so often */
  hazardReady: number;
  /** the item it holds (replaces the special until itemUntil) */
  item: ItemKind | null;
  itemUntil: number;
  /** frozen in ice: cannot move */
  frozenUntil: number;
  input: PadInput;
  /** presses since the last step, so short taps are never lost */
  latch: { jump: boolean; attack: boolean; special: boolean };
  offline: boolean;
}

interface Shot {
  kind: ShotKind;
  owner: string;
  color: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
  bounces: number;
}

interface ItemBox {
  kind: ItemKind;
  x: number;
  /** bottom of the box */
  y: number;
  born: number;
}

interface Blast {
  x: number;
  y: number;
  r: number;
  color: string;
  born: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
  life: number;
  color: string;
  size: number;
}

interface Ray {
  x: number;
  y: number;
  angle: number;
  color: string;
  born: number;
}

export interface PlayerView {
  id: string;
  name: string;
  color: string;
  pixels: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  grounded: boolean;
  damage: number;
  stocks: number;
  /** not on the stage right now (KO, out, waiting) */
  hidden: boolean;
  out: boolean;
  waiting: boolean;
  offline: boolean;
  invuln: boolean;
  stunned: boolean;
  attack: MoveKind | null;
  /** beams (lightning, tongue): how far they reach before a line, in figure heights */
  reach: number;
  pound: boolean;
  /** the item it holds and how many seconds it has left */
  item: ItemKind | null;
  itemLeft: number;
  frozen: boolean;
  /** seconds since the attack started / since landing / since the last hit */
  attackT: number;
  landT: number;
  hitT: number;
}

export interface GameView {
  t: number;
  phase: GamePhase;
  /** seconds left in the countdown */
  countdown: number;
  winner: { name: string; color: string; pixels: string } | null;
  /** figure height in stage heights */
  size: number;
  lives: number;
  /** drawn only when there are no platform strokes: [ax, ay, bx, by] in world units */
  floor: number[] | null;
  players: PlayerView[];
  shots: { kind: ShotKind; x: number; y: number; vx: number; vy: number; color: string }[];
  parts: { x: number; y: number; color: string; size: number; a: number }[];
  rays: { x: number; y: number; angle: number; color: string; age: number }[];
  /** lobby: where phones join (drawn as a QR code on the projection) */
  join: { url: string; room: string } | null;
  /** dangerous lines: flat [ax, ay, bx, by, …] in world units (drawn with spikes) */
  hazards: number[];
  /** strokes that are broken right now (not drawn) */
  broken: string[];
  /** breakable strokes that took hits: their points (world units), how damaged (0..1), seconds since the last hit */
  cracks: { pts: number[]; dmg: number; flash: number }[];
  /** item boxes: bottom middle in world units, seconds until they vanish */
  items: { kind: ItemKind; x: number; y: number; left: number }[];
  /** explosions: radius in world units, seconds since */
  blasts: { x: number; y: number; r: number; color: string; age: number }[];
  /** the left and right edge are walls */
  closedSides: boolean;
}

export type GameEvent =
  | { type: "hit"; target: string; strong: boolean }
  | { type: "ko"; target: string }
  | { type: "item"; target: string; kind: ItemKind }
  | { type: "phase"; phase: GamePhase }
  | { type: "players" };

const SIZES = { s: 0.06, m: 0.08, l: 0.105 };

// physics, tuned for a figure of size "m"
const GRAVITY = 3.2;
const RUN = 0.55;
const GROUND_ACC = 5;
const GROUND_FRICTION = 3.2;
const AIR_ACC = 2.4;
const JUMP = 1.13;
const JUMP2 = 1.0;
const RECOVER = 1.45;
const MAX_FALL = 1.5;
const STEP = 1 / 120;
/** steeper than this (dy/dx) is a wall, not a floor */
const FLOOR_SLOPE = 1.3;
/** heights (in figure heights) where the body's sides are checked against walls */
const BODY_PROBES = [0.2, 0.55, 0.92];
/** the feet: how far left and right of the middle they stand on a floor (figure heights) */
const FOOT = 0.28;

interface Hit {
  dmg: number;
  /** freezes the target for so many seconds */
  freeze?: number;
  /** launch angle in degrees, 0 = away horizontally, 90 = up, negative = down */
  angle: number;
  /** knockback speed at 0 % and how much it grows per % */
  base: number;
  growth: number;
}

/** A rectangle relative to the figure: x towards where it faces, y up from the feet, both in figure heights. */
interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface MoveDef extends Hit {
  /** hitbox active from..to, move over at `end` (seconds) */
  from: number;
  to: number;
  end: number;
  box: Box;
  /** which way the target flies: where the attacker faces, away from it, or pulled towards it */
  dir: "facing" | "away" | "pull";
}

const MOVES: Record<MoveKind, MoveDef> = {
  side: { from: 0.05, to: 0.16, end: 0.26, box: { x0: 0.25, x1: 1.25, y0: 0.05, y1: 0.95 }, dir: "facing", dmg: 8, angle: 35, base: 0.55, growth: 0.012 },
  up: { from: 0.05, to: 0.16, end: 0.26, box: { x0: -0.6, x1: 0.6, y0: 0.6, y1: 1.65 }, dir: "away", dmg: 9, angle: 85, base: 0.6, growth: 0.012 },
  down: { from: 0.05, to: 0.16, end: 0.26, box: { x0: -0.5, x1: 0.5, y0: -0.45, y1: 0.45 }, dir: "away", dmg: 10, angle: -70, base: 0.45, growth: 0.011 },
  // Volt: a beam of lightning straight ahead
  zap: { from: 0.08, to: 0.2, end: 0.38, box: { x0: 0.4, x1: 4.4, y0: 0.4, y1: 0.65 }, dir: "facing", dmg: 7, angle: 25, base: 0.45, growth: 0.009 },
  // Mika: a sprint that runs the others over
  dash: { from: 0.02, to: 0.24, end: 0.32, box: { x0: -0.2, x1: 0.8, y0: 0.05, y1: 0.95 }, dir: "facing", dmg: 9, angle: 40, base: 0.5, growth: 0.011 },
  // Bu: a spooky ring that pushes everybody away
  boo: { from: 0.1, to: 0.22, end: 0.4, box: { x0: -1.6, x1: 1.6, y0: -0.4, y1: 1.5 }, dir: "away", dmg: 6, angle: 45, base: 0.6, growth: 0.01 },
  // Rina: a whirl of the sword on both sides
  spin: { from: 0.04, to: 0.36, end: 0.42, box: { x0: -1.2, x1: 1.2, y0: 0, y1: 1 }, dir: "away", dmg: 10, angle: 40, base: 0.55, growth: 0.012 },
  // Quak: the tongue pulls someone in
  tongue: { from: 0.1, to: 0.22, end: 0.4, box: { x0: 0.3, x1: 3.2, y0: 0.45, y1: 0.7 }, dir: "pull", dmg: 8, angle: 20, base: 0.55, growth: 0.002 },
  // Brummi: the shock wave when the ground pound lands
  wave: { from: 0, to: 0.1, end: 0.3, box: { x0: -2, x1: 2, y0: -0.1, y1: 0.6 }, dir: "away", dmg: 11, angle: 70, base: 0.6, growth: 0.012 },
  // item: a big hammer swung down in front
  hammer: { from: 0.12, to: 0.3, end: 0.5, box: { x0: 0, x1: 1.6, y0: -0.2, y1: 1.8 }, dir: "facing", dmg: 16, angle: 45, base: 0.9, growth: 0.016 },
};

const SHOTS: Record<ShotKind, Hit & { r: number; life: number }> = {
  ball: { r: 0.2, life: 1.1, dmg: 5, angle: 20, base: 0.35, growth: 0.006 },
  homing: { r: 0.25, life: 2.6, dmg: 7, angle: 30, base: 0.4, growth: 0.008 },
  fire: { r: 0.22, life: 2.2, dmg: 7, angle: 45, base: 0.45, growth: 0.009 },
  // items (rocket and bomb do their damage with the explosion, see BLASTS)
  rocket: { r: 0.22, life: 1.4, dmg: 0, angle: 0, base: 0, growth: 0 },
  ice: { r: 0.22, life: 1.2, dmg: 6, angle: 15, base: 0.25, growth: 0.003, freeze: 1.4 },
  bomb: { r: 0.25, life: 1.4, dmg: 0, angle: 0, base: 0, growth: 0 },
  star: { r: 0.2, life: 2.2, dmg: 7, angle: 70, base: 0.5, growth: 0.01 },
};

/** explosions of rocket and bomb: radius in figure heights; the bomb hurts its thrower too */
const BLASTS = {
  rocket: { r: 1.4, self: false, dmg: 14, angle: 50, base: 0.8, growth: 0.014 },
  bomb: { r: 1.8, self: true, dmg: 15, angle: 55, base: 0.85, growth: 0.015 },
};

/** seconds until an item can be used again */
const ITEM_COOLDOWN: Record<ItemKind, number> = { rocket: 0.8, ice: 0.9, hammer: 0.6, bomb: 1.0, stars: 2.5 };

/** seconds until the special can be used again */
const SPECIAL_COOLDOWN: Record<SpecialKind, number> = {
  ball: 0.7,
  zap: 0.9,
  dash: 1.0,
  boo: 1.2,
  spin: 0.9,
  tongue: 1.0,
  homing: 1.4,
  fire: 1.0,
  pound: 1.2,
};

const aspectRatio = (a: Aspect) => (a === "4:3" ? 4 / 3 : a === "16:10" ? 16 / 10 : 16 / 9);

const approach = (v: number, target: number, d: number) => (v < target ? Math.min(target, v + d) : Math.max(target, v - d));

export class GameEngine {
  phase: GamePhase = "lobby";
  lives = 3;
  sizeKey: keyof typeof SIZES = "m";
  join: GameView["join"] = null;
  onEvent: ((e: GameEvent) => void) | null = null;

  private players: Player[] = [];
  private shots: Shot[] = [];
  private parts: Particle[] = [];
  private rays: Ray[] = [];
  /** the lines that are there right now (broken ones left out) */
  private segs: Seg[] = [];
  private allSegs: Seg[] = [];
  private breakables: Breakable[] = [];
  private boxes: ItemBox[] = [];
  private blasts: Blast[] = [];
  private nextBoxAt = 0;
  /** how often item boxes fall */
  itemMode: "off" | "normal" | "many" = "normal";
  /** the left and right edge of the stage are walls */
  closedSides = false;
  private fallback = false;
  private ar = 16 / 9;
  private time = 0;
  private acc = 0;
  private last = 0;
  private phaseAt = 0;
  private winner: GameView["winner"] = null;

  get h() {
    return SIZES[this.sizeKey];
  }

  /** speeds scale a little with the figure size, so big figures jump higher */
  private get k() {
    return Math.sqrt(this.h / SIZES.m);
  }

  // ---------- stage ----------

  /** Build the stage from the strokes. Every line is solid; `roles` (by group, missing = solid) can make them dangerous, breakable or leave them out. */
  setArena(project: Project, roles?: Record<string, LineRole>) {
    this.ar = aspectRatio(project.aspect);
    const segs: Seg[] = [];
    const breakables: Breakable[] = [];
    for (const s of project.strokes) {
      const role = roles?.[s.groupId] ?? "solid";
      if (role === "off") continue;
      const pts = s.closed ? [...s.points, s.points[0]] : s.points;
      const br: Breakable | null =
        role === "breakable" ? { id: s.id, hp: BREAK_HP, segs: [], pts: pts.flatMap((q) => [q.x * this.ar, q.y]), hitAt: -10, brokeAt: 0 } : null;
      if (br) breakables.push(br);
      for (let i = 1; i < pts.length; i++) {
        const ax = pts[i - 1].x * this.ar;
        const ay = pts[i - 1].y;
        const bx = pts[i].x * this.ar;
        const by = pts[i].y;
        const dx = Math.abs(bx - ax);
        const dy = Math.abs(by - ay);
        if (dx < 1e-6 && dy < 1e-6) continue;
        const seg: Seg = { ax, ay, bx, by, minX: Math.min(ax, bx), maxX: Math.max(ax, bx), floor: dy <= dx * FLOOR_SLOPE, hazard: role === "hazard", br };
        segs.push(seg);
        br?.segs.push(seg);
      }
    }
    this.fallback = !segs.some((s) => s.floor && !s.hazard);
    if (this.fallback) {
      const W = this.ar;
      segs.push({ ax: W * 0.12, ay: 0.86, bx: W * 0.88, by: 0.86, minX: W * 0.12, maxX: W * 0.88, floor: true, hazard: false, br: null });
    }
    this.allSegs = segs;
    this.breakables = breakables;
    this.refreshSegs();
    for (const p of this.players) p.ground = null;
  }

  /** after something broke or grew back */
  private refreshSegs() {
    this.segs = this.allSegs.filter((s) => !s.br || s.br.hp > 0);
    for (const p of this.players) {
      if (p.ground?.br && p.ground.br.hp <= 0) {
        p.ground = null;
        p.grounded = false;
      }
    }
  }

  private restoreBreakables() {
    for (const b of this.breakables) {
      b.hp = BREAK_HP;
      b.hitAt = -10;
    }
    this.refreshSegs();
  }

  private damageBreakable(b: Breakable, n: number, x: number, y: number) {
    if (b.hp <= 0) return;
    b.hp -= n;
    b.hitAt = this.time;
    this.burst(x, y, "#FFFFFF", 8, 0.4);
    if (b.hp > 0) return;
    b.brokeAt = this.time;
    // the line falls apart into sparks
    for (let i = 0; i + 1 < b.pts.length; i += 2) if (i % 6 === 0) this.burst(b.pts[i], b.pts[i + 1], "#FFFFFF", 4, 0.35);
    this.refreshSegs();
  }

  /** Does the line touch the rectangle? */
  private segTouches(s: Seg, r: { x0: number; x1: number; y0: number; y1: number }) {
    const inside = (x: number, y: number) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
    if (inside(s.ax, s.ay) || inside(s.bx, s.by)) return true;
    return (
      crosses(r.x0, r.y0, r.x1, r.y0, s) || crosses(r.x0, r.y1, r.x1, r.y1, s) || crosses(r.x0, r.y0, r.x0, r.y1, s) || crosses(r.x1, r.y0, r.x1, r.y1, s)
    );
  }

  /** Dangerous lines hurt and throw the figure away from them. */
  private hazardStep(p: Player) {
    const now = this.time;
    if (now < p.hazardReady || now < p.invulnUntil) return;
    const h = this.h;
    const b = this.hurtbox(p);
    const r = { x0: b.x0 - 0.004, x1: b.x1 + 0.004, y0: b.y0 - 0.004, y1: b.y1 + 0.004 };
    for (const s of this.segs) {
      if (!s.hazard || !this.segTouches(s, r)) continue;
      // away from the closest point of the line, and always a bit upwards
      const cx = p.x;
      const cy = p.y - h / 2;
      const ex = s.bx - s.ax;
      const ey = s.by - s.ay;
      const t = Math.max(0, Math.min(1, ((cx - s.ax) * ex + (cy - s.ay) * ey) / (ex * ex + ey * ey)));
      const qx = s.ax + ex * t;
      const qy = s.ay + ey * t;
      let dx = cx - qx;
      let dy = cy - qy;
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      if (dy > -0.5) {
        dy = -0.5;
        const l2 = Math.hypot(dx, dy);
        dx /= l2;
        dy /= l2;
      }
      p.damage = Math.min(999, p.damage + HAZARD_DAMAGE);
      const kb = (0.9 + p.damage * 0.008) * this.k;
      p.vx = dx * kb;
      p.vy = dy * kb;
      p.grounded = false;
      p.ground = null;
      p.hitstunUntil = now + 0.2 + kb * 0.15;
      p.hitAt = now;
      p.attack = null;
      p.pound = false;
      p.dashUntil = 0;
      p.hazardReady = now + 0.6;
      this.burst(qx, qy, "#FF5A5A", 18, 0.7);
      this.onEvent?.({ type: "hit", target: p.id, strong: kb > 1.2 });
      return;
    }
  }

  hasPlatforms() {
    return !this.fallback;
  }

  /** Where a player of slot i (of n) starts: on the floor closest to its share of the width, with room above. */
  private spawnPoint(i: number, n: number): { x: number; y: number } {
    const tx = (this.ar * (i + 1)) / (n + 1);
    const h = this.h;
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (const f of this.segs) {
      if (!f.floor || f.hazard || f.maxX - f.minX < h * 0.4) continue;
      const x = Math.min(f.maxX - h * 0.2, Math.max(f.minX + h * 0.2, tx));
      const y = this.yOn(f, x);
      if (y < h * 1.2) continue;
      // a line right above would trap the figure
      if (this.segs.some((s) => s !== f && crosses(x, y - 0.002, x, y - h * 1.1, s))) continue;
      // prefer platforms near the target x, then higher ones
      const d = Math.abs(x - tx) + Math.max(0, y - 0.2) * 0.15;
      if (d < bestD) {
        bestD = d;
        best = { x, y };
      }
    }
    // no floor to stand on: drop in from the top, above every line
    return best ?? { x: tx, y: h * 1.05 };
  }

  private yOn(f: Seg, x: number) {
    const t = f.bx === f.ax ? 0 : Math.min(1, Math.max(0, (x - f.ax) / (f.bx - f.ax)));
    return f.ay + (f.by - f.ay) * t;
  }

  // ---------- players ----------

  list() {
    return this.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      pixels: p.pixels,
      special: p.special,
      source: p.source,
      damage: p.damage,
      stocks: p.stocks,
      out: p.out,
      waiting: p.waiting,
      offline: p.offline,
      item: p.item,
      itemLeft: p.item ? Math.max(0, Math.ceil(p.itemUntil - this.time)) : 0,
    }));
  }

  has(id: string) {
    return this.players.some((p) => p.id === id);
  }

  full() {
    return this.players.length >= MAX_PLAYERS;
  }

  /** Add or update a player. Returns its colour, or null if the game is full. */
  addPlayer(id: string, name: string, char: PixelCharacter, source: InputSource): string | null {
    const existing = this.players.find((p) => p.id === id);
    if (existing) {
      existing.name = name || char.name;
      existing.pixels = char.pixels;
      existing.special = char.special ?? "ball";
      existing.offline = false;
      this.onEvent?.({ type: "players" });
      return existing.color;
    }
    if (this.full()) return null;
    const used = new Set(this.players.map((p) => p.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    const p: Player = {
      id,
      name: name || char.name,
      color: PLAYER_COLORS[slot % PLAYER_COLORS.length],
      pixels: char.pixels,
      special: char.special ?? "ball",
      source,
      slot,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      facing: 1,
      grounded: false,
      ground: null,
      jumps: 1,
      jumpCut: false,
      recoveryUsed: false,
      airDashUsed: false,
      dashUntil: 0,
      pound: false,
      damage: 0,
      stocks: this.lives,
      out: false,
      waiting: this.phase !== "lobby",
      respawnAt: null,
      invulnUntil: 0,
      hitstunUntil: 0,
      attack: null,
      attackReady: 0,
      specialReady: 0,
      landAt: -1,
      hitAt: -10,
      hazardReady: 0,
      item: null,
      itemUntil: 0,
      frozenUntil: 0,
      input: NO_INPUT,
      latch: { jump: false, attack: false, special: false },
      offline: false,
    };
    this.players.push(p);
    if (!p.waiting) this.place(p, true);
    this.onEvent?.({ type: "players" });
    return p.color;
  }

  removePlayer(id: string) {
    this.players = this.players.filter((p) => p.id !== id);
    this.onEvent?.({ type: "players" });
    this.checkWinner();
  }

  setOffline(id: string, offline: boolean) {
    const p = this.players.find((x) => x.id === id);
    if (!p) return;
    p.offline = offline;
    if (offline) p.input = NO_INPUT;
    this.onEvent?.({ type: "players" });
  }

  setCharacter(id: string, char: PixelCharacter) {
    const p = this.players.find((x) => x.id === id);
    if (!p) return;
    p.pixels = char.pixels;
    p.special = char.special ?? "ball";
    if (p.source !== "phone") p.name = char.name;
    this.onEvent?.({ type: "players" });
  }

  setInput(id: string, input: PadInput) {
    const p = this.players.find((x) => x.id === id);
    if (!p) return;
    const prev = p.input;
    if (input.jump && !prev.jump) p.latch.jump = true;
    if (input.attack && !prev.attack) p.latch.attack = true;
    if (input.special && !prev.special) p.latch.special = true;
    p.input = input;
  }

  /** Button presses that happened between two input messages (a quick tap): counted at the next step. */
  tap(id: string, press: { jump?: boolean; attack?: boolean; special?: boolean }) {
    const p = this.players.find((x) => x.id === id);
    if (!p) return;
    if (press.jump) p.latch.jump = true;
    if (press.attack) p.latch.attack = true;
    if (press.special) p.latch.special = true;
  }

  private place(p: Player, fresh: boolean) {
    const n = Math.max(2, this.players.length);
    const s = this.spawnPoint(p.slot % n, n);
    p.x = s.x;
    p.y = s.y;
    p.vx = 0;
    p.vy = 0;
    p.grounded = false;
    p.ground = null;
    p.attack = null;
    p.pound = false;
    p.dashUntil = 0;
    p.respawnAt = null;
    p.hitstunUntil = 0;
    p.jumps = 1;
    p.recoveryUsed = false;
    p.airDashUsed = false;
    p.item = null;
    p.frozenUntil = 0;
    p.facing = s.x < this.ar / 2 ? 1 : -1;
    if (fresh) p.damage = 0;
    p.invulnUntil = this.time + (fresh ? 1 : 2);
    this.burst(p.x, p.y - this.h / 2, p.color, 18, 0.5);
  }

  // ---------- phases ----------

  /** Start a fight (countdown first). Needs at least two players. */
  start() {
    const players = this.players.filter((p) => !p.offline);
    if (players.length < 2) return false;
    this.players = players;
    this.shots = [];
    this.clearItems();
    this.restoreBreakables();
    for (const p of players) {
      p.stocks = this.lives;
      p.out = false;
      p.waiting = false;
      p.damage = 0;
      this.place(p, true);
    }
    this.setPhase("countdown");
    return true;
  }

  toLobby() {
    this.winner = null;
    this.shots = [];
    this.clearItems();
    this.restoreBreakables();
    for (const p of this.players) {
      p.out = false;
      p.waiting = false;
      p.stocks = this.lives;
      this.place(p, true);
    }
    this.setPhase("lobby");
  }

  private clearItems() {
    this.boxes = [];
    this.blasts = [];
    this.nextBoxAt = 0;
  }

  private setPhase(phase: GamePhase) {
    this.phase = phase;
    this.phaseAt = this.time;
    this.onEvent?.({ type: "phase", phase });
  }

  private checkWinner() {
    if (this.phase !== "fight") return;
    const alive = this.players.filter((p) => !p.out && !p.waiting);
    if (alive.length <= 1) {
      const w = alive[0];
      this.winner = w ? { name: w.name, color: w.color, pixels: w.pixels } : null;
      if (w) for (let i = 0; i < 4; i++) this.burst(w.x, w.y - this.h, PLAYER_COLORS[i * 2], 30, 1.2);
      this.setPhase("over");
    }
  }

  // ---------- simulation ----------

  update(nowMs: number) {
    const now = nowMs / 1000;
    if (!this.last) this.last = now;
    this.acc += Math.min(0.1, Math.max(0, now - this.last));
    this.last = now;
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.step(STEP);
    }
  }

  private step(dt: number) {
    this.time += dt;
    const now = this.time;
    if (this.phase === "countdown" && now - this.phaseAt >= 3) this.setPhase("fight");
    if (this.phase === "over" && now - this.phaseAt >= 6) this.toLobby();
    const frozen = this.phase === "countdown";

    for (const p of this.players) {
      if (p.out || p.waiting) continue;
      if (p.respawnAt !== null) {
        if (now >= p.respawnAt) this.place(p, false);
        continue;
      }
      this.move(p, dt, frozen);
      if (p.respawnAt === null && !p.out) this.hazardStep(p);
    }
    for (const p of this.players) if (p.attack) this.attackStep(p);
    this.shotStep(dt);
    this.itemStep(dt);

    // practice: broken lines grow back after a while
    if (this.phase === "lobby") {
      let grew = false;
      for (const b of this.breakables) {
        if (b.hp <= 0 && now - b.brokeAt > BREAK_REGROW) {
          b.hp = BREAK_HP;
          b.hitAt = -10;
          grew = true;
        }
      }
      if (grew) this.refreshSegs();
    }

    // particles
    for (const q of this.parts) {
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.vy += 1.2 * dt;
      q.vx *= 1 - 1.5 * dt;
    }
    this.parts = this.parts.filter((q) => now - q.born < q.life);
    this.rays = this.rays.filter((r) => now - r.born < 1.2);
    this.blasts = this.blasts.filter((b) => now - b.born < 0.5);
  }

  // ---------- items ----------

  private itemStep(dt: number) {
    const now = this.time;
    const h = this.h;
    // items run out
    for (const p of this.players) {
      if (p.item && now >= p.itemUntil) {
        p.item = null;
        if (p.respawnAt === null && !p.out && !p.waiting) this.burst(p.x, p.y - h * 1.3, "#FFFFFF", 8, 0.3);
      }
    }
    const playing = this.phase === "lobby" || this.phase === "fight";
    if (this.itemMode === "off" || !playing) {
      if (this.itemMode === "off") this.boxes = [];
      return;
    }
    const rate = ITEM_RATE[this.itemMode];
    if (!this.nextBoxAt) this.nextBoxAt = now + rate.min / 2 + Math.random() * (rate.max - rate.min) / 2;
    if (now >= this.nextBoxAt) {
      this.nextBoxAt = now + rate.min + Math.random() * (rate.max - rate.min);
      if (this.boxes.length < rate.most) this.boxes.push({ kind: ITEM_KINDS[Math.floor(Math.random() * ITEM_KINDS.length)], x: this.boxX(), y: -0.02, born: now });
    }
    const half = (BOX_SIZE * h) / 2;
    this.boxes = this.boxes.filter((b) => {
      if (now - b.born > BOX_LIFE || b.y > 1.4) return false;
      // fall until it rests on a line (and again when that line breaks)
      const ny = b.y + BOX_FALL * dt;
      let land: number | null = null;
      for (const f of this.segs) {
        if (!f.floor || b.x < f.minX || b.x > f.maxX) continue;
        const sy = this.yOn(f, b.x);
        if (sy >= b.y - 0.003 && sy <= ny && (land === null || sy < land)) land = sy;
      }
      b.y = land ?? ny;
      // picked up by touching it
      const box = { x0: b.x - half, x1: b.x + half, y0: b.y - half * 2, y1: b.y };
      for (const p of this.players) {
        if (p.out || p.waiting || p.respawnAt !== null) continue;
        if (!rectsOverlap(box, this.hurtbox(p))) continue;
        p.item = b.kind;
        p.itemUntil = now + ITEM_TIME;
        p.specialReady = Math.min(p.specialReady, now + 0.2);
        this.burst(b.x, b.y - half, "#FFD93D", 22, 0.6);
        this.onEvent?.({ type: "item", target: p.id, kind: b.kind });
        return false;
      }
      return true;
    });
  }

  /** Where a new box falls: above a line that can be stood on, if there is one. */
  private boxX() {
    const W = this.ar;
    for (let i = 0; i < 12; i++) {
      const x = W * (0.08 + Math.random() * 0.84);
      if (this.segs.some((f) => f.floor && !f.hazard && x >= f.minX && x <= f.maxX)) return x;
    }
    return W * (0.2 + Math.random() * 0.6);
  }

  /** ✦ while holding an item: the item's attack instead of the figure's own special. */
  private useItem(p: Player, item: ItemKind) {
    const now = this.time;
    const k = this.k;
    const h = this.h;
    p.specialReady = now + ITEM_COOLDOWN[item];
    const shot = (kind: ShotKind, vx: number, vy: number) => {
      const x = p.x + p.facing * h * 0.5;
      const y = p.y - h * 0.55;
      if (this.blocked(p.x, y, x, y)) {
        if (kind === "rocket" || kind === "bomb") this.explode(p.x + p.facing * h * 0.3, y, kind, p);
        else this.burst(p.x + p.facing * h * 0.3, y, p.color, 8, 0.3);
        return;
      }
      this.shots.push({ kind, owner: p.id, color: p.color, x, y, vx, vy, born: now, bounces: 0 });
    };
    switch (item) {
      case "rocket":
        shot("rocket", p.facing * 1.7 * k, 0);
        break;
      case "ice":
        shot("ice", p.facing * 1.0 * k, 0);
        break;
      case "bomb":
        shot("bomb", p.facing * 0.6 * k, -0.7 * k);
        break;
      case "hammer":
        this.startMove(p, "hammer");
        break;
      case "stars": {
        // stars rain from the top over every other figure (lines above them give shelter)
        const targets = this.players.filter((q) => q !== p && !q.out && !q.waiting && q.respawnAt === null);
        const xs: number[] = [];
        for (const q of targets) xs.push(q.x + (Math.random() - 0.5) * h * 1.2, q.x + (Math.random() - 0.5) * h * 2);
        while (xs.length < 6) xs.push(this.ar * (0.05 + Math.random() * 0.9));
        xs.slice(0, 10).forEach((x, i) => {
          this.shots.push({ kind: "star", owner: p.id, color: "#FFD93D", x, y: -0.04 - i * 0.07, vx: 0, vy: 1.2 * k, born: now, bounces: 0 });
        });
        this.burst(p.x, p.y - h, "#FFD93D", 16, 0.6);
        break;
      }
    }
  }

  /** Rocket and bomb blow up: everything nearby flies away (not through lines), breakable lines take two hits. */
  private explode(x: number, y: number, kind: "rocket" | "bomb", owner: Player | undefined) {
    const def = BLASTS[kind];
    const h = this.h;
    const r = def.r * h;
    const color = owner?.color ?? "#FFFFFF";
    this.blasts.push({ x, y, r, color, born: this.time });
    this.burst(x, y, "#FFD93D", 26, 1.0);
    this.burst(x, y, "#FF9F43", 18, 0.7);
    for (const q of this.players) {
      if (!this.canBeHit(q)) continue;
      if (q === owner && !def.self) continue;
      if (!circleRect(x, y, r, this.hurtbox(q))) continue;
      if (this.blocked(x, y, q.x, q.y - h * 0.5)) continue;
      this.hit(q, color, def, q.x >= x ? 1 : -1, q.x, q.y - h * 0.5);
    }
    const area = { x0: x - r * 0.8, x1: x + r * 0.8, y0: y - r * 0.8, y1: y + r * 0.8 };
    for (const b of this.breakables) {
      if (b.hp > 0 && b.segs.some((s) => this.segTouches(s, area))) this.damageBreakable(b, 2 * HIT_PTS, x, y);
    }
  }

  private startMove(p: Player, kind: MoveKind) {
    p.attack = { kind, start: this.time, hit: new Set() };
  }

  private special(p: Player) {
    const now = this.time;
    const k = this.k;
    const h = this.h;
    p.specialReady = now + SPECIAL_COOLDOWN[p.special];
    const shot = (kind: ShotKind, vx: number, vy: number) => {
      const x = p.x + p.facing * h * 0.5;
      const y = p.y - h * 0.55;
      // right in front of a line: it fizzles instead of appearing on the other side
      if (this.blocked(p.x, y, x, y)) {
        this.burst(p.x + p.facing * h * 0.3, y, p.color, 8, 0.3);
        return;
      }
      this.shots.push({ kind, owner: p.id, color: p.color, x, y, vx, vy, born: now, bounces: 0 });
    };
    switch (p.special) {
      case "ball":
        shot("ball", p.facing * 1.1 * k, 0);
        break;
      case "homing":
        shot("homing", p.facing * 0.6 * k, -0.15 * k);
        break;
      case "fire":
        shot("fire", p.facing * 0.95 * k, -0.6 * k);
        break;
      case "dash":
        if (!p.grounded) {
          if (p.airDashUsed) {
            p.specialReady = now;
            return;
          }
          p.airDashUsed = true;
        }
        p.dashUntil = now + 0.22;
        this.startMove(p, "dash");
        break;
      case "boo":
        // a short moment nobody can hit Bu
        p.invulnUntil = Math.max(p.invulnUntil, now + 0.4);
        this.startMove(p, "boo");
        break;
      case "pound":
        p.pound = true;
        if (p.grounded) {
          p.vy = -0.9 * k;
          p.grounded = false;
          p.ground = null;
        }
        break;
      default:
        // zap, spin, tongue
        this.startMove(p, p.special);
    }
  }

  private move(p: Player, dt: number, frozen: boolean) {
    const now = this.time;
    const k = this.k;
    const h = this.h;
    const iced = now < p.frozenUntil;
    const stunned = now < p.hitstunUntil || iced;
    const inp = frozen || iced || this.phase === "over" ? NO_INPUT : p.input;
    const latch = p.latch;
    const jumpP = latch.jump && !frozen;
    const atkP = latch.attack && !frozen;
    const spP = latch.special && !frozen;
    latch.jump = latch.attack = latch.special = false;
    const dashing = now < p.dashUntil;

    const ax = Math.abs(inp.x) > 0.25 ? Math.sign(inp.x) * Math.min(1, (Math.abs(inp.x) - 0.15) / 0.7) : 0;
    if (dashing) {
      p.vx = p.facing * 2.0 * k;
    } else if (!stunned) {
      if (p.grounded) p.vx = approach(p.vx, ax * RUN * k, (ax ? GROUND_ACC : GROUND_FRICTION * 2) * k * dt);
      else if (ax) p.vx = approach(p.vx, ax * RUN * k, AIR_ACC * k * dt);
      else p.vx = approach(p.vx, 0, 0.6 * k * dt);
      if (ax && !p.attack && !p.pound) p.facing = ax > 0 ? 1 : -1;
    } else if (p.grounded) {
      p.vx = approach(p.vx, 0, GROUND_FRICTION * k * dt);
    }

    if (!stunned && !dashing) {
      // jump, double jump
      if (jumpP && !p.pound) {
        if (p.grounded) {
          p.vy = -JUMP * k;
          p.grounded = false;
          p.ground = null;
          p.jumpCut = false;
          this.burst(p.x, p.y, "#FFFFFF", 6, 0.25);
        } else if (p.jumps > 0) {
          p.jumps--;
          p.vy = -JUMP2 * k;
          p.jumpCut = false;
          this.burst(p.x, p.y, p.color, 10, 0.35);
        }
      }
      // let go early = lower jump
      if (p.vy < -0.45 * k && !inp.jump && !p.jumpCut && !p.pound) {
        p.vy *= 0.55;
        p.jumpCut = true;
      }
      // attack: up, down (in the air a spike, on the ground a kick at the floor) or to the side
      if (atkP && !p.attack && !p.pound && now >= p.attackReady) {
        this.startMove(p, inp.y < -0.5 ? "up" : inp.y > 0.5 ? "down" : "side");
        p.attackReady = now + 0.32;
      }
      // special: up = light jump (recovery) for everybody, otherwise the figure's own move
      if (spP && !p.pound) {
        if (inp.y < -0.5) {
          if (!p.recoveryUsed) {
            p.recoveryUsed = true;
            p.jumps = 0;
            p.vy = -RECOVER * k;
            // the full height, also without holding jump
            p.jumpCut = true;
            p.grounded = false;
            p.ground = null;
            this.burst(p.x, p.y - h / 2, p.color, 24, 0.6);
          }
        } else if (now >= p.specialReady && !p.attack) {
          if (p.item) this.useItem(p, p.item);
          else this.special(p);
        }
      }
    }

    // gravity, faster when holding down
    const fastFall = !p.grounded && !stunned && p.vy > 0 && inp.y > 0.6;
    if (dashing) p.vy = 0;
    else p.vy += GRAVITY * k * (fastFall ? 1.8 : 1) * dt;
    const maxFall = MAX_FALL * k * (fastFall ? 1.5 : 1);
    if (!stunned && !p.pound && p.vy > maxFall) p.vy = maxFall;
    // the sword whirl slows the fall, the ground pound speeds it up
    if (p.attack?.kind === "spin" && p.vy > 0.3 * k) p.vy = 0.3 * k;
    if (p.pound && p.vy > -0.1 * k) {
      p.vy = 2.6 * k;
      p.vx *= 0.9;
    }

    const prevX = p.x;
    const prevY = p.y;

    // sideways: the body (knees, belly, head) stops at any line
    p.x += p.vx * dt;
    if (p.x !== prevX) {
      let blocked = false;
      // probe at the front edge of the body, not its middle
      const edge = Math.sign(p.x - prevX) * h * 0.32;
      for (const f of BODY_PROBES) {
        const hy = prevY - h * f;
        for (const s of this.segs) {
          // the floor it stands on rises into the body on slopes; a steep line it rests on doesn't count as floor
          if (s === p.ground && s.floor) continue;
          // at knee height a line flat enough to stand on is a hill to walk up, not a wall (the landing steps up)
          if (f === BODY_PROBES[0] && s.floor) continue;
          if (crosses(prevX + edge, hy, p.x + edge, hy, s)) {
            blocked = true;
            break;
          }
        }
        if (blocked) break;
      }
      if (blocked) {
        p.x = prevX;
        p.vx = stunned ? -p.vx * 0.4 : 0;
        p.dashUntil = 0;
      }
    }

    // up: the head bumps into lines
    p.y += p.vy * dt;
    if (p.vy < 0) {
      let hitY: number | null = null;
      for (const s of this.segs) {
        const t = crossT(p.x, prevY - h, p.x, p.y - h, s);
        if (t !== null) {
          const y = prevY - h + (p.y - prevY) * t;
          if (hitY === null || y > hitY) hitY = y;
        }
      }
      if (hitY !== null) {
        p.y = hitY + h + 0.002;
        p.vy = stunned ? -p.vy * 0.3 : 0;
      }
    }

    // slanted walls must not slide into the body while it moves up or down: push it out sideways
    if (p.y !== prevY) this.pushOutOfWalls(p);

    // down: land on lines (from above; every line is solid)
    const wasGrounded = p.grounded;
    if (p.vy >= 0) {
      const up = wasGrounded ? 0.02 : 0.003;
      const down = wasGrounded ? 0.02 : 0;
      let best = Infinity;
      let bestSeg: Seg | null = null;
      // the middle of the feet first; at an edge or in a corner one foot on a floor is enough
      for (const fx of [p.x, p.x - h * FOOT, p.x + h * FOOT]) {
        for (const f of this.segs) {
          if (!f.floor || fx < f.minX - 0.002 || fx > f.maxX + 0.002) continue;
          const sy = this.yOn(f, fx);
          if (sy >= prevY - up && sy <= p.y + down && sy < best) {
            best = sy;
            bestSeg = f;
          }
        }
        if (bestSeg) break;
      }
      // falling onto steep lines (wedged in a gap narrower than the figure, or onto the end of a wall):
      // it rests on them instead of falling through. Not while walking: that would climb walls.
      if (!bestSeg && (!wasGrounded || (p.ground && !p.ground.floor))) {
        for (const f of this.segs) {
          if (f.floor) continue;
          const t = crossT(p.x, prevY - 0.003, p.x, p.y, f);
          if (t === null) continue;
          const sy = prevY - 0.003 + (p.y - prevY + 0.003) * t;
          if (sy < best) {
            best = sy;
            bestSeg = f;
          }
        }
      }
      if (bestSeg) {
        // jumping onto a breakable line cracks it too (a real landing, not a small step)
        const stomp = !wasGrounded && !p.pound && p.vy > 0.5 * k ? bestSeg.br : null;
        if (!wasGrounded) {
          p.landAt = now;
          if (p.vy > 0.6) this.burst(p.x, best, "#FFFFFF", 5, 0.2);
        }
        p.y = best;
        p.vy = 0;
        p.grounded = true;
        p.ground = bestSeg;
        p.jumps = 1;
        p.recoveryUsed = false;
        p.airDashUsed = false;
        if (p.pound) {
          p.pound = false;
          this.startMove(p, "wave");
          this.burst(p.x - h, best, "#FFFFFF", 12, 0.6);
          this.burst(p.x + h, best, "#FFFFFF", 12, 0.6);
        }
        if (stomp) this.damageBreakable(stomp, LAND_PTS, p.x, best);
      } else {
        p.grounded = false;
        p.ground = null;
      }
    } else {
      p.grounded = false;
      p.ground = null;
    }

    // closed sides: the edges of the stage are walls (a figure flying from a hit bounces off)
    if (this.closedSides) {
      const half = h * 0.32;
      if (p.x < half || p.x > this.ar - half) {
        p.x = Math.min(this.ar - half, Math.max(half, p.x));
        p.vx = stunned ? -p.vx * 0.4 : 0;
        p.dashUntil = 0;
      }
    }

    // blast zones: off the stage = KO
    const W = this.ar;
    if (p.x < -0.35 || p.x > W + 0.35 || p.y > 1.35 || p.y < -0.7) this.ko(p);
  }

  /**
   * After a move up or down: a slanted wall can now reach into the body (it slides along it while
   * falling). At each body height, a wall between the middle and the edge pushes the figure out by
   * that much, whatever pieces the drawn line is made of. Walls on both sides (a gap narrower than
   * the figure) or a line in the way: it stays put (and rests on the lines, see the landing).
   */
  private pushOutOfWalls(p: Player) {
    const h = this.h;
    const edge = h * 0.32;
    const need = [0, 0]; // how far the left edge must go right / the right edge must go left
    for (const f of BODY_PROBES) {
      const y = p.y - h * f;
      for (const [k, side] of [[0, -1], [1, 1]] as const) {
        let best: number | null = null;
        for (const s of this.segs) {
          if (s.floor || s === p.ground) continue;
          const t = crossT(p.x, y, p.x + side * edge, y, s);
          if (t !== null && (best === null || t < best)) best = t;
        }
        if (best !== null) need[k] = Math.max(need[k], edge * (1 - best) + 0.0005);
      }
    }
    if (need[0] && need[1]) return;
    const shift = need[0] ? need[0] : -need[1];
    if (!shift) return;
    const nx = p.x + shift;
    const lead = Math.sign(shift) * edge;
    if (this.segs.some((o) => BODY_PROBES.some((g) => crosses(p.x + lead, p.y - h * g, nx + lead, p.y - h * g, o)))) return;
    p.x = nx;
    if (p.vx * shift < 0) p.vx = 0;
  }

  private ko(p: Player) {
    const W = this.ar;
    const cx = Math.min(W, Math.max(0, p.x));
    const cy = Math.min(1, Math.max(0, p.y));
    // the ray points from where the figure left towards the middle of the stage
    const angle = Math.atan2(0.5 - cy, W / 2 - cx);
    this.rays.push({ x: cx, y: cy, angle, color: p.color, born: this.time });
    this.burst(cx, cy, p.color, 40, 1.4);
    this.onEvent?.({ type: "ko", target: p.id });
    p.attack = null;
    p.pound = false;
    p.dashUntil = 0;
    p.item = null;
    p.frozenUntil = 0;
    p.vx = p.vy = 0;
    if (this.phase === "fight") {
      p.stocks--;
      if (p.stocks <= 0) {
        p.out = true;
        p.respawnAt = null;
        this.onEvent?.({ type: "players" });
        this.checkWinner();
        return;
      }
    }
    p.damage = 0;
    p.respawnAt = this.time + 1.2;
    this.onEvent?.({ type: "players" });
  }

  private hurtbox(q: Player) {
    const h = this.h;
    return { x0: q.x - h * 0.36, x1: q.x + h * 0.36, y0: q.y - h, y1: q.y };
  }

  private canBeHit(q: Player) {
    return !q.out && !q.waiting && q.respawnAt === null && this.time >= q.invulnUntil && this.phase !== "countdown";
  }

  /** Is there a line between the two points? */
  private blocked(x0: number, y0: number, x1: number, y1: number) {
    return this.segs.some((s) => crosses(x0, y0, x1, y1, s));
  }

  /** How far (in figure heights) a beam move reaches before the first line. */
  private reach(p: Player, m: MoveDef): number {
    const h = this.h;
    const y = p.y - h * ((m.box.y0 + m.box.y1) / 2);
    const x0 = p.x;
    const x1 = p.x + p.facing * m.box.x1 * h;
    let best = 1;
    for (const s of this.segs) {
      const t = crossT(x0, y, x1, y, s);
      if (t !== null && t < best) best = t;
    }
    return best * m.box.x1;
  }

  private attackStep(p: Player) {
    const a = p.attack!;
    const m = MOVES[a.kind];
    const t = this.time - a.start;
    if (t > m.end || p.respawnAt !== null) {
      p.attack = null;
      return;
    }
    if (t < m.from || t > m.to) return;
    const h = this.h;
    const beam = a.kind === "zap" || a.kind === "tongue";
    const xa = p.x + p.facing * m.box.x0 * h;
    const xb = p.x + p.facing * (beam ? this.reach(p, m) : m.box.x1) * h;
    const box = { x0: Math.min(xa, xb), x1: Math.max(xa, xb), y0: p.y - m.box.y1 * h, y1: p.y - m.box.y0 * h };
    for (const q of this.players) {
      if (q === p || a.hit.has(q.id) || !this.canBeHit(q)) continue;
      if (!rectsOverlap(box, this.hurtbox(q))) continue;
      // lines are solid: no hitting through them
      if (this.blocked(p.x, p.y - h * 0.5, q.x, q.y - h * 0.5)) continue;
      a.hit.add(q.id);
      let hit: Hit = m;
      // a spike only works in the air
      if (a.kind === "down" && q.grounded) hit = MOVES.up;
      const dir = m.dir === "facing" ? p.facing : m.dir === "pull" ? -p.facing : q.x >= p.x ? 1 : -1;
      this.hit(q, p.color, hit, dir, (Math.max(box.x0, q.x - h * 0.36) + Math.min(box.x1, q.x + h * 0.36)) / 2, q.y - h * 0.5);
    }
    // breakable lines take a hit too (heavy moves count twice)
    for (const b of this.breakables) {
      const key = `br:${b.id}`;
      if (b.hp <= 0 || a.hit.has(key)) continue;
      if (!b.segs.some((s) => this.segTouches(s, box))) continue;
      a.hit.add(key);
      this.damageBreakable(b, (a.kind === "wave" || a.kind === "spin" || a.kind === "hammer" ? 2 : 1) * HIT_PTS, (box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2);
    }
  }

  private shotStep(dt: number) {
    const now = this.time;
    const k = this.k;
    const h = this.h;
    this.shots = this.shots.filter((s) => {
      const def = SHOTS[s.kind];
      const owner = this.players.find((q) => q.id === s.owner);
      if (now - s.born > def.life) {
        // the bomb's fuse has burnt down
        if (s.kind === "bomb") this.explode(s.x, s.y, "bomb", owner);
        return false;
      }
      if (s.kind === "homing") {
        // steer towards the nearest other figure
        let target: Player | null = null;
        let best = Infinity;
        for (const q of this.players) {
          if (q.id === s.owner || !this.canBeHit(q)) continue;
          const d = Math.hypot(q.x - s.x, q.y - h / 2 - s.y);
          if (d < best) {
            best = d;
            target = q;
          }
        }
        if (target) {
          const want = Math.atan2(target.y - h / 2 - s.y, target.x - s.x);
          const cur = Math.atan2(s.vy, s.vx);
          let diff = want - cur;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const turn = Math.max(-3 * dt, Math.min(3 * dt, diff));
          const speed = 0.6 * k;
          s.vx = Math.cos(cur + turn) * speed;
          s.vy = Math.sin(cur + turn) * speed;
        }
      }
      if (s.kind === "fire" || s.kind === "bomb") s.vy += 2.6 * k * dt;
      const px = s.x;
      const py = s.y;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      // lines are solid: the fireball bounces on floors, everything else stops
      for (const seg of this.segs) {
        if (!crosses(px, py, s.x, s.y, seg)) continue;
        if (s.kind === "rocket" || (s.kind === "bomb" && seg.br)) {
          this.explode(px, py, s.kind, owner);
          return false;
        }
        if (s.kind === "bomb") {
          // bounces off lines, a little less each time
          s.x = px;
          s.y = py;
          if (seg.floor) {
            s.vy = -Math.abs(s.vy) * 0.45;
            s.vx *= 0.7;
          } else s.vx = -s.vx * 0.6;
          break;
        }
        if (seg.br) {
          this.damageBreakable(seg.br, HIT_PTS, px, py);
          return false;
        }
        if (s.kind === "fire" && seg.floor && s.vy > 0 && s.bounces < 3) {
          s.bounces++;
          s.x = px;
          s.y = py;
          s.vy = -0.9 * k;
          break;
        }
        this.burst(px, py, s.color, 6, 0.25);
        return false;
      }
      // closed sides: shots stop at the edge (the bomb bounces off)
      if (this.closedSides && (s.x < 0 || s.x > this.ar)) {
        if (s.kind === "bomb") {
          s.x = Math.min(this.ar, Math.max(0, s.x));
          s.vx = -s.vx * 0.6;
        } else {
          const ex = Math.min(this.ar, Math.max(0, s.x));
          if (s.kind === "rocket") this.explode(ex, s.y, "rocket", owner);
          else this.burst(ex, s.y, s.color, 6, 0.25);
          return false;
        }
      }
      const r = def.r * h;
      for (const q of this.players) {
        if (q.id === s.owner || !this.canBeHit(q)) continue;
        if (!circleRect(s.x, s.y, r, this.hurtbox(q))) continue;
        if (s.kind === "rocket" || s.kind === "bomb") this.explode(s.x, s.y, s.kind, owner);
        else this.hit(q, s.color, def, s.kind === "star" ? (q.x >= s.x ? 1 : -1) : s.vx > 0 ? 1 : -1, s.x, s.y);
        return false;
      }
      return true;
    });
  }

  private hit(q: Player, color: string, a: Hit, dir: number, hx: number, hy: number) {
    q.damage = Math.min(999, q.damage + a.dmg);
    const kb = (a.base + q.damage * a.growth) * this.k;
    const ang = (a.angle * Math.PI) / 180;
    q.vx = dir * Math.cos(ang) * kb;
    q.vy = -Math.sin(ang) * kb;
    if (q.vy < 0) {
      q.grounded = false;
      q.ground = null;
    }
    q.hitstunUntil = this.time + 0.12 + kb * 0.22;
    q.hitAt = this.time;
    // ice freezes; any other hit breaks the ice
    q.frozenUntil = a.freeze ? this.time + a.freeze : 0;
    q.attack = null;
    q.pound = false;
    q.dashUntil = 0;
    const strong = kb > 1.2;
    this.burst(hx, hy, color, strong ? 26 : 12, strong ? 0.9 : 0.5);
    this.onEvent?.({ type: "hit", target: q.id, strong });
  }

  private burst(x: number, y: number, color: string, n: number, speed: number) {
    const now = this.time;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random() * 0.7);
      this.parts.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - speed * 0.3,
        born: now,
        life: 0.3 + Math.random() * 0.5,
        color,
        size: 0.004 + Math.random() * 0.006,
      });
    }
    if (this.parts.length > 500) this.parts.splice(0, this.parts.length - 500);
  }

  // ---------- snapshot ----------

  view(): GameView {
    const now = this.time;
    const fb = this.fallback ? this.segs[this.segs.length - 1] : null;
    return {
      t: now,
      phase: this.phase,
      countdown: this.phase === "countdown" ? Math.max(0, 3 - (now - this.phaseAt)) : 0,
      winner: this.winner,
      size: this.h,
      lives: this.lives,
      floor: fb ? [fb.ax, fb.ay, fb.bx, fb.by] : null,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        pixels: p.pixels,
        x: p.x,
        y: p.y,
        vx: p.vx,
        vy: p.vy,
        facing: p.facing,
        grounded: p.grounded,
        damage: p.damage,
        stocks: p.stocks,
        hidden: p.out || p.waiting || p.respawnAt !== null,
        out: p.out,
        waiting: p.waiting,
        offline: p.offline,
        invuln: now < p.invulnUntil && p.attack?.kind !== "boo",
        stunned: now < p.hitstunUntil,
        attack: p.attack?.kind ?? null,
        reach: p.attack && (p.attack.kind === "zap" || p.attack.kind === "tongue") ? this.reach(p, MOVES[p.attack.kind]) : 0,
        pound: p.pound,
        item: p.item,
        itemLeft: p.item ? Math.max(0, p.itemUntil - now) : 0,
        frozen: now < p.frozenUntil,
        attackT: p.attack ? now - p.attack.start : 0,
        landT: p.landAt < 0 ? 9 : now - p.landAt,
        hitT: now - p.hitAt,
      })),
      shots: this.shots.map((s) => ({ kind: s.kind, x: s.x, y: s.y, vx: s.vx, vy: s.vy, color: s.color })),
      parts: this.parts.map((q) => ({ x: q.x, y: q.y, color: q.color, size: q.size, a: 1 - (now - q.born) / q.life })),
      rays: this.rays.map((r) => ({ x: r.x, y: r.y, angle: r.angle, color: r.color, age: now - r.born })),
      join: this.phase === "lobby" ? this.join : null,
      hazards: this.allSegs.filter((s) => s.hazard).flatMap((s) => [s.ax, s.ay, s.bx, s.by]),
      broken: this.breakables.filter((b) => b.hp <= 0).map((b) => b.id),
      cracks: this.breakables.filter((b) => b.hp > 0 && b.hp < BREAK_HP).map((b) => ({ pts: b.pts, dmg: 1 - b.hp / BREAK_HP, flash: now - b.hitAt })),
      items: this.boxes.map((b) => ({ kind: b.kind, x: b.x, y: b.y, left: BOX_LIFE - (now - b.born) })),
      blasts: this.blasts.map((b) => ({ x: b.x, y: b.y, r: b.r, color: b.color, age: now - b.born })),
      closedSides: this.closedSides,
    };
  }
}

/** Where along (x0,y0)-(x1,y1) does it cross the segment (0..1), or null. */
function crossT(x0: number, y0: number, x1: number, y1: number, w: Seg): number | null {
  const d = (x1 - x0) * (w.by - w.ay) - (y1 - y0) * (w.bx - w.ax);
  if (Math.abs(d) < 1e-12) return null;
  const t = ((w.ax - x0) * (w.by - w.ay) - (w.ay - y0) * (w.bx - w.ax)) / d;
  const u = ((w.ax - x0) * (y1 - y0) - (w.ay - y0) * (x1 - x0)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

function crosses(x0: number, y0: number, x1: number, y1: number, w: Seg): boolean {
  return crossT(x0, y0, x1, y1, w) !== null;
}

function circleRect(cx: number, cy: number, r: number, b: { x0: number; x1: number; y0: number; y1: number }) {
  const nx = Math.min(b.x1, Math.max(b.x0, cx));
  const ny = Math.min(b.y1, Math.max(b.y0, cy));
  return (cx - nx) ** 2 + (cy - ny) ** 2 <= r * r;
}

function rectsOverlap(a: { x0: number; x1: number; y0: number; y1: number }, b: { x0: number; x1: number; y0: number; y1: number }) {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}
