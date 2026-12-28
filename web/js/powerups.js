/**
 * Powerups (the Powerups setting): they appear on empty tiles, and whoever comes to own the tile (placing on it, or
 * a burst capturing it) keeps the powerup. They use it on any of their turns, and still make their move. The rules
 * live in Game (collectItems, usePowerup, spawnItem); this module has the list and draws each one's icon.
 *   target: whether using it asks for a tile.
 *   id: stored per cell in game.items (0 = none). weight: how often it appears relative to the others.
 */
import { fillCircle, fillRoundRect } from "./screen.js";

export const POWERUPS = [
  { id: 1, key: "place", name: "Free 1", weight: 35, target: "an empty tile",
    description: "Place a 1 on any empty tile you choose. You still get your move." },
  { id: 2, key: "skip", name: "Skip", weight: 30, target: null,
    description: "The next player misses their turn. You still get your move." },
  { id: 3, key: "vanish", name: "Vanish", weight: 25, target: "another player's tile",
    description: "Remove one of another player's tiles, your choice. You still get your move." },
  { id: 4, key: "pop", name: "Detonate", weight: 10, target: null,
    description: "Rare. A random 3 of another player's bursts in your colour. You still get your move." },
];

export const POWERUP_CHANCE = 0.05; // per turn, that one appears

export function powerupById(id) {
  return POWERUPS.find((p) => p.id === id) ?? null;
}

/** The powerup for a roll in [0, 1), by weight. */
export function pickPowerup(r) {
  const total = POWERUPS.reduce((sum, p) => sum + p.weight, 0);
  let at = r * total;
  for (const p of POWERUPS) {
    if (at < p.weight) return p;
    at -= p.weight;
  }
  return POWERUPS[POWERUPS.length - 1];
}

const BADGE = "rgb(52, 56, 68)";
const INK = "rgb(255, 255, 255)";
const SPARK = "rgb(255, 170, 60)";

/** A powerup on a tile: a dark badge with its icon. size: the tile's width. pulse: 0..1, for a gentle throb. */
export function drawPowerup(ctx, id, cx, cy, size, pulse = 0) {
  const s = size * (0.62 + 0.04 * Math.sin(pulse * Math.PI * 2));
  fillRoundRect(ctx, { x: cx - s / 2, y: cy - s / 2, w: s, h: s }, s * 0.26, BADGE);
  const u = s / 2; // icon units: half the badge
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const icon = { place: drawPlace, skip: drawSkip, vanish: drawVanish, pop: drawBomb }[powerupById(id)?.key];
  icon?.(ctx, cx, cy, u);
  ctx.restore();
}

/** Free 1: a piece with one orb, and a plus beside it. */
function drawPlace(ctx, cx, cy, u) {
  const px = cx - u * 0.12;
  const py = cy + u * 0.08;
  fillCircle(ctx, px, py, u * 0.5, INK);
  fillCircle(ctx, px, py, u * 0.12, BADGE);
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.5, u * 0.14);
  const [x, y, r] = [cx + u * 0.5, cy - u * 0.48, u * 0.2];
  ctx.beginPath();
  ctx.moveTo(x - r, y);
  ctx.lineTo(x + r, y);
  ctx.moveTo(x, y - r);
  ctx.lineTo(x, y + r);
  ctx.stroke();
}

/** Skip: two forward triangles and a bar. */
function drawSkip(ctx, cx, cy, u) {
  ctx.fillStyle = INK;
  const h = u * 0.46;
  for (const x0 of [cx - u * 0.62, cx - u * 0.14]) {
    ctx.beginPath();
    ctx.moveTo(x0, cy - h);
    ctx.lineTo(x0 + u * 0.48, cy);
    ctx.lineTo(x0, cy + h);
    ctx.closePath();
    ctx.fill();
  }
  fillRoundRect(ctx, { x: cx + u * 0.4, y: cy - h, w: u * 0.16, h: 2 * h }, u * 0.05, INK);
}

/** Vanish: a dashed ghost of a piece, with a sparkle where it went. */
function drawVanish(ctx, cx, cy, u) {
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.5, u * 0.12);
  ctx.setLineDash([u * 0.2, u * 0.16]);
  ctx.beginPath();
  ctx.arc(cx - u * 0.1, cy + u * 0.1, u * 0.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  sparkle(ctx, cx + u * 0.5, cy - u * 0.48, u * 0.26, INK);
}

/** Detonate: a round bomb with a lit fuse. */
function drawBomb(ctx, cx, cy, u) {
  const bx = cx - u * 0.12;
  const by = cy + u * 0.14;
  fillCircle(ctx, bx, by, u * 0.5, INK);
  fillCircle(ctx, bx - u * 0.18, by - u * 0.18, u * 0.1, BADGE); // shine
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.5, u * 0.12);
  ctx.beginPath();
  ctx.moveTo(bx + u * 0.3, by - u * 0.38);
  ctx.quadraticCurveTo(bx + u * 0.45, by - u * 0.72, bx + u * 0.66, by - u * 0.66);
  ctx.stroke();
  sparkle(ctx, bx + u * 0.72, by - u * 0.72, u * 0.24, SPARK);
}

/** A four-pointed star. */
function sparkle(ctx, x, y, r, colour) {
  ctx.fillStyle = colour;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const d = i % 2 === 0 ? r : r * 0.32;
    ctx.lineTo(x + Math.cos(angle) * d, y + Math.sin(angle) * d);
  }
  ctx.closePath();
  ctx.fill();
}

/** The icon on its own (no tile under it), for messages: same as on the board. */
export function drawPowerupBadge(ctx, id, cx, cy, size) {
  drawPowerup(ctx, id, cx, cy, size / 0.62);
}

