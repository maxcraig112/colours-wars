/** Turns a move's recorded frames into timed animation phases: pop / grow, then swell, fly and land per wave. */
import { CRITICAL_MASS } from "./constants.js";
import * as theme from "./theme.js";

export const easeOutCubic = (t) => 1 - (1 - t) ** 3;

export function easeOutBack(t, overshoot = 1.7) {
  const u = t - 1;
  return 1 + (overshoot + 1) * u ** 3 + overshoot * u ** 2;
}

export const bump = (t, height) => 1 + height * Math.sin(Math.PI * t);

const key = (row, col) => row * 100 + col;

/** One timed step: the board to draw plus per-cell scale overrides (keyed row * 100 + col) and flying pieces. */
export class Phase {
  constructor(duration, owners, dots,
    { popping = [], growing = [], swelling = [], projectiles = [], flashing = [], shockwaves = [], fading = [] } = {}) {
    this.duration = duration;
    this.owners = owners;
    this.dots = dots;
    this.popping = popping;
    this.growing = growing;
    this.swelling = swelling;
    this.projectiles = projectiles;
    this.flashing = flashing; // [[row, col]]: lit fuses, blinking white faster and faster
    this.shockwaves = shockwaves; // [[row, col, owner]]: a fuse's blast ring
    this.fading = fading; // [[row, col]]: decaying 1s, grey and shrinking away
    this.sound = null; // played when the phase starts: { kind: "place" } | { kind: "level", dots } | { kind: "pop", combo, count }
  }

  scales(t) {
    const scales = new Map();
    for (const [r, c] of this.popping) scales.set(key(r, c), bump(t, 0.22));
    for (const [r, c] of this.growing) scales.set(key(r, c), Math.max(0, easeOutBack(t)));
    for (const [r, c] of this.swelling) scales.set(key(r, c), 1 + 0.25 * easeOutCubic(t));
    for (const [r, c] of this.flashing) scales.set(key(r, c), 1 + 0.14 * t + 0.04 * Math.sin(t * 60));
    for (const [r, c] of this.fading) scales.set(key(r, c), t < 0.3 ? 1 : 1 - easeOutCubic((t - 0.3) / 0.7));
    return scales;
  }

  /** Keys of the decaying cells, drawn grey. */
  fadingKeys() {
    return this.fading.length ? new Set(this.fading.map(([r, c]) => key(r, c))) : null;
  }

  /** Keys (row * 100 + col) of the lit fuses showing white at t: the blinks come faster as t nears 1. */
  flashOn(t) {
    if (!this.flashing.length || !fuseFlashOn(t)) return null;
    return new Set(this.flashing.map(([r, c]) => key(r, c)));
  }

  /** [row, col, owner, progress 0..1] for each blast ring at t (they only last the first part of the phase). */
  rings(t) {
    const progress = Math.min(1, (t * this.duration) / theme.SHOCKWAVE_DURATION);
    if (!this.shockwaves.length || progress >= 1) return [];
    return this.shockwaves.map(([r, c, owner]) => [r, c, owner, progress]);
  }

  /** [row, col, owner, dots] for each flying piece, with fractional row / col. */
  flying(t) {
    const e = easeOutCubic(t);
    return this.projectiles.map((p) => [
      p.start[0] + (p.end[0] - p.start[0]) * e,
      p.start[1] + (p.end[1] - p.start[1]) * e,
      p.owner,
      p.dots,
    ]);
  }
}

/** Whether a fuse shows white at t (0..1 through the flash): ten blinks that speed up, ending on white. */
export function fuseFlashOn(t) {
  return Math.floor(10 * t * t) % 2 === 1 || t > 0.97;
}

/** The times (0..1 through the flash) each white blink starts, for the beeps. */
export function fuseFlashTimes() {
  return [1, 3, 5, 7, 9].map((n) => Math.sqrt(n / 10));
}

export const cellKey = key;

export function scaleAt(scales, row, col) {
  return scales.get(key(row, col)) ?? 1;
}

function neighbours([r, c], rows, cols) {
  return [
    [r - 1, c],
    [r + 1, c],
    [r, c - 1],
    [r, c + 1],
  ].filter(([nr, nc]) => nr >= 0 && nr < rows && nc >= 0 && nc < cols);
}

/**
 * Animation phases for one move. cols: the board's width, only needed for a non-square board. blocked: the board's
 * blocked cells (Obstacles mode), which bursts don't send pieces to. move / playerId null: bursts only, each piece
 * flying in the colour of the cell it burst from (a Testing board starting up).
 */
