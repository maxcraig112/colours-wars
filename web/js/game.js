import { Board } from "./board.js";
import { CRITICAL_MASS, DEFAULT_SIZE, STARTING_DOTS } from "./constants.js";
import { POWERUPS, pickPowerup, powerupById } from "./powerups.js";

export class IllegalMoveError extends Error {}

/** A number in [0, 1) fixed by (seed, turn, cell, salt), so every client of an online game rolls the same. */
function roll(seed, turn, index, salt) {
  let h = (seed ^ Math.imul(turn + 1, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca77) ^ salt) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 2 ** 32;
}
const FUSE_SALT = 0;
const DECAY_SALT = 0x2c1b3c6d;
const SPAWN_SALT = 0x51ed27a3; // Powerups: whether one appears, where, and which
const EFFECT_SALT = 0x7a3c91e5; // Powerups: which tile Vanish or Detonate picks

/**
 * A player is plain data: { id, name, symbol, kind, agent? }.
 *   kind "human":   moves come from the screen
 *   kind "agent":   a bot; agent = { key, depth } (see agents.js)
 *   kind "network": a seat in an online game; every move (ours included) arrives from the relay
 * Turn state (placed / eliminated) lives in the Game so clones for search stay independent.
 */
export function makePlayer(id, name, symbol, kind = "human", agent = null) {
  if (!Number.isInteger(id) || id <= 0) throw new RangeError("player id must be a positive integer (0 means empty)");
  return { id, name, symbol, kind, agent };
}

export function requiresInput(player) {
  return player.kind !== "agent";
}

/**
 * Turn order and rules:
 *   - A player's first move places a new tile with 3 dots on any empty cell.
 *   - Every later move adds one dot to a cell they own.
 *   - A cell with 4 dots bursts: it empties and each orthogonal neighbour gains (dots - 3) dots
 *     and switches to the bursting player's colour. Bursts can chain.
 *   - A player who has placed and then owns no tiles is eliminated; the last one standing wins.
 *   - Fuse and Decay settings (game.chances, see modes.js): when a turn starts, each of that player's cells on 1 dot
 *     may fade away (decay) and each on 3 dots may burst by itself (fuse), before they move.
 *   - Powerups setting (game.items, see powerups.js): each turn one may appear on an empty tile. Whoever comes to own
 *     that tile keeps it (game.inventory) and may use it on any of their turns, before their move (it does not use
 *     up the move): Free 1 places a 1 on an empty tile of their choice; Skip makes the next player miss their turn;
 *     Vanish removes a tile of another player, of their choice; Detonate bursts a random 3 of another player in
 *     their own colour.
 */
export class Game {
  /** cols: the board's width, for a rows x cols board (Testing); leave it out for the usual square board. */
  constructor(players, boardSize = DEFAULT_SIZE, cols = null) {
    if (players.length < 2) throw new RangeError("Colour Wars needs at least two players");
    if (new Set(players.map((p) => p.id)).size !== players.length) throw new RangeError("player ids must be unique");
    this.players = players;
    this.board = new Board(boardSize, cols);
    this.currentIndex = 0;
    this.turn = 0;
    this.winnerIndex = -1;
    this.placed = new Uint8Array(players.length);
    this.out = new Uint8Array(players.length);
    this.away = new Uint8Array(players.length); // online players who disconnected: skipped, tiles shown grey
    this.history = [];
    this.chances = null; // { seed, fuse, decay, powerup }: chances of what happens by itself, or null
    this.items = null; // Powerups: Int8Array, the powerup id on each cell (0 = none); null when the setting is off
    this.inventory = players.map(() => new Uint8Array(POWERUPS.length + 1)); // powerups held, counted by id
    this.skipPending = 0; // Skips used, not yet applied (they apply when the turn passes)
    this.draws = 0; // random picks made by powerups so far (each uses a fresh roll)
    this.stats = []; // [{ turn, totals: orbs per player, in players order }]: one sample before the first move, then
    //                  one after each turn (for the Stats graphs); null in search clones
  }

