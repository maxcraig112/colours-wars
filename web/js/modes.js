/**
 * Game settings: optional rules that can be switched on in any combination. Every client builds the same game from
 * (mode, seed), so online games only send those two values. The mode is a string of the settings that are on, in
 * the order below, joined by commas ("obstacles,decay"), or "classic" when none are.
 *   obstacles:  random blocked tiles (laid out symmetrically, so no seat is luckier): nothing can be placed on them
 *               and bursts don't reach them, so cells next to one lose that dot like cells at the edge do
 *   fuse:       at the start of each player's turn, each of their cells on 3 dots has a 5% chance to burst by itself
 *   decay:      at the start of each player's turn, each of their cells on 1 dot has a 5% chance to fade away
 *   powerups:   each turn a powerup has a 5% chance to appear on an empty tile; owning its tile takes it
 *               (see powerups.js)
 * Fuse, decay and powerups are rolled from the seed (see Game.startTurn), so every client of an online game sees the same.
 */
import { makeRng } from "./agents.js";
import { POWERUP_CHANCE } from "./powerups.js";

export const SETTINGS = [
  {
    key: "obstacles",
    name: "Obstacles",
    description: "Random blocked tiles: nothing can go on them and bursts can't reach them.",
  },
  {
    key: "fuse",
    name: "Fuse",
    description: "At the start of your turn, each of your 3s has a 5% chance to burst by itself.",
  },
  {
    key: "decay",
    name: "Decay",
    description: "At the start of your turn, each of your 1s has a 5% chance to fade away.",
  },
  {
    key: "powerups",
    name: "Powerups",
    description:
      "Each turn a powerup may appear on an empty tile; own its tile to keep it, and use it on any of your " +
      "turns (you still move). Free 1, Skip, Vanish, and the rare Detonate.",
  },
];

export const CLASSIC = "classic";
const OBSTACLE_SHARE = 0.12; // of the cells
export const FUSE_CHANCE = 0.05;
export const DECAY_CHANCE = 0.05;

/** The keys of the settings that are on in a mode string (unknown names are ignored). */
export function modeSettings(mode) {
  const on = new Set(typeof mode === "string" ? mode.split(",") : []);
  return SETTINGS.filter((s) => on.has(s.key)).map((s) => s.key);
}

/** The mode string for a list of setting keys. */
export function modeKey(keys) {
  const on = new Set(keys);
  const picked = SETTINGS.filter((s) => on.has(s.key)).map((s) => s.key);
  return picked.length ? picked.join(",") : CLASSIC;
}

export function hasSetting(mode, key) {
  return modeSettings(mode).includes(key);
}

/** The mode with one setting switched on or off. */
export function withSetting(mode, key, on) {
  const keys = modeSettings(mode).filter((k) => k !== key);
  return modeKey(on ? [...keys, key] : keys);
}

/** "Classic", or the settings that are on: "Obstacles + Decay". */
export function modeName(mode) {
  const names = SETTINGS.filter((s) => hasSetting(mode, s.key)).map((s) => s.name);
  return names.length ? names.join(" + ") : "Classic";
}

/** A random seed for a new game's layout. */
export function newSeed() {
  return Math.floor(Math.random() * 2 ** 32);
}

/** Sets up a new game's board for its mode. */
export function applyMode(game, mode, seed) {
  if (hasSetting(mode, "obstacles")) {
    game.board.setBlocked(obstacleCells(game.board.size, game.board.cols, seed));
  }
  game.chances = turnChances(mode, seed);
  game.items = hasSetting(mode, "powerups") ? new Int8Array(game.board.owners.length) : null;
}

/** What can happen by chance when a turn starts (see Game.startTurn), or null when nothing can. */
export function turnChances(mode, seed) {
  const fuse = hasSetting(mode, "fuse") ? FUSE_CHANCE : 0;
  const decay = hasSetting(mode, "decay") ? DECAY_CHANCE : 0;
  const powerup = hasSetting(mode, "powerups") ? POWERUP_CHANCE : 0;
  return fuse || decay || powerup ? { seed, fuse, decay, powerup } : null;
}

/** Cell indices to block: about 12% of the board, in pairs mirrored through the centre. */
export function obstacleCells(rows, cols, seed) {
  const rng = makeRng(seed);
  const total = rows * cols;
  const target = Math.max(2, Math.round(total * OBSTACLE_SHARE));
  const blocked = new Set();
  for (let tries = 0; blocked.size < target && tries < total * 20; tries++) {
    const i = Math.floor(rng.random() * total);
    const mirror = total - 1 - i;
    if (blocked.has(i) || (mirror !== i && blocked.size + 2 > target + 1)) continue;
    blocked.add(i);
    blocked.add(mirror);
  }
  return [...blocked].sort((a, b) => a - b);
}