export function buildMovePhases(frames, move, playerId, placed, cols = null, blocked = null) {
  const first = frames[0];
  const size = cols ?? Math.round(Math.sqrt(first.owners.length));
  const rows = first.owners.length / size;
  const phases = [];
  if (move) {
    const tapped = [move];
    phases.push(
      new Phase(theme.POP_DURATION, first.owners, first.dots, placed ? { growing: tapped } : { popping: tapped }),
    );
    const tappedDots = first.dots[move[0] * size + move[1]];
    if (placed) phases[0].sound = { kind: "place" };
    else if (tappedDots < CRITICAL_MASS) phases[0].sound = { kind: "level", dots: tappedDots };
  }
  let wave = 0;

  let previous = first;
  for (const frame of frames.slice(1)) {
    const bursts = frame.bursts;
    phases.push(new Phase(theme.SWELL_DURATION, previous.owners, previous.dots, { swelling: bursts }));

    const midOwners = previous.owners.slice();
    const midDots = previous.dots.slice();
    for (const [r, c] of bursts) {
      midOwners[r * size + c] = 0;
      midDots[r * size + c] = 0;
    }
    const projectiles = [];
    for (const b of bursts) {
      const spread = previous.dots[b[0] * size + b[1]] - (CRITICAL_MASS - 1);
      for (const n of neighbours(b, rows, size)) {
        if (blocked && blocked[n[0] * size + n[1]]) continue;
        projectiles.push({ start: b, end: n, owner: playerId ?? previous.owners[b[0] * size + b[1]], dots: spread });
      }
    }
    const fly = new Phase(theme.FLY_DURATION, midOwners, midDots, { projectiles });
    fly.sound = { kind: "pop", combo: wave++, count: bursts.length };
    phases.push(fly);

    const receivers = new Map();
    for (const p of projectiles) receivers.set(key(...p.end), p.end);
    const appearing = [];
    const popping = [];
    for (const pos of receivers.values()) {
      (midOwners[pos[0] * size + pos[1]] === 0 ? appearing : popping).push(pos);
    }
    phases.push(new Phase(theme.LAND_DURATION, frame.owners, frame.dots, { popping, growing: appearing }));
    previous = frame;
  }
  return phases;
}

/**
 * Animation phases for a Fuse burst: the lit 3s flash, then burst with a blast ring and a boom in place of the first
 * pop. cells: the lit cells. The rest is buildMovePhases' chain.
 */
export function buildFusePhases(frames, cells, playerId, cols = null, blocked = null) {
  const first = frames[0];
  const size = cols ?? Math.round(Math.sqrt(first.owners.length));
  const dots = first.dots.slice();
  for (const [r, c] of cells) dots[r * size + c] = CRITICAL_MASS - 1; // still 3 while it flashes
  const flash = new Phase(theme.FUSE_FLASH_DURATION, first.owners, dots, { flashing: cells });
  flash.sound = { kind: "fuse", duration: theme.FUSE_FLASH_DURATION };
  const rest = buildMovePhases(frames, null, playerId, false, cols, blocked);
  const blast = rest.find((p) => p.sound?.kind === "pop");
  if (blast) {
    blast.sound = { kind: "boom", count: cells.length };
    blast.shockwaves = cells.map(([r, c]) => [r, c, playerId]);
  }
  return [flash, ...rest];
}

/** Animation phases for Decay: the faded 1s turn grey and shrink away. event: from Game.decayTiles. */
export function buildDecayPhases(event) {
  const fade = new Phase(theme.DECAY_DURATION, event.before.owners, event.before.dots, { fading: event.cells });
  fade.sound = { kind: "decay" };
  return [fade, new Phase(0.08, event.after.owners, event.after.dots)];
}

/**
 * Shortens the phases of a long chain so it can be watched to the end: the first few waves play at normal speed,
 * then each wave plays faster, down to a twelfth of the time. Changes the phases in place and returns them.
 */
export function speedUpLongChains(phases, fullSpeedWaves = 5) {
  let wave = 0;
  let factor = 1;
  for (const phase of phases) {
    if (phase.swelling.length) {
      factor = Math.max(1 / 12, 1 / (1 + Math.max(0, wave - fullSpeedWaves) / fullSpeedWaves));
      wave += 1;
    }
    phase.duration *= factor;
  }
  return phases;
}

export class Animator {
  constructor(owners, dots) {
    this.owners = owners.slice();
    this.dots = dots.slice();
    this.queue = [];
    this.elapsed = 0;
  }

  play(phases) {
    this.queue.push(...phases);
  }

  busy() {
    return this.queue.length > 0;
  }

  update(dt) {
    this.elapsed += dt;
    while (this.queue.length && this.elapsed >= this.queue[0].duration) {
      this.elapsed -= this.queue[0].duration;
      const finished = this.queue.shift();
      this.owners = finished.owners;
      this.dots = finished.dots;
    }
    if (!this.queue.length) this.elapsed = 0;
  }

  /** [phase or null, t in 0..1] */
  current() {
    if (!this.queue.length) return [null, 0];
    const phase = this.queue[0];
    return [phase, Math.min(1, this.elapsed / phase.duration)];
  }

  displayState() {
    const [phase] = this.current();
    return phase ? [phase.owners, phase.dots] : [this.owners, this.dots];
  }
}