  /** Round number (fractional) of a turn: each round is one turn per player. */
  roundOf(turn) {
    return turn / this.players.length;
  }

  recordStats() {
    if (!this.stats) return;
    this.stats.push({ turn: this.turn, totals: this.players.map((p) => this.board.dotCount(p.id)) });
  }

  get currentPlayer() {
    return this.players[this.currentIndex];
  }

  get winner() {
    return this.winnerIndex < 0 ? null : this.players[this.winnerIndex];
  }

  indexOf(playerId) {
    const index = this.players.findIndex((p) => p.id === playerId);
    if (index < 0) throw new RangeError(`no player with id ${playerId}`);
    return index;
  }

  playerById(playerId) {
    return this.players[this.indexOf(playerId)];
  }

  hasPlaced(playerId) {
    return this.placed[this.indexOf(playerId)] === 1;
  }

  isAway(playerId) {
    return this.away[this.indexOf(playerId)] === 1;
  }

  isAlive(playerId) {
    return this.out[this.indexOf(playerId)] === 0;
  }

  alivePlayers() {
    return this.players.filter((_, i) => !this.out[i]);
  }

  isOver() {
    return this.winnerIndex >= 0;
  }

  legalMoves(player = this.currentPlayer) {
    const i = this.indexOf(player.id);
    if (this.isOver() || this.out[i]) return [];
    return this.placed[i] ? this.board.positionsOwnedBy(player.id) : this.board.emptyPositions();
  }

  isLegal(move, player = this.currentPlayer) {
    if (!Array.isArray(move) || move.length !== 2) return false;
    const [row, col] = move;
    if (!Number.isInteger(row) || !Number.isInteger(col) || !this.board.inBounds(row, col)) return false;
    const i = this.indexOf(player.id);
    if (this.isOver() || this.out[i]) return false;
    const index = row * this.board.cols + col;
    const owner = this.board.owners[index];
    return this.placed[i] ? owner === player.id : owner === 0 && !this.board.isBlocked(index);
  }

  /** How many of a powerup (by id) a player holds. */
  held(playerId, id) {
    return this.inventory[this.indexOf(playerId)][id] ?? 0;
  }

  /** Whether the current player can use powerup `id` now, on `target` ([row, col]) for those that need one. */
  canUsePowerup(id, target = null) {
    const powerup = powerupById(id);
    const player = this.currentPlayer;
    if (!powerup || this.isOver() || !this.held(player.id, id)) return false;
    const { board } = this;
    const at = target && board.inBounds(target[0], target[1]) ? target[0] * board.cols + target[1] : -1;
    if (powerup.key === "place") return at >= 0 && board.owners[at] === 0 && !board.isBlocked(at);
    if (powerup.key === "vanish") return at >= 0 && board.owners[at] !== 0 && board.owners[at] !== player.id;
    if (powerup.key === "pop") return this.othersCells(player.id, CRITICAL_MASS - 1).length > 0;
    return true; // skip
  }

  /** Cells owned by players other than playerId (with exactly `dots` dots, unless null). */
  othersCells(playerId, dots = null) {
    const { board } = this;
    const cells = [];
    for (let j = 0; j < board.owners.length; j++) {
      if (board.owners[j] !== 0 && board.owners[j] !== playerId && (dots === null || board.dots[j] === dots)) cells.push(j);
    }
    return cells;
  }

