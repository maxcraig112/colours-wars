import { cellKey, scaleAt } from "./animation.js";
import { drawPowerup } from "./powerups.js";
import {
  centredRect,
  contains,
  drawText,
  fillBackground,
  fillCircle,
  fillRoundRect,
  strokeRoundRect,
  textWidth,
} from "./screen.js";
import * as theme from "./theme.js";

/** text, cut short with an ellipsis if it is wider than maxWidth. */
function fitText(ctx, text, f, maxWidth) {
  if (textWidth(ctx, text, f) <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1 && textWidth(ctx, `${chars.join("").trimEnd()}...`, f) > maxWidth) chars.pop();
  return `${chars.join("").trimEnd()}...`;
}

const DOT_LAYOUTS = {
  1: [[0, 0]],
  2: [
    [-1, 0],
    [1, 0],
  ],
  3: [
    [0, -0.85],
    [-1, 0.65],
    [1, 0.65],
  ],
  4: [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ],
  5: [
    [-1, -1],
    [1, -1],
    [0, 0],
    [-1, 1],
    [1, 1],
  ],
  6: [
    [-1, -1.1],
    [1, -1.1],
    [-1, 0],
    [1, 0],
    [-1, 1.1],
    [1, 1.1],
  ],
};

/** The id of Testing's Obstacle entry in the row under the board (player ids are 1 and up). */
export const OBSTACLE_ID = "obstacle";

/**
 * Fits a rows x cols board into the fixed window: tiles shrink as the board grows (4x4 up to 10x10 in games, any
 * shape in Testing). size is the number of rows.
 */
export class Layout {
  constructor(size, cols = size) {
    this.size = size;
    this.cols = cols;
    const unit = theme.BOARD_AREA / (Math.max(size, cols) + (Math.max(size, cols) - 1) * theme.TILE_GAP_RATIO);
    this.tile = Math.min(theme.MAX_TILE_SIZE, Math.floor(unit));
    this.gap = Math.max(gapFloor(this.tile), Math.round(this.tile * theme.TILE_GAP_RATIO));
    this.radius = Math.max(Math.min(4, this.tile / 4), Math.round(this.tile * theme.TILE_RADIUS_RATIO));
    this.boardW = cols * this.tile + (cols - 1) * this.gap;
    this.boardH = size * this.tile + (size - 1) * this.gap;
    this.boardPx = this.boardH;
    this.width = theme.WIDTH;
    this.height = theme.HEIGHT;
    this.left = Math.floor((this.width - this.boardW) / 2);
    this.top = Math.floor((this.height - this.boardH) / 2);
    this.pitch = this.tile + this.gap;
  }

  cellRect(row, col) {
    return { x: this.left + col * this.pitch, y: this.top + row * this.pitch, w: this.tile, h: this.tile };
  }

  cellCentre(row, col) {
    const half = this.tile / 2;
    return [this.left + col * this.pitch + half, this.top + row * this.pitch + half];
  }

  /** [row, col] under the point, or null when it is between tiles or off the board. */
  cellAt(x, y) {
    const col = Math.floor((x - this.left) / this.pitch);
    const row = Math.floor((y - this.top) / this.pitch);
    const remX = x - this.left - col * this.pitch;
    const remY = y - this.top - row * this.pitch;
    if (row >= 0 && row < this.size && col >= 0 && col < this.cols && remX < this.tile && remY < this.tile) {
      return [row, col];
    }
    return null;
  }

  exitRect() {
    return { x: 14, y: 10, w: 64, h: 28 };
  }

  overExit(x, y) {
    return contains(this.exitRect(), x, y);
  }

  /** The Stats button, right of Exit. */
  statsRect() {
    return { x: 86, y: 10, w: 64, h: 28 };
  }

  overStats(x, y) {
    return contains(this.statsRect(), x, y);
  }

  soundRect() {
    return { x: theme.WIDTH - 14 - 76, y: 10, w: 76, h: 28 };
  }

  overSound(x, y) {
    return contains(this.soundRect(), x, y);
  }
}

/** The smallest gap between tiles: 3px, less on very dense Testing boards. */
function gapFloor(tile) {
  return Math.min(3, Math.max(1, Math.floor(tile / 6)));
}

export class Renderer {
  constructor(layout) {
    this.layout = layout;
    this.scoreFont = theme.font(17, true);
    this.scoreNameFont = theme.font(15);
    this.exitFont = theme.font(14, true);
    this.bannerFont = theme.font(34, true);
    this.hintFont = theme.font(15);
    this.pieceSize = Math.max(10, Math.floor(layout.tile / 3));
    this.statusFont = theme.font(18);
  }

