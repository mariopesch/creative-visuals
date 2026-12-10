import type { ItemKind, PixelCharacter, SpecialKind } from "../types";

/** Figures are PIXEL_SIZE × PIXEL_SIZE pixels. */
export const PIXEL_SIZE = 12;

/** The colours a figure can use. "." is an empty pixel. Fixed so figures stay small and safe to send. */
export const PIXEL_PALETTE: { key: string; color: string }[] = [
  { key: "w", color: "#FFFFFF" },
  { key: "g", color: "#9AA3AD" },
  { key: "k", color: "#2B2F38" },
  { key: "r", color: "#FF5A5A" },
  { key: "o", color: "#FF9F43" },
  { key: "y", color: "#FFD93D" },
  { key: "l", color: "#6BCB77" },
  { key: "m", color: "#6EE7C8" },
  { key: "c", color: "#4CC9F0" },
  { key: "b", color: "#4D7CFE" },
  { key: "p", color: "#A66CFF" },
  { key: "i", color: "#FF8FC7" },
  { key: "n", color: "#A0673D" },
  { key: "s", color: "#F5C9A0" },
  { key: "d", color: "#8D5A3B" },
];

const COLOR_OF = new Map(PIXEL_PALETTE.map((p) => [p.key, p.color]));
const VALID = new RegExp(`^[.${PIXEL_PALETTE.map((p) => p.key).join("")}]{${PIXEL_SIZE * PIXEL_SIZE}}$`);

/** Every special move, in the order the pixel editor offers them. */
export const SPECIALS: SpecialKind[] = ["ball", "zap", "dash", "boo", "spin", "tongue", "homing", "fire", "pound"];

export function pixelColor(key: string): string | null {
  return COLOR_OF.get(key) ?? null;
}

export const EMPTY_PIXELS = ".".repeat(PIXEL_SIZE * PIXEL_SIZE);

/** Accepts only well-formed figures (they also come from phones over the network). */
export function cleanCharacter(x: unknown): PixelCharacter | null {
  if (!x || typeof x !== "object") return null;
  const c = x as Record<string, unknown>;
  if (typeof c.pixels !== "string" || !VALID.test(c.pixels)) return null;
  if (!/[^.]/.test(c.pixels)) return null;
  const name = typeof c.name === "string" ? cleanName(c.name) : "";
  const id = typeof c.id === "string" && /^[\w-]{1,40}$/.test(c.id) ? c.id : "x";
  const special = SPECIALS.includes(c.special as SpecialKind) ? (c.special as SpecialKind) : "ball";
  return { id, name: name || "?", pixels: c.pixels, special };
}

export function cleanName(s: string): string {
  return s.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 14);
}

const art = (rows: string[]) => {
  const s = rows.join("");
  if (s.length !== PIXEL_SIZE * PIXEL_SIZE) throw new Error("pixel art has the wrong size");
  return s;
};

/** Ready-made figures. They face right. */
export const CHARACTERS: PixelCharacter[] = [
  {
    id: "c-robot",
    special: "zap",
    name: "Volt",
    pixels: art([
      ".....yy.....",
      ".....gg.....",
      "..gggggggg..",
      "..gcwggcwg..",
      "..gggggggg..",
      "..ggkkkkgg..",
      ".bbbbbbbbbb.",
      "gbbbbyybbbbg",
      "gbbbbbbbbbbg",
      "..bbbbbbbb..",
      "..gg....gg..",
      "..kk....kk..",
    ]),
  },
  {
    id: "c-cat",
    special: "dash",
    name: "Mika",
    pixels: art([
      ".o........o.",
      ".oo......oo.",
      ".oooooooooo.",
      ".owkoooowko.",
      ".ooooiioooo.",
      "..oowwwwoo..",
      "...oooooo...",
      "..oowwwwoo.o",
      "..oowwwwoo.o",
      "..ooooooooo.",
      "..oo....oo..",
      "..ww....ww..",
    ]),
  },
  {
    id: "c-ghost",
    special: "boo",
    name: "Bu",
    pixels: art([
      "....wwww....",
      "..wwwwwwww..",
      ".wwwwwwwwww.",
      ".wwkkwwkkww.",
      ".wwkpwwkpww.",
      ".wwwwwwwwww.",
      ".wwiwwwwiww.",
      ".wwwwkkwwww.",
      "wwwwwwwwwwww",
      ".wwwwwwwwww.",
      ".wwwwwwwwww.",
      ".w.ww..ww.w.",
    ]),
  },
  {
    id: "c-knight",
    special: "spin",
    name: "Rina",
    pixels: art([
      "....rrr.....",
      "...ggggg....",
      "..ggggggg...",
      "..ggggggg...",
      "..gkkkkkg...",
      "..ggggggg...",
      "..rrrrrrr.w.",
      ".grrryrrrgw.",
      ".grrrrrrrgw.",
      "..rrrrrrr.n.",
      "..gg...gg...",
      "..kk...kk...",
    ]),
  },
  {
    id: "c-frog",
    special: "tongue",
    name: "Quak",
    pixels: art([
      "............",
      ".www....www.",
      ".wkw....wkw.",
      ".llllllllll.",
      "llllllllllll",
      "llkkkkkkkkll",
      ".llllllllll.",
      "..lyyyyyyl..",
      ".llyyyyyyll.",
      ".llllllllll.",
      "ll.l....l.ll",
      "lll......lll",
    ]),
  },
  {
    id: "c-alien",
    special: "homing",
    name: "Zork",
    pixels: art([
      "..m......m..",
      "...m....m...",
      "...mmmmmm...",
      "..mmmmmmmm..",
      ".mkkmmmmkkm.",
      ".mkwmmmmkwm.",
      "..mmmmmmmm..",
      "...mmkkmm...",
      "..pppppppp..",
      ".mpppyypppm.",
      "...pp..pp...",
      "...mm..mm...",
    ]),
  },
  {
    id: "c-flame",
    special: "fire",
    name: "Flammi",
    pixels: art([
      ".....y......",
      "....yy...y..",
      "...yyoy..y..",
      "..yyooyyyy..",
      "..yoooooyy..",
      ".yowkoowkoy.",
      "..yoorrooy..",
      ".yorrrrrroy.",
      ".yorrrrrroy.",
      "..yorrrroy..",
      "...yooooy...",
      "....yyyy....",
    ]),
  },
  {
    id: "c-bear",
    special: "pound",
    name: "Brummi",
    pixels: art([
      ".nn......nn.",
      ".nnnnnnnnnn.",
      ".nnnnnnnnnn.",
      ".nkwnnnnkwn.",
      ".nnnssssnnn.",
      "..nnskksnn..",
      "...nnnnnn...",
      ".nnnssssnnn.",
      "nnnnssssnnnn",
      "..nnnnnnnn..",
      "..nnn..nnn..",
      "..dd....dd..",
    ]),
  },
];