  /**
   * The current player uses a powerup (see canUsePowerup). It is still their turn afterwards. Returns
   * { playerId, item, events } for the animation; events as collectItems', plus
   *   { kind: "free1", playerId, move: [row, col], frames }    and    { kind: "skipped-next", playerId }
   */
  usePowerup(id, target = null) {
    if (!this.canUsePowerup(id, target)) {
      throw new IllegalMoveError(`${this.currentPlayer.name} cannot use powerup ${id} on ${JSON.stringify(target)}`);
    }
    const player = this.currentPlayer;
    const { board } = this;
    this.inventory[this.currentIndex][id] -= 1;
    const events = [];
    const key = powerupById(id).key;
    const cellOf = (j) => [Math.floor(j / board.cols), j % board.cols];
    if (key === "place") {
      board.place(target[0], target[1], player.id, 1);
      events.push({ kind: "free1", playerId: player.id, move: target, frames: board.lastFrames });
    } else if (key === "skip") {
      this.skipPending += 1;
      events.push({ kind: "skipped-next", playerId: player.id });
    } else if (key === "vanish") {
      const j = target[0] * board.cols + target[1];
      const before = board.snapshot();
      const victimId = board.owners[j];
      board.owners[j] = 0;
      board.dots[j] = 0;
      events.push({ kind: "vanish", playerId: player.id, victimId, cells: [target], before, after: board.snapshot() });
    } else if (key === "pop") {
      const cells = this.othersCells(player.id, CRITICAL_MASS - 1);
      const j = cells[Math.floor(this.draw() * cells.length)];
      board.owners[j] = player.id; // it bursts in the user's colour
      board.dots[j] = CRITICAL_MASS;
      board.resolveExplosions(player.id);
      events.push({ kind: "fuse", playerId: player.id, cells: [cellOf(j)], frames: board.lastFrames, detonate: true });
    }
    this.updateEliminations();
    events.push(...this.collectItems());
    return { playerId: player.id, item: id, events };
  }

  /** Applies a move for the current player and advances the turn. Returns the move record. */
  step(move) {
    const player = this.currentPlayer;
    if (!this.isLegal(move, player)) throw new IllegalMoveError(`${player.name} cannot play ${JSON.stringify(move)}`);
    if (this.stats && !this.stats.length) this.recordStats();
    const [row, col] = move;
    const placement = !this.placed[this.currentIndex];
    const explosions = placement
      ? this.board.place(row, col, player.id, STARTING_DOTS)
      : this.board.addDot(row, col, player.id);
    this.placed[this.currentIndex] = 1;
    const record = {
      turn: this.turn,
      playerId: player.id,
      move: [row, col],
      explosions,
      placement,
      blocked: this.board.blocked,
      frames: this.board.lastFrames,
    };
    this.history.push(record);
    this.updateEliminations();
    record.afterMove = this.collectItems(); // powerups the move (or its bursts) took
    this.advanceTurn();
    record.turnStart = [...this.useSkips(), ...this.startTurn(), ...this.spawnItem()];
    this.recordStats();
    return record;
  }

  /** A fresh roll for a powerup's random pick (the same on every client). */
  draw() {
    return roll(this.chances?.seed ?? 0, this.turn, this.draws++, EFFECT_SALT);
  }

  /**
   * Powerups: whoever now owns a tile with a powerup on it takes it into their inventory. Returns the events:
   *   { kind: "pickup", playerId, item, cell }
   */
  collectItems() {
    const events = [];
    if (!this.items) return events;
    const { board } = this;
    for (let i = 0; i < this.items.length; i++) {
      if (!this.items[i] || board.owners[i] === 0) continue;
      const item = this.items[i];
      const playerId = board.owners[i];
      this.items[i] = 0;
      this.inventory[this.indexOf(playerId)][item] += 1;
      events.push({ kind: "pickup", playerId, item, cell: [Math.floor(i / board.cols), i % board.cols] });
    }
    return events;
  }

  /**
   * A bot's choice of powerup to use now, or null: it uses everything it holds at the start of its turn. Vanish
   * takes the other players' biggest tile; Free 1 goes on the empty tile with the most of its own tiles around and
   * the fewest of anyone else's.
   */
  botPowerupUse() {
    const player = this.currentPlayer;
    const { board } = this;
    for (const { id, key } of POWERUPS) {
      if (!this.held(player.id, id)) continue;
      if (key === "skip" || key === "pop") {
        if (this.canUsePowerup(id)) return { id, target: null };
        continue;
      }
      let best = -1;
      let bestScore = -Infinity;
      const candidates = key === "vanish" ? this.othersCells(player.id) : this.board.emptyPositions().map(([r, c]) => r * board.cols + c);
      for (const j of candidates) {
        let score;
        if (key === "vanish") score = board.dots[j];
        else score = board.neighbours[j].reduce((sum, n) => sum + (board.owners[n] === player.id ? 1 : board.owners[n] ? -2 : 0), 0);
        if (score > bestScore) [best, bestScore] = [j, score];
      }
      if (best >= 0) return { id, target: [Math.floor(best / board.cols), best % board.cols] };
    }
    return null;
  }