  /**
   * owners / dots: flat row-major arrays. highlightId: whose tiles get tinted. hover: [row, col] or null.
   * scores: [[playerId, orbs, name]]. winner: [playerId, name] or null.
   */
  draw(ctx, owners, dots, phase, t, highlightId, hover, scores, winner, status = null, hint = "click to play again",
    muted = false) {
    const { size: rows, cols } = this.layout;
    fillBackground(ctx, theme.BACKGROUND);
    const scales = phase ? phase.scales(t) : new Map();
    const flashOn = phase ? phase.flashOn(t) : null;
    const fading = phase ? phase.fadingKeys() : null;

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) this.drawTile(ctx, row, col, owners[row * cols + col], highlightId, hover);
    }
    if (this.items) {
      // powerups on empty tiles (this.items: the view's copy, set each frame)
      const pulse = (performance.now() / 1400) % 1;
      for (let i = 0; i < this.items.length; i++) {
        if (!this.items[i] || owners[i]) continue;
        const [x, y] = this.layout.cellCentre(Math.floor(i / cols), i % cols);
        drawPowerup(ctx, this.items[i], x, y, this.layout.tile, pulse);
      }
    }
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const owner = owners[row * cols + col];
        if (owner) {
          const [x, y] = this.layout.cellCentre(row, col);
          const look = flashOn?.has(cellKey(row, col)) ? "flash" : fading?.has(cellKey(row, col)) ? "decay" : null;
          this.drawPiece(ctx, x, y, owner, dots[row * cols + col], scaleAt(scales, row, col), look);
        }
      }
    }
    if (phase) {
      for (const [rowF, colF, owner, count] of phase.flying(t)) {
        const [x, y] = this.layout.cellCentre(rowF, colF);
        this.drawPiece(ctx, x, y, owner, count, count === 1 ? 0.55 : 0.75);
      }
      for (const [row, col, owner, progress] of phase.rings(t)) this.drawBlast(ctx, row, col, owner, progress);
    }

    this.drawScores(ctx, scores);
    this.drawExitButton(ctx);
    if (this.statsButton) this.drawStatsButton(ctx);
    this.drawSoundButton(ctx, muted);
    if (status && !winner) drawText(ctx, status, this.statusFont, theme.TEXT, theme.WIDTH / 2, this.layout.top / 2);
    if (winner) this.drawWinner(ctx, winner[0], winner[1], hint);
  }

  drawTile(ctx, row, col, owner, highlightId, hover) {
    const rect = this.layout.cellRect(row, col);
    if (this.blocked?.[row * this.layout.cols + col]) {
      // a blocked tile: a darker, sunken stone
      fillRoundRect(ctx, rect, this.layout.radius, theme.BLOCKED);
      const inset = rect.w * 0.18;
      const inner = { x: rect.x + inset, y: rect.y + inset, w: rect.w - 2 * inset, h: rect.h - 2 * inset };
      fillRoundRect(ctx, inner, this.layout.radius * 0.6, theme.BLOCKED_INNER);
      return;
    }
    let colour = theme.TILE;
    if (owner && owner === highlightId && !this.away?.has(owner)) colour = theme.PLAYER_TINTS[owner];
    else if (hover && hover[0] === row && hover[1] === col) colour = theme.TILE_HOVER;
    fillRoundRect(ctx, this.layout.cellRect(row, col), this.layout.radius, colour);
  }

  /** A player's colour, or grey while they are away (this.away: Set of player ids, set by the view). */
  colourOf(id) {
    return this.away?.has(id) ? theme.AWAY_COLOUR : theme.PLAYER_COLOURS[id];
  }

  /**
   * look: null, "flash" (a lit fuse's white blink: a white piece with dots in the player's colour) or "decay"
   * (a fading 1, drawn grey).
   */
  drawPiece(ctx, x, y, owner, dots, scale, look = null) {
    if (scale <= 0.01) return;
    const tile = this.layout.tile;
    const flashing = look === "flash";
    const body = flashing ? theme.FLASH : look === "decay" ? theme.AWAY_COLOUR : this.colourOf(owner);
    const dotColour = flashing ? this.colourOf(owner) : theme.DOT;
    if (flashing) fillCircle(ctx, x, y, tile * (theme.PIECE_RADIUS + 0.06) * scale, this.colourOf(owner));
    fillCircle(ctx, x, y, tile * theme.PIECE_RADIUS * scale, body);
    const layout = DOT_LAYOUTS[dots];
    if (!layout) {
      drawText(ctx, String(dots), theme.font(Math.max(1, this.pieceSize * scale), true), dotColour, x, y);
      return;
    }
    const spread = tile * theme.DOT_SPREAD * scale;
    const dotRadius = tile * theme.DOT_RADIUS * scale;
    for (const [dx, dy] of layout) fillCircle(ctx, x + dx * spread, y + dy * spread, dotRadius, dotColour);
  }

  /** A fuse's blast: a white flash that fades and a ring in the player's colour spreading over the neighbours. */
  drawBlast(ctx, row, col, owner, progress) {
    const [x, y] = this.layout.cellCentre(row, col);
    const tile = this.layout.tile;
    const fade = 1 - progress;
    ctx.save();
    ctx.globalAlpha = fade * fade * 0.9;
    fillCircle(ctx, x, y, tile * (0.35 + 0.45 * progress), theme.FLASH);
    ctx.globalAlpha = fade;
    ctx.beginPath();
    ctx.arc(x, y, tile * (0.4 + 1.3 * Math.sqrt(progress)), 0, Math.PI * 2);
    ctx.strokeStyle = this.colourOf(owner);
    ctx.lineWidth = Math.max(2, tile * 0.12 * fade);
    ctx.stroke();
    ctx.restore();
  }

  /** One row under the board: per player a coloured dot, their name and tile count, centred. */
  drawScores(ctx, scores) {
    const dot = 8;
    const gap = 8;
    const nameGap = 6;
    const spacing = 28;
    // names are shortened (with an ellipsis) when they would not all fit across the window
    const measure = (nameRoom) =>
      scores.map(([id, count, name = ""]) => {
        const short = fitText(ctx, name, this.scoreNameFont, nameRoom);
        const nameW = short ? textWidth(ctx, short, this.scoreNameFont) + nameGap : 0;
        const countW = textWidth(ctx, String(count), this.scoreFont);
        return { id, short, nameW, count: String(count), countW };
      });
    const width = (ls) => ls.reduce((sum, l) => sum + 2 * dot + gap + l.nameW + l.countW, 0) + spacing * (ls.length - 1);
    let labels = measure(Infinity);
    if (width(labels) > theme.WIDTH - 40) {
      labels = measure((theme.WIDTH - 40) / scores.length - (2 * dot + gap + nameGap + spacing + 30));
    }
    const total = width(labels);
    let x = (theme.WIDTH - total) / 2;
    const { top, boardH, height } = this.layout;
    const y = top + boardH + (height - top - boardH) / 2;
    this.scoreRects = []; // [{ id, rect }]: where each player's entry was drawn, for Testing's colour picker
    for (const l of labels) {
      const rect = { x: x - 8, y: y - 16, w: 2 * dot + gap + l.nameW + l.countW + 16, h: 32 };
      this.scoreRects.push({ id: l.id, rect });
      const obstacle = l.id === OBSTACLE_ID;
      if (l.id === this.selectedId) {
        strokeRoundRect(ctx, rect, theme.BUTTON_RADIUS, obstacle ? theme.BLOCKED_INNER : this.colourOf(l.id), 3);
      }
      if (obstacle) fillRoundRect(ctx, { x, y: y - dot, w: 2 * dot, h: 2 * dot }, 4, theme.BLOCKED);
      else fillCircle(ctx, x + dot, y, dot, this.colourOf(l.id));
      x += 2 * dot + gap;
      if (l.short) {
        const colour = this.away?.has(l.id) ? theme.MUTED_TEXT : theme.TEXT;
        drawText(ctx, l.short, this.scoreNameFont, colour, x + (l.nameW - nameGap) / 2, y);
        x += l.nameW;
      }
      drawText(ctx, l.count, this.scoreFont, theme.TEXT, x + l.countW / 2, y);
      x += l.countW + spacing;
    }
  }

  drawExitButton(ctx) {
    const rect = this.layout.exitRect();
    strokeRoundRect(ctx, rect, theme.BUTTON_RADIUS, theme.TEXT, 2);
    drawText(ctx, "Exit", this.exitFont, theme.TEXT, rect.x + rect.w / 2, rect.y + rect.h / 2);
  }

  /** Filled while the Stats panel is open, outlined when it is closed. */
  drawStatsButton(ctx) {
    const rect = this.layout.statsRect();
    if (this.statsOn) fillRoundRect(ctx, rect, theme.BUTTON_RADIUS, theme.TEXT);
    else strokeRoundRect(ctx, rect, theme.BUTTON_RADIUS, theme.TEXT, 2);
    drawText(ctx, "Stats", this.exitFont, this.statsOn ? theme.BACKGROUND : theme.TEXT, rect.x + rect.w / 2,
      rect.y + rect.h / 2);
  }

  drawSoundButton(ctx, muted) {
    const rect = this.layout.soundRect();
    const colour = muted ? theme.MUTED_TEXT : theme.TEXT;
    strokeRoundRect(ctx, rect, theme.BUTTON_RADIUS, colour, 2);
    drawText(ctx, muted ? "Muted" : "Sound", this.exitFont, colour, rect.x + rect.w / 2, rect.y + rect.h / 2);
  }

  drawWinner(ctx, playerId, name, hintText) {
    fillBackground(ctx, theme.OVERLAY);
    const title = `${name.toUpperCase()} WINS`;
    const titleW = textWidth(ctx, title, this.bannerFont);
    const titleH = theme.lineSize(this.bannerFont);
    const hintH = theme.lineSize(this.hintFont);
    const cx = theme.WIDTH / 2;
    const cy = theme.HEIGHT / 2;
    const pill = centredRect(cx, cy, titleW + 60, titleH + hintH + 40);
    fillRoundRect(ctx, pill, theme.BUTTON_RADIUS, theme.BACKGROUND);
    strokeRoundRect(ctx, pill, theme.BUTTON_RADIUS, theme.TEXT, 2);
    drawText(ctx, title, this.bannerFont, theme.PLAYER_COLOURS[playerId], cx, pill.y + 16 + titleH / 2);
    drawText(ctx, hintText, this.hintFont, theme.MUTED_TEXT, cx, pill.y + pill.h - 16 - hintH / 2);
  }
}
