/**
 * The powerups panel, right of the board in games with the Powerups setting (the screen makes room for it, see
 * Screen.setRightPanel): each player's powerups, with how many they hold. On your turn you click one of yours to use
 * it (Free 1 and Vanish then want a tile). Hovering a slot, or a powerup lying on the board, shows its description.
 */
import { POWERUPS, drawPowerup } from "./powerups.js";
import { contains, drawText, fillCircle, fillRoundRect, strokeRoundRect, textWidth } from "./screen.js";
import * as theme from "./theme.js";

export const INVENTORY_WIDTH = 184;

const PANEL = { x: theme.WIDTH + 8, y: 12, w: INVENTORY_WIDTH - 20, h: theme.HEIGHT - 24 };
const SLOT = 34;
const SLOT_GAP = 5;
const BLOCK = 74; // height of one player's block

const fonts = {
  title: theme.font(18, true),
  name: theme.font(14, true),
  count: theme.font(11, true),
  hint: theme.font(12),
  tipTitle: theme.font(14, true),
  tip: theme.font(13),
};

/**
 * Draws the panel. state: { activeId (the player who may use one now, or null), armed (powerup id waiting for its
 * tile, or null), mouse }. Returns the slots: [{ playerId, id, rect }] (for clicks and hover).
 */
export function drawInventory(ctx, game, { activeId = null, armed = null, mouse = { x: -1, y: -1 } } = {}) {
  fillRoundRect(ctx, PANEL, theme.BUTTON_RADIUS, theme.BACKGROUND);
  strokeRoundRect(ctx, PANEL, theme.BUTTON_RADIUS, theme.TILE, 2);
  drawText(ctx, "Powerups", fonts.title, theme.TEXT, PANEL.x + PANEL.w / 2, PANEL.y + 24);
  const slots = [];
  const left = PANEL.x + (PANEL.w - (POWERUPS.length * SLOT + (POWERUPS.length - 1) * SLOT_GAP)) / 2;
  game.players.forEach((player, n) => {
    const top = PANEL.y + 50 + n * BLOCK;
    const out = !game.isAlive(player.id);
    fillCircle(ctx, left + 6, top + 10, 6, theme.PLAYER_COLOURS[player.id]);
    ctx.font = fonts.name.css;
    ctx.fillStyle = out ? theme.MUTED_TEXT : theme.TEXT;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(player.name, left + 18, top + 10);
    POWERUPS.forEach((powerup, k) => {
      const rect = { x: left + k * (SLOT + SLOT_GAP), y: top + 24, w: SLOT, h: SLOT };
      const count = game.held(player.id, powerup.id);
      const mine = player.id === activeId;
      const hovered = contains(rect, mouse.x, mouse.y);
      if (mine && count && (hovered || armed === powerup.id)) {
        const ring = { x: rect.x - 3, y: rect.y - 3, w: rect.w + 6, h: rect.h + 6 };
        if (armed === powerup.id) fillRoundRect(ctx, ring, 11, theme.PLAYER_COLOURS[player.id]);
        else strokeRoundRect(ctx, ring, 11, theme.PLAYER_COLOURS[player.id], 2);
      }
      ctx.save();
      if (!count) ctx.globalAlpha = 0.16;
      drawPowerup(ctx, powerup.id, rect.x + SLOT / 2, rect.y + SLOT / 2, SLOT / 0.62);
      ctx.restore();
      if (count > 1) {
        fillCircle(ctx, rect.x + rect.w - 2, rect.y + rect.h - 2, 8, theme.BACKGROUND);
        drawText(ctx, String(count), fonts.count, theme.TEXT, rect.x + rect.w - 2, rect.y + rect.h - 2);
      }
      slots.push({ playerId: player.id, id: powerup.id, rect });
    });
  });
  if (activeId !== null) {
    const holdsAny = POWERUPS.some((p) => game.held(activeId, p.id));
    if (holdsAny) {
      const y = PANEL.y + 50 + game.players.length * BLOCK + 4;
      drawText(ctx, armed ? "Click it again to cancel" : "Click one of yours to use it", fonts.hint, theme.MUTED_TEXT,
        PANEL.x + PANEL.w / 2, y);
    }
  }
  return slots;
}

function wrap(ctx, text, f, width) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const trial = line ? `${line} ${word}` : word;
    if (textWidth(ctx, trial, f) > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = trial;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * A description box for a powerup near (x, y), kept inside the visible area `view` ({ x, y, w, h }, logical
 * pixels). Placed above the point, or below when there is no room.
 */
export function drawPowerupTip(ctx, powerup, x, y, view) {
  const pad = 10;
  const lines = wrap(ctx, powerup.description, fonts.tip, 200);
  const lineH = theme.lineSize(fonts.tip);
  const w = Math.max(textWidth(ctx, powerup.name, fonts.tipTitle), ...lines.map((l) => textWidth(ctx, l, fonts.tip))) +
    2 * pad;
  const h = theme.lineSize(fonts.tipTitle) + lines.length * lineH + 2 * pad;
  let bx = Math.min(Math.max(view.x + 6, x - w / 2), view.x + view.w - 6 - w);
  let by = y - h - 18;
  if (by < view.y + 6) by = y + 22;
  const box = { x: bx, y: by, w, h };
  fillRoundRect(ctx, box, theme.BUTTON_RADIUS, theme.BACKGROUND);
  strokeRoundRect(ctx, box, theme.BUTTON_RADIUS, theme.TEXT, 1.5);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = fonts.tipTitle.css;
  ctx.fillStyle = theme.TEXT;
  ctx.fillText(powerup.name, bx + pad, by + pad + theme.lineSize(fonts.tipTitle) / 2);
  ctx.font = fonts.tip.css;
  ctx.fillStyle = theme.MUTED_TEXT;
  lines.forEach((line, i) =>
    ctx.fillText(line, bx + pad, by + pad + theme.lineSize(fonts.tipTitle) + lineH * (i + 0.5)));
}