/** Every item, in the order they are listed. */
export const ITEM_KINDS: ItemKind[] = ["rocket", "ice", "hammer", "bomb", "stars"];

/** Icons of the items (shown in the falling boxes, above the figure and on the phone). */
export const ITEMS: Record<ItemKind, string> = {
  rocket: art([
    "........ww..",
    ".......wrrw.",
    "......wrrrw.",
    ".....wgggw..",
    "....wgcggw..",
    "...wgggggw..",
    "..rwgggw....",
    ".rrrwgw.....",
    ".orrrw......",
    "yoor.r......",
    "yyo.........",
    "y...........",
  ]),
  ice: art([
    ".....ww.....",
    "..w..cc..w..",
    "...wccccw...",
    "..ccwccwcc..",
    ".w.ccwwcc.w.",
    "wcccwwwwcccw",
    "wcccwwwwcccw",
    ".w.ccwwcc.w.",
    "..ccwccwcc..",
    "...wccccw...",
    "..w..cc..w..",
    ".....ww.....",
  ]),
  hammer: art([
    "..gggggggg..",
    ".gwwwwwwwwg.",
    ".gggggggggg.",
    ".kgggggggk..",
    "..kkkkkkkk..",
    ".....nd.....",
    ".....nd.....",
    ".....nd.....",
    ".....nd.....",
    ".....nd.....",
    ".....dd.....",
    "....dddd....",
  ]),
  bomb: art([
    ".......y.o..",
    "........y...",
    ".......nd.y.",
    "......nd....",
    "....kkkkk...",
    "...kkkkkkk..",
    "..kkwkkkkkk.",
    "..kwkkkkkkk.",
    "..kkkkkkkkk.",
    "..kkkkkkkkk.",
    "...kkkkkkk..",
    "....kkkkk...",
  ]),
  stars: art([
    ".....y......",
    ".....y......",
    "....yyy.....",
    "yyyyywyyyy..",
    ".yyywwyyy...",
    "..yyyyyy..w.",
    "..yyyyyy.www",
    ".yyy..yyy.w.",
    ".yy....yy...",
    "....w.......",
    "...www......",
    "....w.......",
  ]),
};

/** Colours of the players, in joining order. */
export const PLAYER_COLORS = ["#FF5A5A", "#4D9BFF", "#FFD93D", "#6BCB77", "#FF8FC7", "#FF9F43", "#A66CFF", "#6EE7C8"];

export const MAX_PLAYERS = PLAYER_COLORS.length;

interface SpriteSet {
  normal: HTMLCanvasElement;
  white: HTMLCanvasElement;
}
const sprites = new Map<string, SpriteSet>();

/** The figure as a tiny canvas (and a white silhouette for hit flashes), cached by its pixels. */
export function spriteOf(pixels: string): SpriteSet | null {
  if (typeof document === "undefined") return null;
  let s = sprites.get(pixels);
  if (s) return s;
  const make = (white: boolean) => {
    const c = document.createElement("canvas");
    c.width = PIXEL_SIZE;
    c.height = PIXEL_SIZE;
    const ctx = c.getContext("2d")!;
    for (let i = 0; i < pixels.length; i++) {
      const col = pixelColor(pixels[i]);
      if (!col) continue;
      ctx.fillStyle = white ? "#FFFFFF" : col;
      ctx.fillRect(i % PIXEL_SIZE, Math.floor(i / PIXEL_SIZE), 1, 1);
    }
    return c;
  };
  s = { normal: make(false), white: make(true) };
  if (sprites.size > 64) sprites.clear();
  sprites.set(pixels, s);
  return s;
}
