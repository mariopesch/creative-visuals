import qrcode from "qrcode-generator";
import { ITEMS, spriteOf } from "./pixels";
import { ITEM_TIME, type GameView, type PlayerView } from "./engine";
import { t } from "../i18n";

/**
 * Draws a game snapshot on top of the stage (editor and output window).
 * World units are stage heights, so 1 unit = `h` pixels in both directions.
 */
export function drawGame(ctx: CanvasRenderingContext2D, v: GameView, w: number, h: number) {
  const s = h;
  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // stand-in floor while nothing is drawn
  if (v.floor) {
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = Math.max(2, h * 0.006);
    ctx.lineCap = "round";
    ctx.setLineDash([h * 0.02, h * 0.02]);
    ctx.beginPath();
    ctx.moveTo(v.floor[0] * s, v.floor[1] * s);
    ctx.lineTo(v.floor[2] * s, v.floor[3] * s);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // closed sides: a soft glow along the left and right edge
  if (v.closedSides) {
    const gw = h * 0.03;
    for (const [x0, x1] of [[0, gw], [w, w - gw]]) {
      const g = ctx.createLinearGradient(x0, 0, x1, 0);
      g.addColorStop(0, "rgba(255,255,255,0.45)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(Math.min(x0, x1), 0, gw, h);
    }
  }

  drawHazards(ctx, v, s);
  drawCracks(ctx, v, s);

  // KO beams
  for (const r of v.rays) {
    const a = Math.max(0, 1 - r.age / 1.2);
    const len = h * 0.9 * Math.min(1, r.age * 4);
    const width = h * 0.12 * a;
    ctx.save();
    ctx.translate(r.x * s, r.y * s);
    ctx.rotate(r.angle);
    const g = ctx.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, withAlpha(r.color, a));
    g.addColorStop(1, withAlpha(r.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -width * 0.2);
    ctx.lineTo(len, -width);
    ctx.lineTo(len, width);
    ctx.lineTo(0, width * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawItems(ctx, v, s);

  for (const b of v.shots) drawShot(ctx, v, b, s);

  for (const p of v.players) if (!p.hidden) drawPlayer(ctx, v, p, s);

  // explosions: a flash that grows into a ring
  for (const b of v.blasts) {
    const k = Math.min(1, b.age / 0.5);
    const r = b.r * s * (0.4 + 0.6 * Math.sqrt(k));
    ctx.save();
    ctx.shadowColor = "#FF9F43";
    ctx.shadowBlur = r * 0.5;
    ctx.fillStyle = withAlpha("#FFD93D", 0.55 * (1 - k));
    ctx.beginPath();
    ctx.arc(b.x * s, b.y * s, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = withAlpha("#FFFFFF", 1 - k);
    ctx.lineWidth = v.size * s * 0.12 * (1 - k);
    ctx.stroke();
    ctx.restore();
  }

  // sparks
  for (const q of v.parts) {
    ctx.globalAlpha = Math.max(0, q.a);
    ctx.fillStyle = q.color;
    const r = q.size * s;
    ctx.fillRect(q.x * s - r / 2, q.y * s - r / 2, r, r);
  }
  ctx.globalAlpha = 1;

  drawHud(ctx, v, w, h);
  if (v.join) drawJoin(ctx, v.join, w, h);

  // big words in the middle
  if (v.phase === "countdown") {
    const n = Math.ceil(v.countdown);
    const f = v.countdown - Math.floor(v.countdown);
    bigText(ctx, n > 0 ? String(n) : t("game.go"), w / 2, h * 0.45, h * (0.2 + f * 0.06), "#FFFFFF");
  } else if (v.phase === "over") {
    if (v.winner) {
      const sp = spriteOf(v.winner.pixels);
      const size = h * 0.22;
      if (sp) {
        ctx.save();
        ctx.shadowColor = v.winner.color;
        ctx.shadowBlur = size * 0.3;
        ctx.drawImage(sp.normal, w / 2 - size / 2, h * 0.16, size, size);
        ctx.restore();
      }
      bigText(ctx, t("game.wins", { name: v.winner.name }), w / 2, h * 0.52, h * 0.09, v.winner.color);
    } else {
      bigText(ctx, t("game.draw"), w / 2, h * 0.45, h * 0.1, "#FFFFFF");
    }
  }
  ctx.restore();
}

function drawPlayer(ctx: CanvasRenderingContext2D, v: GameView, p: PlayerView, s: number) {
  const sp = spriteOf(p.pixels);
  if (!sp) return;
  const H = v.size * s;
  const time = v.t;
  let sx = 1;
  let sy = 1;
  let rot = 0;
  let bob = 0;
  const running = p.grounded && Math.abs(p.vx) > 0.05;
  if (p.stunned && p.hitT < 0.6) {
    rot = p.hitT * 14 * -p.facing;
  } else if (!p.grounded) {
    const st = Math.max(-0.12, Math.min(0.12, -p.vy * 0.08));
    sy = 1 + st;
    sx = 1 - st * 0.6;
  } else if (p.landT < 0.12) {
    sy = 0.84 + p.landT * 1.3;
    sx = 1.12 - p.landT;
  } else if (running) {
    bob = Math.abs(Math.sin(time * 16)) * H * 0.07;
    rot = Math.sin(time * 16) * 0.07 + p.facing * 0.06;
  } else {
    sy = 1 + Math.sin(time * 3) * 0.025;
  }
  if (p.attack === "side") rot += p.facing * 0.22 * Math.sin(Math.min(1, p.attackT / 0.2) * Math.PI);
  if (p.attack === "up") sy *= 1.08;
  if (p.attack === "spin") rot = p.attackT * 30 * p.facing;
  if (p.attack === "dash") rot = p.facing * 0.35;
  if (p.pound) {
    sy = 1.12;
    sx = 0.9;
  }

  const x = p.x * s;
  const y = p.y * s;

  if (p.attack) drawMove(ctx, p, x, y, H, time);
  // ground pound: a streak above the falling bear
  if (p.pound && p.vy > 0) {
    ctx.save();
    const g = ctx.createLinearGradient(x, y - H * 2.6, x, y - H * 0.5);
    g.addColorStop(0, withAlpha(p.color, 0));
    g.addColorStop(1, withAlpha(p.color, 0.8));
    ctx.fillStyle = g;
    ctx.fillRect(x - H * 0.35, y - H * 2.6, H * 0.7, H * 2.1);
    ctx.restore();
  }

  ctx.save();
  if (p.invuln) ctx.globalAlpha = 0.45 + 0.35 * Math.sin(time * 30);
  if (p.offline) ctx.globalAlpha = 0.35;
  ctx.translate(x, y - bob);
  ctx.translate(0, -H / 2);
  ctx.rotate(rot);
  ctx.scale(sx * p.facing, sy);
  ctx.shadowColor = p.color;
  ctx.shadowBlur = H * 0.25;
  ctx.drawImage(p.hitT < 0.1 ? sp.white : sp.normal, -H / 2, -H / 2, H, H);
  ctx.restore();

  // frozen: a block of ice around the figure
  if (p.frozen) {
    ctx.save();
    ctx.fillStyle = "rgba(76,201,240,0.35)";
    ctx.strokeStyle = "rgba(220,248,255,0.9)";
    ctx.lineWidth = Math.max(1.5, H * 0.04);
    ctx.shadowColor = "#4CC9F0";
    ctx.shadowBlur = H * 0.3;
    ctx.beginPath();
    ctx.rect(x - H * 0.55, y - H * 1.08, H * 1.1, H * 1.1);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - H * 0.35, y - H * 0.95);
    ctx.lineTo(x - H * 0.1, y - H * 0.7);
    ctx.stroke();
    ctx.restore();
  }

  // name tag with a little arrow in the player colour
  const fs = Math.max(11, H * 0.24);
  const ty = y - H * 1.12 - bob;
  ctx.save();
  ctx.font = `600 ${fs}px Lexend, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillStyle = p.color;
  ctx.beginPath();
  ctx.moveTo(x - fs * 0.3, ty - fs * 0.1);
  ctx.lineTo(x + fs * 0.3, ty - fs * 0.1);
  ctx.lineTo(x, ty + fs * 0.3);
  ctx.closePath();
  ctx.fill();
  ctx.fillText(p.name, x, ty - fs * 0.2);
  // the item it holds, with a ring that shows how long it lasts
  if (p.item) {
    const isz = H * 0.42;
    const ix = x;
    const iy = ty - fs * 1.3 - isz * 0.75;
    drawItemIcon(ctx, p.item, ix, iy, isz, p.itemLeft);
  }
  ctx.restore();
}

/** An item icon with a golden timer ring around it (blinks when the item is about to run out). */
function drawItemIcon(ctx: CanvasRenderingContext2D, kind: keyof typeof ITEMS, x: number, y: number, size: number, left: number) {
  const sp = spriteOf(ITEMS[kind]);
  ctx.save();
  if (left < 3 && Math.floor(left * 6) % 2 === 0) ctx.globalAlpha *= 0.4;
  const r = size * 0.72;
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#FFD93D";
  ctx.lineWidth = Math.max(1.5, size * 0.12);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, left / ITEM_TIME)));
  ctx.stroke();
  if (sp) ctx.drawImage(sp.normal, x - size / 2, y - size / 2, size, size);
  ctx.restore();
}

/** Item boxes: a glowing golden box with the item inside; on its way down a little parachute; blinks before it vanishes. */
function drawItems(ctx: CanvasRenderingContext2D, v: GameView, s: number) {
  const H = v.size * s;
  for (const b of v.items) {
    if (b.left < 3 && Math.floor(b.left * 6) % 2 === 0) continue;
    const size = H * 0.6;
    const x = b.x * s;
    const y = b.y * s;
    const bob = Math.sin(v.t * 4 + b.x * 10) * H * 0.03;
    ctx.save();
    ctx.translate(x, y - size / 2 + bob);
    ctx.shadowColor = "#FFD93D";
    ctx.shadowBlur = H * 0.4;
    ctx.fillStyle = "rgba(30,24,0,0.75)";
    ctx.strokeStyle = "#FFD93D";
    ctx.lineWidth = Math.max(2, H * 0.06);
    ctx.beginPath();
    ctx.roundRect(-size / 2, -size / 2, size, size, size * 0.18);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
    const sp = spriteOf(ITEMS[b.kind]);
    if (sp) ctx.drawImage(sp.normal, -size * 0.38, -size * 0.38, size * 0.76, size * 0.76);
    ctx.restore();
  }
}

/** The light of an attack: swooshes for the normal ones, one look per special move. */
function drawMove(ctx: CanvasRenderingContext2D, p: PlayerView, x: number, y: number, H: number, time: number) {
  const t = p.attackT;
  const f = p.facing;
  ctx.save();
  ctx.shadowColor = p.color;
  ctx.shadowBlur = H * 0.3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (p.attack) {
    case "side":
    case "up":
    case "down": {
      const k = Math.min(1, t / 0.16);
      ctx.strokeStyle = withAlpha(p.color, Math.max(0, 1 - Math.max(0, t - 0.12) / 0.14));
      ctx.lineWidth = H * 0.12;
      ctx.beginPath();
      if (p.attack === "side") {
        const cx = x + f * H * 0.35;
        const cy = y - H * 0.5;
        const start = -Math.PI / 2.2;
        const end = start + k * (Math.PI / 1.1);
        if (f > 0) ctx.arc(cx, cy, H * 0.6, start, end);
        else ctx.arc(cx, cy, H * 0.6, Math.PI - start, Math.PI - end, true);
      } else if (p.attack === "up") {
        ctx.arc(x, y - H * 0.75, H * 0.6, Math.PI + 0.3, Math.PI + 0.3 + k * (Math.PI - 0.6));
      } else {
        ctx.arc(x, y - H * 0.3, H * 0.6, 0.3, 0.3 + k * (Math.PI - 0.6));
      }
      ctx.stroke();
      break;
    }
    case "zap": {
      // charging spark, then a zig-zag bolt straight ahead
      const y0 = y - H * 0.52;
      const x0 = x + f * H * 0.4;
      if (t < 0.08) {
        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.arc(x0, y0, H * (0.08 + t * 1.5), 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      const a = Math.max(0, 1 - Math.max(0, t - 0.2) / 0.18);
      const len = H * Math.max(0, p.reach - 0.4) * Math.min(1, (t - 0.08) / 0.05);
      for (const [w, col] of [
        [H * 0.16, withAlpha(p.color, a)],
        [H * 0.05, withAlpha("#FFFFFF", a)],
      ] as [number, string][]) {
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        const n = 9;
        for (let i = 1; i <= n; i++) {
          const jit = i === n ? 0 : Math.sin(i * 12.9898 + Math.floor(time * 30) * 78.233) * H * 0.14;
          ctx.lineTo(x0 + f * (len * i) / n, y0 + jit);
        }
        ctx.stroke();
      }
      break;
    }
    case "dash": {
      ctx.strokeStyle = withAlpha(p.color, Math.max(0, 1 - t / 0.32));
      ctx.lineWidth = H * 0.06;
      for (const dy of [0.25, 0.5, 0.75]) {
        ctx.beginPath();
        ctx.moveTo(x - f * H * 0.5, y - H * dy);
        ctx.lineTo(x - f * H * (1.2 + dy), y - H * dy);
        ctx.stroke();
      }
      break;
    }
    case "boo": {
      // a wobbly ring that grows
      const r = H * (0.4 + Math.min(1, t / 0.22) * 1.4);
      ctx.strokeStyle = withAlpha(p.color, Math.max(0, 1 - t / 0.4));
      ctx.lineWidth = H * 0.1;
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        const rr = r * (1 + 0.08 * Math.sin(a * 6 + time * 20));
        const px = x + Math.cos(a) * rr;
        const py = y - H * 0.5 + Math.sin(a) * rr * 0.8;
        if (i) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
      ctx.stroke();
      break;
    }
    case "spin": {
      ctx.strokeStyle = withAlpha(p.color, Math.max(0, 1 - Math.max(0, t - 0.32) / 0.1));
      ctx.lineWidth = H * 0.1;
      const a0 = t * 30 * f;
      ctx.beginPath();
      ctx.ellipse(x, y - H * 0.5, H * 1.15, H * 0.45, 0, a0, a0 + Math.PI * 1.3);
      ctx.stroke();
      break;
    }
    case "tongue": {
      // out and back in
      const out = t < 0.16 ? t / 0.16 : Math.max(0, 1 - (t - 0.16) / 0.24);
      const x0 = x + f * H * 0.3;
      const y0 = y - H * 0.58;
      const x1 = x0 + f * H * Math.max(0, p.reach - 0.3) * out;
      ctx.shadowColor = "#FF8FC7";
      ctx.strokeStyle = "#FF8FC7";
      ctx.lineWidth = H * 0.1;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y0);
      ctx.stroke();
      ctx.fillStyle = "#FF8FC7";
      ctx.beginPath();
      ctx.arc(x1, y0, H * 0.13, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "hammer": {
      // raised behind, then smashed down in front
      const k = t < 0.12 ? 0 : Math.min(1, (t - 0.12) / 0.12);
      const ang = (-2.4 + k * 2.6) * f; // 0 = pointing forwards
      const px = x;
      const py = y - H * 0.55;
      const len = H * 1.25;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(f > 0 ? ang : Math.PI + ang);
      ctx.shadowBlur = H * 0.2;
      ctx.fillStyle = "#A0673D";
      ctx.fillRect(0, -H * 0.06, len, H * 0.12);
      ctx.fillStyle = "#9AA3AD";
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = H * 0.04;
      ctx.fillRect(len - H * 0.2, -H * 0.32, H * 0.42, H * 0.64);
      ctx.strokeRect(len - H * 0.2, -H * 0.32, H * 0.42, H * 0.64);
      ctx.restore();
      if (k >= 1) {
        ctx.strokeStyle = withAlpha("#FFFFFF", Math.max(0, 1 - (t - 0.24) / 0.25));
        ctx.lineWidth = H * 0.08;
        ctx.beginPath();
        ctx.arc(x + f * H * 1.3, y, H * (0.3 + (t - 0.24) * 2), Math.PI, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case "wave": {
      const k = Math.min(1, t / 0.2);
      ctx.strokeStyle = withAlpha(p.color, Math.max(0, 1 - t / 0.3));
      ctx.lineWidth = H * 0.12;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(x + side * H * 1.1 * k, y, H * 0.5, H * (0.6 - 0.3 * k), 0, Math.PI, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
  }
  ctx.restore();
}

function drawShot(ctx: CanvasRenderingContext2D, v: GameView, b: GameView["shots"][number], s: number) {
  const r = v.size * (b.kind === "homing" || b.kind === "bomb" ? 0.25 : 0.2) * s;
  const x = b.x * s;
  const y = b.y * s;
  const speed = Math.hypot(b.vx, b.vy) || 1;
  const ux = b.vx / speed;
  const uy = b.vy / speed;
  ctx.save();
  if (b.kind === "rocket") {
    // a body pointing where it flies, with a flame behind
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(uy, ux));
    ctx.shadowColor = "#FF9F43";
    ctx.shadowBlur = r * 3;
    ctx.fillStyle = Math.floor(v.t * 30) % 2 ? "#FFD93D" : "#FF9F43";
    ctx.beginPath();
    ctx.moveTo(-r * 1.2, -r * 0.45);
    ctx.lineTo(-r * (2.2 + Math.random() * 0.8), 0);
    ctx.lineTo(-r * 1.2, r * 0.45);
    ctx.fill();
    ctx.fillStyle = "#9AA3AD";
    ctx.fillRect(-r * 1.3, -r * 0.5, r * 2, r);
    ctx.fillStyle = "#FF5A5A";
    ctx.beginPath();
    ctx.moveTo(r * 0.7, -r * 0.5);
    ctx.lineTo(r * 1.5, 0);
    ctx.lineTo(r * 0.7, r * 0.5);
    ctx.fill();
  } else if (b.kind === "ice") {
    // a spinning crystal
    ctx.translate(x, y);
    ctx.rotate(v.t * 8);
    ctx.shadowColor = "#4CC9F0";
    ctx.shadowBlur = r * 3;
    ctx.fillStyle = "#BDEFFF";
    ctx.strokeStyle = "#4CC9F0";
    ctx.lineWidth = r * 0.2;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rr = i % 2 ? r * 0.45 : r * 1.1;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (b.kind === "bomb") {
    // black ball with a sparking fuse
    ctx.shadowColor = b.color;
    ctx.shadowBlur = r * 2;
    ctx.fillStyle = "#2B2F38";
    ctx.strokeStyle = b.color;
    ctx.lineWidth = r * 0.2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = Math.floor(v.t * 20) % 2 ? "#FFD93D" : "#FF5A5A";
    ctx.beginPath();
    ctx.arc(x + r * 0.6, y - r * 1.1, r * 0.35, 0, Math.PI * 2);
    ctx.fill();
  } else if (b.kind === "star") {
    // a falling star with a tail
    ctx.shadowColor = "#FFD93D";
    ctx.shadowBlur = r * 3;
    const g = ctx.createLinearGradient(x, y - r * 5, x, y);
    g.addColorStop(0, "rgba(255,217,61,0)");
    g.addColorStop(1, "rgba(255,217,61,0.6)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r * 0.4, y - r * 5, r * 0.8, r * 5);
    ctx.translate(x, y);
    ctx.rotate(v.t * 5);
    ctx.fillStyle = "#FFD93D";
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const rr = i % 2 ? r * 0.5 : r * 1.2;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
  } else if (b.kind === "fire") {
    // a flame with a flickering tail
    ctx.shadowColor = "#FF9F43";
    ctx.shadowBlur = r * 3;
    for (let i = 4; i >= 0; i--) {
      ctx.globalAlpha = i ? 0.35 : 1;
      ctx.fillStyle = i > 2 ? "#FF5A5A" : i ? "#FF9F43" : "#FFD93D";
      ctx.beginPath();
      ctx.arc(x - ux * i * r * 0.9, y - uy * i * r * 0.9 - Math.sin(v.t * 40 + i) * r * 0.15, r * (1 - i * 0.15), 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (b.kind === "homing") {
    // a ring with a core that pulses
    ctx.shadowColor = b.color;
    ctx.shadowBlur = r * 3;
    ctx.strokeStyle = b.color;
    ctx.lineWidth = r * 0.35;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.4, r * 0.6, v.t * 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x, y, r * (0.5 + 0.15 * Math.sin(v.t * 12)), 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.shadowColor = b.color;
    ctx.shadowBlur = r * 3;
    ctx.fillStyle = b.color;
    for (let i = 3; i >= 1; i--) {
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.arc(x - ux * i * v.size * 0.18 * s, y - uy * i * v.size * 0.18 * s, r * (1 - i * 0.2), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(x, y, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Dangerous lines get a row of red spikes (on both sides of walls), gently pulsing. */
function drawHazards(ctx: CanvasRenderingContext2D, v: GameView, s: number) {
  const hz = v.hazards;
  if (!hz.length) return;
  const size = v.size * s * 0.22;
  ctx.save();
  ctx.fillStyle = "#FF5A5A";
  ctx.shadowColor = "#FF5A5A";
  ctx.shadowBlur = size * 0.8;
  ctx.globalAlpha = 0.75 + 0.25 * Math.sin(v.t * 6);
  ctx.beginPath();
  for (let i = 0; i + 3 < hz.length; i += 4) {
    const ax = hz[i] * s;
    const ay = hz[i + 1] * s;
    const bx = hz[i + 2] * s;
    const by = hz[i + 3] * s;
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1) continue;
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    // normal pointing up (or both ways on steep lines)
    let nx = uy;
    let ny = -ux;
    if (ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    const sides = Math.abs(ny) < 0.5 ? [1, -1] : [1];
    const n = Math.max(1, Math.round(len / (size * 1.2)));
    const w = len / n;
    for (const side of sides) {
      for (let k = 0; k < n; k++) {
        const x0 = ax + ux * w * k;
        const y0 = ay + uy * w * k;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0 + ux * w * 0.5 + nx * size * side, y0 + uy * w * 0.5 + ny * size * side);
        ctx.lineTo(x0 + ux * w, y0 + uy * w);
      }
    }
  }
  ctx.fill();
  ctx.restore();
}

/** Breakable lines that took hits: dark gaps (black = no light) that grow, and a white flash on every hit. */
function drawCracks(ctx: CanvasRenderingContext2D, v: GameView, s: number) {
  for (const c of v.cracks) {
    const trace = () => {
      ctx.beginPath();
      for (let i = 0; i + 1 < c.pts.length; i += 2) {
        if (i) ctx.lineTo(c.pts[i] * s, c.pts[i + 1] * s);
        else ctx.moveTo(c.pts[i] * s, c.pts[i + 1] * s);
      }
    };
    ctx.save();
    ctx.lineCap = "butt";
    if (c.flash < 0.15) {
      ctx.strokeStyle = `rgba(255,255,255,${1 - c.flash / 0.15})`;
      ctx.lineWidth = s * 0.012;
      ctx.shadowColor = "#FFFFFF";
      ctx.shadowBlur = s * 0.02;
      trace();
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    const period = s * 0.05;
    const gap = period * (0.15 + c.dmg * 0.45);
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = s * 0.03;
    ctx.setLineDash([gap, period - gap]);
    ctx.lineDashOffset = -period * 0.3;
    trace();
    ctx.stroke();
    ctx.restore();
  }
}

function damageColor(d: number): string {
  if (d < 40) return "#FFFFFF";
  if (d < 80) return "#FFD98A";
  if (d < 120) return "#FF9F43";
  return "#FF5A5A";
}

function drawHud(ctx: CanvasRenderingContext2D, v: GameView, w: number, h: number) {
  const list = v.players;
  if (!list.length) return;
  const cardW = Math.min(w / list.length, h * 0.34);
  const cardH = h * 0.09;
  const y0 = h - cardH - h * 0.015;
  const x0 = (w - cardW * list.length) / 2;
  list.forEach((p, i) => {
    const x = x0 + i * cardW;
    const icon = cardH * 0.8;
    ctx.save();
    ctx.globalAlpha = p.out || p.waiting ? 0.35 : 1;
    const sp = spriteOf(p.pixels);
    if (sp) {
      ctx.shadowColor = p.color;
      ctx.shadowBlur = icon * 0.2;
      ctx.drawImage(sp.normal, x + cardW * 0.06, y0 + (cardH - icon) / 2, icon, icon);
      ctx.shadowBlur = 0;
    }
    const tx = x + cardW * 0.06 + icon * 1.12;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.font = `600 ${cardH * 0.24}px Lexend, system-ui, sans-serif`;
    ctx.fillStyle = p.color;
    ctx.fillText(p.name, tx, y0 + cardH * 0.3, cardW - (tx - x) - 4);
    if (p.out) {
      ctx.font = `600 ${cardH * 0.36}px Lexend, system-ui, sans-serif`;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(t("game.out"), tx, y0 + cardH * 0.72);
    } else if (p.waiting) {
      ctx.font = `500 ${cardH * 0.22}px Lexend, system-ui, sans-serif`;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(t("game.waiting"), tx, y0 + cardH * 0.7);
    } else {
      const shake = p.hitT < 0.2 ? (Math.random() - 0.5) * cardH * 0.08 : 0;
      ctx.font = `600 ${cardH * 0.44}px Lexend, system-ui, sans-serif`;
      ctx.fillStyle = damageColor(p.damage);
      const txt = `${Math.round(p.damage)}%`;
      ctx.fillText(txt, tx + shake, y0 + cardH * 0.76 + shake);
      let after = tx + ctx.measureText(txt).width;
      if (p.item) {
        const isz = cardH * 0.3;
        drawItemIcon(ctx, p.item, after + isz * 1.05, y0 + cardH * 0.6, isz, p.itemLeft);
        after += isz * 1.9;
      }
      if (v.phase !== "lobby") {
        const r = cardH * 0.07;
        for (let k = 0; k < p.stocks; k++) {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(after + r * 2.4 + k * r * 2.8, y0 + cardH * 0.62, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  });
}

let qrCache: { url: string; size: number; dark: boolean[] } | null = null;

function qrMatrix(url: string) {
  if (qrCache?.url === url) return qrCache;
  const q = qrcode(0, "M");
  q.addData(url);
  q.make();
  const size = q.getModuleCount();
  const dark: boolean[] = [];
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark.push(q.isDark(r, c));
  qrCache = { url, size, dark };
  return qrCache;
}

/** Lobby: QR code and room code in the top right corner of the projection. */
function drawJoin(ctx: CanvasRenderingContext2D, join: { url: string; room: string }, w: number, h: number) {
  const m = qrMatrix(join.url);
  const box = h * 0.24;
  const pad = box * 0.08;
  const x = w - box - h * 0.03;
  const y = h * 0.03;
  ctx.save();
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(x, y, box, box);
  const cell = (box - pad * 2) / m.size;
  ctx.fillStyle = "#000000";
  for (let r = 0; r < m.size; r++) {
    for (let c = 0; c < m.size; c++) {
      if (m.dark[r * m.size + c]) ctx.fillRect(x + pad + c * cell, y + pad + r * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }
  ctx.fillStyle = "#FFFFFF";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.font = `600 ${h * 0.03}px Lexend, system-ui, sans-serif`;
  ctx.fillText(t("game.joinWall", { room: join.room }), x + box / 2, y + box + h * 0.012);
  ctx.restore();
}

function bigText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color: string) {
  ctx.save();
  ctx.font = `600 ${size}px Lexend, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.3;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}