  /** Skip: the player whose turn it now is loses it, once per Skip taken. */
  useSkips() {
    const events = [];
    while (this.skipPending > 0 && !this.isOver()) {
      this.skipPending -= 1;
      events.push({ kind: "skip", playerId: this.currentPlayer.id });
      this.moveToNextAlive();
    }
    return events;
  }

  /** Powerups: maybe one appears on a random empty tile. Returns [] or [{ kind: "spawn", item, cell }]. */
  spawnItem() {
    if (!this.items || !this.chances?.powerup || this.isOver()) return [];
    const { board } = this;
    if (roll(this.chances.seed, this.turn, 0, SPAWN_SALT) >= this.chances.powerup) return [];
    const free = [];
    for (let i = 0; i < board.owners.length; i++) {
      if (board.owners[i] === 0 && !board.isBlocked(i) && !this.items[i]) free.push(i);
    }
    if (!free.length) return [];
    const i = free[Math.floor(roll(this.chances.seed, this.turn, 1, SPAWN_SALT) * free.length)];
    const item = pickPowerup(roll(this.chances.seed, this.turn, 2, SPAWN_SALT)).id;
    this.items[i] = item;
    return [{ kind: "spawn", item, cell: [Math.floor(i / board.cols), i % board.cols] }];
  }

  /**
   * Start-of-turn chances (Decay, then Fuse) for the player whose turn it now is. A player whose last tile decays is
   * out, and the next player's turn starts instead. Returns the events, in order, for the animation:
   *   { kind: "decay", playerId, cells: [[row, col]], before, after }   (board snapshots { owners, dots })
   *   { kind: "fuse", playerId, cells: [[row, col]], frames }
   */
  startTurn() {
    const events = [];
    if (!this.chances) return events;
    for (let tries = 0; tries < this.players.length && !this.isOver(); tries++) {
      const decay = this.decayTiles();
      if (decay) events.push(decay);
      if (this.isOver()) break;
      if (this.out[this.currentIndex]) {
        this.moveToNextAlive();
        continue;
      }
      const fuse = this.lightFuses();
      if (fuse) events.push(fuse, ...this.collectItems()); // a fuse's burst can take powerups too
      break;
    }
    return events;
  }

  /** The current player's cells on `dots` dots that roll under `chance` this turn, as indices. */
  rollCells(dots, chance, salt) {
    const { board } = this;
    const id = this.currentPlayer.id;
    const hits = [];
    if (!chance) return hits;
    for (let i = 0; i < board.owners.length; i++) {
      if (board.owners[i] === id && board.dots[i] === dots && roll(this.chances.seed, this.turn, i, salt) < chance) {
        hits.push(i);
      }
    }
    return hits;
  }

  /** Decay: some of the current player's 1s fade away. */
  decayTiles() {
    const hits = this.rollCells(1, this.chances.decay, DECAY_SALT);
    if (!hits.length) return null;
    const { board } = this;
    const before = board.snapshot();
    for (const i of hits) {
      board.owners[i] = 0;
      board.dots[i] = 0;
    }
    this.updateEliminations();
    return {
      kind: "decay",
      playerId: this.currentPlayer.id,
      cells: hits.map((i) => [Math.floor(i / board.cols), i % board.cols]),
      before,
      after: board.snapshot(),
    };
  }

