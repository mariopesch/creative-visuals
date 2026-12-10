"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { initLang, useT } from "@/lib/i18n";
import { CHARACTERS, ITEMS, cleanCharacter } from "@/lib/game/pixels";
import { connectRelay, randomId, relayBase, type LinkStatus, type RelayLink } from "@/lib/game/net";
import { Peer, webrtcAvailable } from "@/lib/game/peer";
import { BTN_ATTACK, BTN_JUMP, BTN_SPECIAL, isRoomCode, type GamePhase, type HostToPad, type PadToHost, type RelayToPad } from "@/lib/game/protocol";
import type { ItemKind, PixelCharacter } from "@/lib/types";
import PixelEditor from "./PixelEditor";
import { Sprite } from "./Sprite";

const NAME_KEY = "lichtwerk.pad.name";
const FIGURES_KEY = "lichtwerk.pad.figures";
const CHAR_KEY = "lichtwerk.pad.char";

function load<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

function padId(): string {
  try {
    const s = window.sessionStorage.getItem("lichtwerk.padId");
    if (s) return s;
    const id = randomId("pad");
    window.sessionStorage.setItem("lichtwerk.padId", id);
    return id;
  } catch {
    return randomId("pad");
  }
}

type Screen = "join" | "draw" | "play";

interface Status {
  phase: GamePhase;
  damage: number;
  stocks: number;
  lives: number;
  out: boolean;
  winner: string | null;
  item?: ItemKind | null;
  itemLeft?: number;
}

