"use client";

import { useEffect, useState } from "react";
import { useProject } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { startProgram, useRuntime } from "@/lib/runtime";
import {
  KEYMAPS,
  addLocalPlayer,
  allCharacters,
  backToLobby,
  engine,
  groupRole,
  liveGame,
  removePlayer,
  setPlayerCharacter,
  startFight,
  startHosting,
  useGame,
  type PlayerInfo,
} from "@/lib/game/host";
import { customRelayServer, setRelayServer } from "@/lib/game/net";
import { MAX_PLAYERS } from "@/lib/game/pixels";
import type { LineRole, PixelCharacter } from "@/lib/types";

const ROLES: LineRole[] = ["solid", "hazard", "breakable", "off"];
import Stage from "../Stage";
import Dialog from "../Dialog";
import PixelEditor from "./PixelEditor";
import { QrCode, Sprite } from "./Sprite";
import { IconClose } from "../Icons";

/**
 * "Spiel" mode: the drawn strokes become platforms of a jump-and-run fight.
 * Players join with their phones (QR code), on the keyboard or with a gamepad.
 */
export default function GameMode() {
  const t = useT();
  const phase = useGame((s) => s.phase);
  const [panelOpen, setPanelOpen] = useState(true);

  useEffect(() => {
    // the drawn shapes keep their effects behind the game
    if (!useRuntime.getState().running) void startProgram();
    return startHosting();
  }, []);

  // Esc during a fight goes back to the lobby
  useEffect(() => {
    if (phase === "lobby") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") backToLobby();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);

  return (
    <>
      <Stage view="light" interaction="none" game={() => liveGame.view} />
      {phase === "lobby" ? (
        panelOpen ? (
          <Lobby onCollapse={() => setPanelOpen(false)} />
        ) : (
          <button className="primary game-open" onClick={() => setPanelOpen(true)}>
            {t("game.openPanel")}
          </button>
        )
      ) : (
        <div className="game-fightbar">
          <button className="ghost" onClick={backToLobby}>
            {t("game.toLobby")}
          </button>
        </div>
      )}
    </>
  );
}

function Lobby({ onCollapse }: { onCollapse: () => void }) {
  const t = useT();
  const { room, status, joinUrl, players, direct } = useGame();
  const game = useProject((s) => s.project.game);
  const groups = useProject((s) => s.project.groups);
  const strokes = useProject((s) => s.project.strokes);
  const setGame = useProject((s) => s.setGameSettings);
  const [editing, setEditing] = useState<PixelCharacter | "new" | null>(null);
  const [picking, setPicking] = useState<PlayerInfo | null>(null);
  const [server, setServer] = useState(customRelayServer);
  const [startHint, setStartHint] = useState(false);

  const lives = game?.lives ?? 3;
  const size = game?.size ?? "m";
  const items = game?.items ?? "normal";
  const sides = game?.sides ?? "open";
  const project = useProject((s) => s.project);
  const usedGroups = groups.filter((g) => strokes.some((s) => s.groupId === g.id));
  const custom = game?.characters ?? [];

  const setRole = (id: string, role: LineRole) => {
    // write every group's role, so the older `platformGroups` setting is no longer needed
    const roles: Record<string, LineRole> = {};
    for (const g of groups) roles[g.id] = groupRole(project, g.id);
    roles[id] = role;
    setGame({ groupRoles: roles, platformGroups: undefined });
  };

  const sourceLabel = (p: PlayerInfo) =>
    p.source === "phone" ? t("game.src.phone") : p.source === "gamepad" ? t("game.src.gamepad") : KEYMAPS[p.source as "keys1" | "keys2"]?.label;

  return (
    <aside className="panel game-panel" aria-label={t("mode.game")}>
      <div className="dialog-head">
        <h2>{t("mode.game")}</h2>
        <button className="round" aria-label={t("panel.minimize")} title={t("panel.minimize")} onClick={onCollapse}>
          <IconClose />
        </button>
      </div>

      <div className="section">
        <p className="lbl">{t("game.join")}</p>
        {status === "online" && joinUrl ? (
          <div className="game-join">
            <QrCode text={joinUrl} size={132} />
            <div className="game-join-text">
              <p className="game-room">
                {t("game.room")} <b>{room}</b>
              </p>
              <p className="muted game-url">{joinUrl}</p>
              <p className="muted">{t("game.joinHint")}</p>
            </div>
          </div>
        ) : status === "online" ? (
          <p className="muted">{t("game.noAddress")}</p>
        ) : status === "connecting" ? (
          <p className="muted">{t("game.connecting")}</p>
        ) : (
          <>
            <p className="muted">{t("game.offline")}</p>
            <div className="row">
              <input
                className="text-input game-server"
                value={server}
                placeholder="192.168.0.10:3000"
                aria-label={t("game.server")}
                onChange={(e) => setServer(e.target.value)}
              />
              <button
                className="ghost"
                onClick={() => {
                  setRelayServer(server);
                  window.location.reload();
                }}
              >
                {t("game.serverUse")}
              </button>
            </div>
          </>
        )}
      </div>

      <div className="section">
        <p className="lbl">{t("game.players", { n: players.length, max: MAX_PLAYERS })}</p>
        {players.length === 0 && <p className="muted">{t("game.noPlayers")}</p>}
        <ul className="game-players">
          {players.map((p) => (
            <li key={p.id} className={p.offline ? "offline" : ""}>
              <button
                className="fig-tile"
                disabled={p.source === "phone"}
                title={p.source === "phone" ? undefined : t("game.pickFigure")}
                aria-label={t("game.pickFigure")}
                onClick={() => setPicking(p)}
              >
                <Sprite pixels={p.pixels} size={34} glow={p.color} />
              </button>
              <span className="game-player-name" style={{ color: p.color }}>
                {p.name}
                {p.source === "phone" && !p.offline && (
                  <span className={`pad-net${direct[p.id] ? " direct" : ""}`} title={t(direct[p.id] ? "game.link.directHint" : "game.link.relayHint")}>
                    {t(direct[p.id] ? "game.link.direct" : "game.link.relay")}
                  </span>
                )}
              </span>
              <span className="muted game-player-src">{p.offline ? t("game.offlinePlayer") : `${sourceLabel(p)} · ✦ ${t(`special.${p.special}`)}`}</span>
              <button className="round small" aria-label={t("game.remove")} title={t("game.remove")} onClick={() => removePlayer(p.id)}>
                <IconClose />
              </button>
            </li>
          ))}
        </ul>
        <div className="row">
          {(["keys1", "keys2"] as const).map((k) =>
            players.some((p) => p.id === k) ? null : (
              <button key={k} className="ghost" onClick={() => addLocalPlayer(k)} disabled={players.length >= MAX_PLAYERS}>
                + {t("game.keyboard")} <span className="muted">{KEYMAPS[k].label}</span>
              </button>
            ),
          )}
        </div>
        <p className="muted">{t("game.gamepadHint")}</p>
      </div>

      <div className="section">
        <p className="lbl">{t("game.lives")}</p>
        <div className="switch" role="radiogroup">
          {[1, 2, 3, 5].map((n) => (
            <button key={n} role="radio" aria-checked={lives === n} className={lives === n ? "on" : ""} onClick={() => setGame({ lives: n })}>
              {n}
            </button>
          ))}
        </div>
      </div>

      <div className="section">
        <p className="lbl">{t("game.size")}</p>
        <div className="switch" role="radiogroup">
          {(["s", "m", "l"] as const).map((k) => (
            <button key={k} role="radio" aria-checked={size === k} className={size === k ? "on" : ""} onClick={() => setGame({ size: k })}>
              {t(`game.size.${k}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="section">
        <p className="lbl">{t("game.items")}</p>
        <div className="switch" role="radiogroup">
          {(["off", "normal", "many"] as const).map((k) => (
            <button key={k} role="radio" aria-checked={items === k} className={items === k ? "on" : ""} onClick={() => setGame({ items: k })}>
              {t(`game.items.${k}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="section">
        <p className="lbl">{t("game.sides")}</p>
        <div className="switch" role="radiogroup">
          {(["open", "closed"] as const).map((k) => (
            <button key={k} role="radio" aria-checked={sides === k} className={sides === k ? "on" : ""} onClick={() => setGame({ sides: k })}>
              {t(`game.sides.${k}`)}
            </button>
          ))}
        </div>
        <p className="muted">{t(`game.sides.${sides}.hint`)}</p>
      </div>

      <div className="section">
        <p className="lbl">{t("game.platforms")}</p>
        {usedGroups.length === 0 ? (
          <p className="muted">{t("game.noPlatforms")}</p>
        ) : (
          <>
            <ul className="game-roles">
              {usedGroups.map((g) => {
                const role = groupRole(project, g.id);
                return (
                  <li key={g.id}>
                    <span className="game-role-name">
                      <span className="gd" style={{ background: g.color }} />
                      {g.name}
                    </span>
                    <div className="switch small" role="radiogroup" aria-label={g.name}>
                      {ROLES.map((r) => (
                        <button key={r} role="radio" aria-checked={role === r} className={`${role === r ? "on" : ""} role-${r}`} title={t(`game.role.${r}.hint`)} onClick={() => setRole(g.id, r)}>
                          {t(`game.role.${r}`)}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="muted">{t("game.rolesHint")}</p>
          </>
        )}
      </div>

      <div className="section">
        <p className="lbl">{t("game.figures")}</p>
        <div className="pixel-templates">
          {custom.map((c) => (
            <button key={c.id} className="fig-tile" title={c.name} aria-label={c.name} onClick={() => setEditing(c)}>
              <Sprite pixels={c.pixels} size={34} />
            </button>
          ))}
          <button className="fig-tile add" onClick={() => setEditing("new")} aria-label={t("game.newFigure")} title={t("game.newFigure")}>
            +
          </button>
        </div>
        <p className="muted">{t("game.figuresHint")}</p>
      </div>

      <div className="section">
        <p className="lbl">{t("game.controls")}</p>
        <p className="muted">{t("game.controlsText")}</p>
      </div>

      <div className="section game-start">
        <button
          className="primary"
          onClick={() => {
            if (!startFight()) setStartHint(true);
          }}
        >
          {t("game.start")}
        </button>
        {(startHint || players.length < 2) && <p className="muted">{t("game.needTwo")}</p>}
      </div>

      {editing && (
        <Dialog title={t(editing === "new" ? "game.newFigure" : "game.editFigure")} onClose={() => setEditing(null)} closeLabel={t("menu.close")} wide>
          <PixelEditor
            initial={editing === "new" ? null : editing}
            onCancel={() => setEditing(null)}
            onSave={(c) => {
              useProject.getState().saveCharacter(c);
              setEditing(null);
            }}
            onDelete={editing === "new" ? undefined : () => {
              useProject.getState().deleteCharacter(editing.id);
              setEditing(null);
            }}
          />
        </Dialog>
      )}

      {picking && (
        <Dialog title={t("game.pickFigure")} onClose={() => setPicking(null)} closeLabel={t("menu.close")}>
          <div className="pixel-templates">
            {allCharacters().map((c) => (
              <button
                key={c.id}
                className={`fig-tile big${engine.list().find((p) => p.id === picking.id)?.pixels === c.pixels ? " on" : ""}`}
                title={c.name}
                aria-label={c.name}
                onClick={() => {
                  setPlayerCharacter(picking.id, c);
                  setPicking(null);
                }}
              >
                <Sprite pixels={c.pixels} size={48} />
                <span>{c.name}</span>
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </aside>
  );
}