  /** Fuse: some of the current player's 3s burst by themselves. */
  lightFuses() {
    const player = this.currentPlayer;
    const { board } = this;
    const lit = this.rollCells(CRITICAL_MASS - 1, this.chances.fuse, FUSE_SALT);
    if (!lit.length) return null;
    for (const i of lit) board.dots[i] = CRITICAL_MASS;
    board.resolveExplosions(player.id);
    this.updateEliminations();
    return {
      kind: "fuse",
      playerId: player.id,
      cells: lit.map((i) => [Math.floor(i / board.cols), i % board.cols]),
      frames: board.lastFrames,
    };
  }

  updateEliminations() {
    this.players.forEach((player, i) => {
      if (this.placed[i] && !this.out[i] && this.board.tileCount(player.id) === 0) this.out[i] = 1;
    });
    // an away player who never placed has nothing on the board, so they can't stop someone winning
    const contenders = [];
    this.players.forEach((_, i) => !this.out[i] && !(this.away[i] && !this.placed[i]) && contenders.push(i));
    const everyoneStarted = this.players.every((_, i) => this.placed[i] || this.out[i] || this.away[i]);
    if (contenders.length === 1 && everyoneStarted) this.winnerIndex = contenders[0];
  }

  /**
   * Marks an online player as away (disconnected) or back. Away players keep their tiles (drawn grey, still
   * capturable) but their turns are skipped until they rejoin.
   */
  setAway(playerId, away) {
    const index = this.indexOf(playerId);
    if (this.isOver() || this.out[index] || Boolean(this.away[index]) === away) return;
    this.away[index] = away ? 1 : 0;
    this.updateEliminations();
    if (away && this.currentIndex === index && !this.isOver()) this.moveToNextAlive();
  }

  advanceTurn() {
    this.turn += 1;
    if (!this.isOver()) this.moveToNextAlive();
  }

  moveToNextAlive() {
    for (let n = 0; n < this.players.length; n++) {
      this.currentIndex = (this.currentIndex + 1) % this.players.length;
      if (!this.out[this.currentIndex] && !this.away[this.currentIndex]) return;
    }
  }

  /** Independent copy for search-based agents. Frames are not recorded unless asked for. */
  clone(recordFrames = false) {
    const child = Object.create(Game.prototype);
    child.players = this.players;
    child.board = this.board.copy();
    child.board.recordFrames = recordFrames;
    child.currentIndex = this.currentIndex;
    child.turn = this.turn;
    child.winnerIndex = this.winnerIndex;
    child.placed = this.placed.slice();
    child.out = this.out.slice();
    child.away = this.away.slice();
    child.history = [];
    child.chances = null; // bots search as if nothing will happen by chance: they can't know what will
    child.stats = null;
    child.items = null; // bots don't plan around powerups (they can't know what will appear)
    child.inventory = this.inventory.map((held) => held.slice());
    child.skipPending = this.skipPending;
    child.draws = this.draws;
    return child;
  }

  simulate(move) {
    const child = this.clone();
    child.step(move);
    return child;
  }

  /** Tiles owned per player id. */
  scores() {
    const scores = new Map();
    for (const player of this.players) scores.set(player.id, this.board.tileCount(player.id));
    return scores;
  }

  /** Plain data for handing the position to the bot worker. */
  toJSON() {
    return {
      players: this.players,
      size: this.board.size,
      cols: this.board.cols,
      owners: Array.from(this.board.owners),
      dots: Array.from(this.board.dots),
      currentIndex: this.currentIndex,
      turn: this.turn,
      winnerIndex: this.winnerIndex,
      placed: Array.from(this.placed),
      out: Array.from(this.out),
      away: Array.from(this.away),
      blocked: this.board.blockedIndices(),
    };
  }

  static fromJSON(data) {
    const game = new Game(data.players, data.size, data.cols !== data.size ? data.cols ?? null : null);
    if (data.blocked?.length) game.board.setBlocked(data.blocked);
    game.board.owners.set(data.owners);
    game.board.dots.set(data.dots);
    game.currentIndex = data.currentIndex;
    game.turn = data.turn;
    game.winnerIndex = data.winnerIndex;
    game.placed.set(data.placed);
    game.out.set(data.out);
    if (data.away) game.away.set(data.away);
    return game;
  }
}