/** The phone as a game controller: pick or draw a figure, then stick + three buttons. */
export default function PadView() {
  const t = useT();
  const [room, setRoom] = useState("");
  const [roomInput, setRoomInput] = useState("");
  const [screen, setScreen] = useState<Screen>("join");
  const [name, setName] = useState("");
  const [myFigures, setMyFigures] = useState<PixelCharacter[]>([]);
  const [roster, setRoster] = useState<PixelCharacter[]>([]);
  const [charId, setCharId] = useState<string>(CHARACTERS[0].id);
  const [editing, setEditing] = useState<PixelCharacter | null>(null);
  const [link, setLink] = useState<LinkStatus>("connecting");
  const [hostThere, setHostThere] = useState(true);
  const [color, setColor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const relay = useRef<RelayLink | null>(null);
  const joined = useRef(false);
  const joinMsg = useRef<PadToHost | null>(null);
  const lastItem = useRef<string | null>(null);
  const stopPeerRef = useRef<(() => void) | null>(null);

  // input state, sent whenever it changes (and every half second as a heartbeat);
  // c counts the presses of each button, so the host also gets taps that are over already
  const input = useRef({ x: 0, y: 0, b: 0, c: [0, 0, 0] });
  const seq = useRef(Date.now() % 1_000_000);
  /** requests to the relay on their way, and whether a newer state is waiting */
  const sending = useRef<{ busy: number; again: boolean }>({ busy: 0, again: false });
  /** direct link to the host (WebRTC); while it isn't open everything goes through the relay */
  const peer = useRef<Peer | null>(null);
  const [direct, setDirect] = useState(false);

  const allFigures = [...CHARACTERS, ...roster, ...myFigures];
  const current = allFigures.find((c) => c.id === charId) ?? CHARACTERS[0];

  useEffect(() => {
    initLang();
    const params = new URLSearchParams(window.location.search);
    const r = params.get("room") ?? "";
    if (isRoomCode(r)) setRoom(r);
    setName(load(NAME_KEY, ""));
    setMyFigures((load<unknown[]>(FIGURES_KEY, []) ?? []).map(cleanCharacter).filter((c): c is PixelCharacter => !!c));
    setCharId(load(CHAR_KEY, CHARACTERS[Math.floor(Math.random() * CHARACTERS.length)].id));
  }, []);

  const sendInput = useCallback(() => {
    const r = relay.current;
    if (!r || !joined.current) return;
    const make = (): PadToHost => {
      const { x, y, b, c } = input.current;
      return { type: "input", s: ++seq.current, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, b, c: [...c] };
    };
    // direct link: every change goes out at once
    if (peer.current?.state === "open" && peer.current.send(make())) return;
    // relay: at most two requests on their way, changes in between are merged into the next one
    if (sending.current.busy >= 2) {
      sending.current.again = true;
      return;
    }
    sending.current.busy++;
    void r.send(make()).finally(() => {
      sending.current.busy--;
      if (sending.current.again) {
        sending.current.again = false;
        sendInput();
      }
    });
  }, []);

  // connect to the room
  useEffect(() => {
    if (!room) return;
    const id = padId();
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    // a direct link to the host, so input stays in the local network (tried again a few times if it fails)
    const startPeer = () => {
      if (closed || !webrtcAvailable() || !joined.current) return;
      if (peer.current && peer.current.state !== "closed") return;
      if (retry) clearTimeout(retry);
      retry = null;
      attempts++;
      let opened = false;
      const p: Peer = new Peer(
        "offer",
        (sig) => void r.send(sig),
        (m) => handleHost(m as HostToPad),
        (state) => {
          if (peer.current !== p) return;
          setDirect(state === "open");
          if (state === "open") {
            opened = true;
            attempts = 0;
            sendInput();
          }
          if (state === "closed") {
            peer.current = null;
            if (opened) attempts = 0;
            if (!closed && joined.current && attempts < 4) retry = setTimeout(startPeer, [2000, 5000, 15000, 30000][attempts] ?? 30000);
          }
        },
      );
      peer.current = p;
    };
    const stopPeer = () => {
      if (retry) clearTimeout(retry);
      retry = null;
      const p = peer.current;
      peer.current = null;
      p?.close();
      setDirect(false);
    };

    const sayHello = async (r: RelayLink) => {
      const ok = await r.send({ type: "hello" } satisfies PadToHost);
      setHostThere(ok);
      if (ok && joined.current && joinMsg.current) void r.send(joinMsg.current);
    };

    const handleHost = (m: HostToPad) => {
      switch (m.type) {
        case "roster":
          setRoster((m.characters ?? []).map(cleanCharacter).filter((c): c is PixelCharacter => !!c).map((c) => ({ ...c, id: `host-${c.id}` })));
          setHostThere(true);
          break;
        case "joined":
          joined.current = true;
          setColor(m.color);
          setError(null);
          setScreen("play");
          attempts = 0;
          startPeer();
          break;
        case "full":
          joined.current = false;
          setError(t("pad.full"));
          break;
        case "kicked":
          joined.current = false;
          stopPeer();
          setScreen("join");
          setStatus(null);
          break;
        case "status":
          // a short double buzz when an item is picked up
          if (m.item && m.item !== lastItem.current) navigator.vibrate?.([30, 40, 30]);
          lastItem.current = m.item ?? null;
          setStatus(m);
          break;
        case "hit":
          navigator.vibrate?.(60);
          break;
        case "rtc":
          void peer.current?.handle(m);
          break;
      }
    };

    const r = connectRelay({
      base: relayBase(),
      room,
      role: "pad",
      id,
      onStatus: (s) => {
        setLink(s);
        if (s === "online") void sayHello(r);
      },
      onEvent: (e) => {
        if (e.from === "relay") {
          const m = e.msg as RelayToPad;
          if (m.type === "hostGone") {
            setHostThere(false);
            stopPeer();
          }
          if (m.type === "hostBack") void sayHello(r);
          return;
        }
        handleHost(e.msg as HostToPad);
      },
    });
    relay.current = r;
    const beat = setInterval(sendInput, 500);
    stopPeerRef.current = stopPeer;
    return () => {
      closed = true;
      clearInterval(beat);
      stopPeer();
      stopPeerRef.current = null;
      r.close();
      relay.current = null;
    };
  }, [room, sendInput, t]);

  // keep the screen on while playing
  useEffect(() => {
    setCanFullscreen(!!document.fullscreenEnabled && matchMedia("(pointer: coarse)").matches);
  }, []);

  useEffect(() => {
    if (screen !== "play") return;
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as unknown as { wakeLock?: { request: (k: string) => Promise<{ release: () => Promise<void> }> } };
    void nav.wakeLock?.request("screen").then((l) => (lock = l), () => {});
    return () => void lock?.release().catch(() => {});
  }, [screen]);

  const join = () => {
    const r = relay.current;
    if (!r) return;
    store(NAME_KEY, name);
    store(CHAR_KEY, current.id);
    const msg: PadToHost = {
      type: "join",
      name: name.trim(),
      char: { id: current.id.replace(/^host-/, ""), name: current.name, pixels: current.pixels, special: current.special ?? "ball" },
    };
    joinMsg.current = msg;
    joined.current = true;
    void r.send(msg).then((ok) => {
      if (!ok) {
        joined.current = false;
        setHostThere(false);
      }
    });
  };

  const leave = () => {
    void relay.current?.send({ type: "leave" } satisfies PadToHost);
    joined.current = false;
    stopPeerRef.current?.();
    joinMsg.current = null;
    setScreen("join");
    setStatus(null);
  };

  const setButton = (bit: number, down: boolean) => {
    const b = down ? input.current.b | bit : input.current.b & ~bit;
    if (b === input.current.b) return;
    input.current.b = b;
    if (down) {
      const i = bit === BTN_JUMP ? 0 : bit === BTN_ATTACK ? 1 : 2;
      input.current.c[i] = (input.current.c[i] + 1) % 1000;
    }
    if (down) navigator.vibrate?.(12);
    sendInput();
  };

  const setStick = (x: number, y: number) => {
    const c = input.current;
    if (Math.abs(c.x - x) < 0.08 && Math.abs(c.y - y) < 0.08 && !(x === 0 && y === 0 && (c.x || c.y))) return;
    c.x = x;
    c.y = y;
    sendInput();
  };

  // ---------- screens ----------

  if (!room) {
    return (
      <div className="pad-page">
        <div className="pad-card">
          <h1 className="pad-title">{t("pad.gameTitle")}</h1>
          <p className="muted">{t("pad.enterRoom")}</p>
          <input
            className="text-input"
            inputMode="numeric"
            maxLength={4}
            value={roomInput}
            placeholder="1234"
            aria-label={t("game.room")}
            onChange={(e) => setRoomInput(e.target.value.replace(/\D/g, ""))}
          />
          <button className="primary" disabled={!isRoomCode(roomInput)} onClick={() => setRoom(roomInput)}>
            {t("pad.next")}
          </button>
        </div>
      </div>
    );
  }

  if (screen === "draw") {
    return (
      <div className="pad-page scroll">
        <div className="pad-card wide">
          <h1 className="pad-title">{t("game.newFigure")}</h1>
          <PixelEditor
            initial={editing}
            onCancel={() => setScreen("join")}
            onSave={(c) => {
              const list = myFigures.some((x) => x.id === c.id) ? myFigures.map((x) => (x.id === c.id ? c : x)) : [...myFigures, c];
              setMyFigures(list);
              store(FIGURES_KEY, list);
              setCharId(c.id);
              setScreen("join");
            }}
            onDelete={
              editing
                ? () => {
                    const list = myFigures.filter((x) => x.id !== editing.id);
                    setMyFigures(list);
                    store(FIGURES_KEY, list);
                    setCharId(CHARACTERS[0].id);
                    setScreen("join");
                  }
                : undefined
            }
          />
        </div>
      </div>
    );
  }

  const offline = link !== "online" || !hostThere;

  if (screen === "join") {
    return (
      <div className="pad-page scroll">
        <div className="pad-card wide pad-joincard">
          <div className="pad-join-main">
            <div className="pad-head">
              <h1 className="pad-title">{t("pad.gameTitle")}</h1>
              <span className="muted">
                {t("game.room")} {room}
              </span>
            </div>
            {offline && <p className="pad-warn">{link !== "online" ? t("pad.connecting") : t("pad.noGame", { room })}</p>}
            <div className="pad-chosen">
              <Sprite pixels={current.pixels} size={72} glow={color ?? "#6EE7C8"} />
              <div className="pad-chosen-info">
                <p className="muted">
                  ✦ <b>{t(`special.${current.special ?? "ball"}`)}</b> · {t(`special.${current.special ?? "ball"}.hint`)}
                </p>
                <input
                  className="text-input"
                  value={name}
                  maxLength={14}
                  placeholder={t("pad.name")}
                  aria-label={t("pad.name")}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            </div>
          </div>
          <div className="pad-join-figs">
            <p className="lbl">{t("pad.pick")}</p>
            <div className="pixel-templates">
              {allFigures.map((c) => (
                <button
                  key={c.id}
                  className={`fig-tile big${c.id === current.id ? " on" : ""}`}
                  aria-label={c.name}
                  onClick={() => setCharId(c.id)}
                  onDoubleClick={() => {
                    if (myFigures.some((x) => x.id === c.id)) {
                      setEditing(c);
                      setScreen("draw");
                    }
                  }}
                >
                  <Sprite pixels={c.pixels} size={44} />
                  <span>{c.name}</span>
                </button>
              ))}
              <button
                className="fig-tile big add"
                onClick={() => {
                  setEditing(null);
                  setScreen("draw");
                }}
              >
                <span className="plus">+</span>
                <span>{t("pad.draw")}</span>
              </button>
            </div>
            {myFigures.some((x) => x.id === current.id) && (
              <button
                className="ghost"
                onClick={() => {
                  setEditing(current);
                  setScreen("draw");
                }}
              >
                {t("game.editFigure")}
              </button>
            )}
          </div>
          <div className="pad-join-go">
            {error && <p className="pad-warn">{error}</p>}
            <button
              className="primary pad-join"
              disabled={offline}
              onClick={() => {
                // the controller wants the whole screen, sideways (works where the browser allows it, e.g. Android)
                if (!joined.current) goFullscreen();
                join();
              }}
            >
              {joined.current ? t("pad.update") : t("pad.join")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // controller
  const phaseText = !status
    ? t("pad.waiting")
    : status.out
      ? t("pad.out")
      : status.phase === "over"
        ? status.winner
          ? t("game.wins", { name: status.winner })
          : t("game.draw")
        : t(`pad.phase.${status.phase}`);

  return (
    <div className="pad-page pad-play" style={{ ["--pc" as string]: color ?? "#6EE7C8" }}>
      <div className="pad-top">
        <Sprite pixels={current.pixels} size={36} glow={color ?? undefined} />
        <div className="pad-who">
          <b style={{ color: color ?? undefined }}>{name.trim() || current.name}</b>
          <span className="muted">
            {offline ? t("pad.connecting") : phaseText}
            <span className={`pad-net${direct ? " direct" : ""}`} title={t(direct ? "game.link.directHint" : "game.link.relayHint")}>
              {direct ? t("game.link.direct") : t("game.link.relay")}
            </span>
          </span>
        </div>
        {status && !status.out && <span className="pad-damage">{status.damage}%</span>}
        {status && status.phase !== "lobby" && (
          <span className="pad-lives" aria-label={t("game.lives")}>
            {Array.from({ length: status.lives }, (_, i) => (
              <i key={i} className={i < status.stocks ? "on" : ""} />
            ))}
          </span>
        )}
        {(!status || status.phase === "lobby") && (
          <button className="ghost small" onClick={() => setScreen("join")}>
            {t("pad.figure")}
          </button>
        )}
        {(!status || status.phase === "lobby") && (
          <button className="ghost small" onClick={leave}>
            {t("pad.leave")}
          </button>
        )}
        {canFullscreen && (
          <button className="ghost small pad-full" aria-label={t("pad.fullscreen")} title={t("pad.fullscreen")} onClick={toggleFullscreen}>
            ⛶
          </button>
        )}
      </div>
      <p className="pad-rotate">{t("pad.rotate")}</p>
      <div className="pad-controls">
        <Stick onChange={setStick} />
        <ActionButtons
          onChange={setButton}
          buttons={[
            status?.item
              ? { bit: BTN_SPECIAL, cls: "b-special has-item", label: `${t(`item.${status.item}`)} · ${status.itemLeft ?? 0}s`, sub: "✦", icon: ITEMS[status.item] }
              : { bit: BTN_SPECIAL, cls: "b-special", label: t(`special.${current.special ?? "ball"}`), sub: "✦" },
            { bit: BTN_ATTACK, cls: "b-attack", label: t("pad.btn.attack"), sub: "B" },
            { bit: BTN_JUMP, cls: "b-jump", label: t("pad.btn.jump"), sub: "A" },
          ]}
        />
      </div>
    </div>
  );
}

/** Floating stick: it appears where the thumb lands. */
function Stick({ onChange }: { onChange: (x: number, y: number) => void }) {
  const area = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ ox: number; oy: number; dx: number; dy: number } | null>(null);
  const pointer = useRef<number | null>(null);
  const R = 56;

  const update = (e: React.PointerEvent, origin?: { ox: number; oy: number }) => {
    const rect = area.current!.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const o = origin ?? pos ?? { ox: px, oy: py };
    let dx = px - o.ox;
    let dy = py - o.oy;
    const len = Math.hypot(dx, dy);
    if (len > R) {
      dx = (dx / len) * R;
      dy = (dy / len) * R;
    }
    setPos({ ox: o.ox, oy: o.oy, dx, dy });
    onChange(dx / R, dy / R);
  };

  const end = (e: React.PointerEvent) => {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    setPos(null);
    onChange(0, 0);
  };

  return (
    <div
      ref={area}
      className="pad-stick"
      onPointerDown={(e) => {
        if (pointer.current !== null) return;
        pointer.current = e.pointerId;
        capture(e);
        const rect = area.current!.getBoundingClientRect();
        update(e, { ox: e.clientX - rect.left, oy: e.clientY - rect.top });
      }}
      onPointerMove={(e) => {
        if (pointer.current === e.pointerId) update(e);
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {pos ? (
        <>
          <div className="stick-base" style={{ left: pos.ox, top: pos.oy, width: R * 2, height: R * 2 }} />
          <div className="stick-knob" style={{ left: pos.ox + pos.dx, top: pos.oy + pos.dy }} />
        </>
      ) : (
        <div className="stick-hint">
          <div className="stick-base idle" style={{ width: R * 2, height: R * 2 }} />
        </div>
      )}
    </div>
  );
}

interface ActionButton {
  bit: number;
  cls: string;
  label: string;
  sub: string;
  icon?: string;
}

/**
 * The three buttons as one touch area: every finger presses the button it is over, also a little
 * outside the circle (thumbs miss), and sliding the thumb from one button to the next works
 * without lifting it, like on a real gamepad.
 */
function ActionButtons({ buttons, onChange }: { buttons: ActionButton[]; onChange: (bit: number, down: boolean) => void }) {
  const refs = useRef(new Map<number, HTMLElement>());
  const fingers = useRef(new Map<number, number>());
  const [mask, setMask] = useState(0);
  const maskRef = useRef(0);

  const which = (x: number, y: number) => {
    let best = 0;
    let bestD = 1.3; // up to 30 % outside the circle still counts
    for (const [bit, el] of refs.current) {
      const r = el.getBoundingClientRect();
      const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)) / (r.width / 2);
      if (d < bestD) {
        bestD = d;
        best = bit;
      }
    }
    return best;
  };

  const apply = () => {
    let m = 0;
    for (const b of fingers.current.values()) m |= b;
    const prev = maskRef.current;
    if (m === prev) return;
    maskRef.current = m;
    setMask(m);
    for (const b of buttons) {
      if ((m & b.bit) !== (prev & b.bit)) onChange(b.bit, (m & b.bit) !== 0);
    }
  };

  const track = (e: React.PointerEvent) => {
    fingers.current.set(e.pointerId, which(e.clientX, e.clientY));
    apply();
  };
  const lift = (e: React.PointerEvent) => {
    if (!fingers.current.delete(e.pointerId)) return;
    apply();
  };

  return (
    <div
      className="pad-buttons"
      onPointerDown={(e) => {
        capture(e);
        track(e);
      }}
      onPointerMove={(e) => {
        if (fingers.current.has(e.pointerId)) track(e);
      }}
      onPointerUp={lift}
      onPointerCancel={lift}
      onLostPointerCapture={lift}
      onContextMenu={(e) => e.preventDefault()}
    >
      {buttons.map((b) => (
        <div
          key={b.bit}
          ref={(el) => {
            if (el) refs.current.set(b.bit, el);
            else refs.current.delete(b.bit);
          }}
          className={`pad-game-btn ${b.cls}${mask & b.bit ? " down" : ""}`}
          role="button"
          aria-label={`${b.sub} ${b.label}`}
          aria-pressed={(mask & b.bit) !== 0}
        >
          {b.icon ? <Sprite pixels={b.icon} size={34} /> : <b>{b.sub}</b>}
          <span>{b.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Fullscreen and sideways where the browser allows it (Android; iPhones have no fullscreen for pages). */
function goFullscreen() {
  if (typeof document === "undefined" || !matchMedia("(pointer: coarse)").matches) return;
  const el = document.documentElement;
  if (!document.fullscreenEnabled || document.fullscreenElement) return;
  el.requestFullscreen({ navigationUI: "hide" })
    .then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.("landscape"))
    .catch(() => {});
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else goFullscreen();
}

/** Keep getting the pointer's events when it leaves the element (may throw for pointers that are already gone). */
function capture(e: React.PointerEvent) {
  try {
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
}
