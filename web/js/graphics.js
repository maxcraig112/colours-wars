/**
 * The board view: draws the game with dot pops and burst animations and collects clicks.
 * Every method that draws is async and runs frame by frame. The Exit button or Esc throws LeaveGame.
 */
import {
  Animator,
  buildDecayPhases,
  buildFusePhases,
  buildMovePhases,
  fuseFlashTimes,
  speedUpLongChains,
} from "./animation.js";
import { chooseBotMove } from "./bots.js";
import { powerupById } from "./powerups.js";
import { Layout, OBSTACLE_ID, Renderer } from "./renderer.js";
import { INVENTORY_WIDTH, drawInventory, drawPowerupTip } from "./inventory.js";
import { LeaveGame, contains } from "./screen.js";
import { STATS_PANEL_WIDTH, drawStats } from "./stats.js";
import * as sound from "./sound.js";
import * as theme from "./theme.js";

const cellKey = ([r, c]) => `${r},${c}`;

export class GameView {
  constructor(screen) {
    this.screen = screen;
    this.layout = null;
    this.renderer = null;
    this.animator = null;
    this.highlightId = null;
    this.hover = null;
    this.winnerBanner = null; // [playerId, name]
    this.status = null;
    this.resultHint = "click to play again";
    this.soundedPhase = null; // the last animation phase whose sound was played
    // Optional extras drawn on top of each frame (Testing's buttons):
    //   { draw(ctx), hovered(x, y) -> bool, click(x, y) -> true if it used the click (it may throw, like Exit) }
    this.overlay = null;
    this.fastChains = false; // Testing: long chains speed up instead of playing every wave at full length
    this.obstacleEntry = false; // Testing's editor: an Obstacle entry (with the blocked count) after the players
    this.statsButton = true; // the Stats button (off in Testing's editor, where Clear sits)
    this.statsOpen = false; // the Stats panel is showing left of the board (stays open from game to game)
    this.activeId = null; // Powerups: the player who may use one now (a person on this device, on their turn)
    this.armed = null; // Powerups: the id of one waiting for its tile (Free 1, Vanish)
    this.inventorySlots = []; // where the Powerups panel drew each slot last frame
  }

  start(game) {
    if (!this.layout || this.layout.size !== game.board.size || this.layout.cols !== game.board.cols) {
      this.layout = new Layout(game.board.size, game.board.cols);
      this.renderer = new Renderer(this.layout);
    }
    this.animator = new Animator(game.board.owners, game.board.dots);
    this.items = game.items?.slice() ?? null; // the powerups shown: they change as the events animate
    this.highlightId = game.currentPlayer.id;
    this.winnerBanner = null;
  }

  /** Snaps the display to the board without animating (used after a player forfeits). */
  resync(game) {
    this.animator = new Animator(game.board.owners, game.board.dots);
    this.items = game.items?.slice() ?? null;
  }

  async show(game) {
    this.highlightId = game.isOver() ? null : game.currentPlayer.id;
    this.items = game.items?.slice() ?? null;
    await this.tick(game);
  }

  async animateMove(game, record) {
    this.highlightId = record.playerId;
    this.hover = null;
    const phases =
      buildMovePhases(record.frames, record.move, record.playerId, record.placement, game.board.cols, record.blocked);
    this.animator.play(this.fastChains ? speedUpLongChains(phases) : phases);
    while (this.animator.busy()) await this.tick(game);
    for (const event of [...(record.afterMove ?? []), ...(record.turnStart ?? [])]) {
      if (event.kind === "fuse") await this.animateFuse(game, event, record.blocked);
      else if (event.kind === "decay") await this.animateDecay(game, event);
      else await this.animatePowerup(game, event);
    }
    this.items = game.items?.slice() ?? null;
  }

  /** Shows a message for a moment, the board still animating. */
  async hold(game, text, seconds) {
    const status = this.status;
    this.status = text;
    let waited = 0;
    while (waited < seconds) waited += await this.tick(game, null, true);
    this.status = status;
  }

  /** Powerups: one appearing, being taken, a skipped turn or a vanished tile. */
  async animatePowerup(game, event) {
    const nameOf = (id) => game.playerById(id).name;
    const at = event.cell ? event.cell[0] * game.board.cols + event.cell[1] : -1;
    if (event.kind === "spawn") {
      if (this.items) this.items[at] = event.item;
      sound.powerupAppear();
      await this.hold(game, `A ${powerupById(event.item).name} powerup appeared`, 0.7);
    } else if (event.kind === "pickup") {
      if (this.items) this.items[at] = 0;
      this.highlightId = event.playerId;
      sound.powerupTake();
      await this.hold(game, powerupById(event.item).name, 1);
    } else if (event.kind === "skipped-next") {
      sound.skip();
      await this.hold(game, "The next player misses their turn", 0.9);
    } else if (event.kind === "skip") {
      this.highlightId = event.playerId;
      sound.skip();
      await this.hold(game, `${nameOf(event.playerId)}'s turn is skipped`, 1);
    } else if (event.kind === "vanish") {
      this.highlightId = event.victimId;
      const status = this.status;
      this.status = `${nameOf(event.playerId)} vanished one of ${nameOf(event.victimId)}'s tiles`;
      const phases = buildDecayPhases(event);
      phases[0].sound = { kind: "vanish" };
      this.animator.play(phases);
      while (this.animator.busy()) await this.tick(game);
      this.status = status;
    }
  }

  /** Decay: some of the next player's 1s fade away before their turn. */
  async animateDecay(game, event) {
    this.highlightId = event.playerId;
    const status = this.status;
    const name = game.playerById(event.playerId).name;
    this.status = event.cells.length === 1 ? `One of ${name}'s 1s decayed` : `${event.cells.length} of ${name}'s 1s decayed`;
    this.animator.play(buildDecayPhases(event));
    while (this.animator.busy()) await this.tick(game);
    this.status = status;
  }

  /** Fuse: some of the next player's 3s burst by themselves before their turn. */
  async animateFuse(game, fuse, blocked) {
    this.highlightId = fuse.playerId;
    const status = this.status;
    const name = game.playerById(fuse.playerId).name;
    this.status = fuse.detonate ? `${name} detonated another player's 3!` : `${name}'s fuse went off!`;
    const phases = buildFusePhases(fuse.frames, fuse.cells, fuse.playerId, game.board.cols, blocked);
    this.animator.play(this.fastChains ? speedUpLongChains(phases) : phases);
    while (this.animator.busy()) await this.tick(game);
    this.status = status;
  }

  /** A powerup being used: a word, then what it does. use: from Game.usePowerup. */
  async animateUse(game, use, blocked = game.board.blocked) {
    this.armed = null;
    this.hover = null;
    this.highlightId = use.playerId;
    sound.powerupUse();
    await this.hold(game, `${game.playerById(use.playerId).name} used ${powerupById(use.item).name}`, 0.6);
    for (const event of use.events) {
      if (event.kind === "free1") {
        const phases = buildMovePhases(event.frames, event.move, event.playerId, true, game.board.cols, blocked);
        this.animator.play(phases);
        while (this.animator.busy()) await this.tick(game);
      } else if (event.kind === "fuse") {
        await this.animateFuse(game, event, blocked);
      } else {
        await this.animatePowerup(game, event);
      }
    }
    this.items = game.items?.slice() ?? null;
  }

  /** The tiles the armed powerup can go on, or the legal moves, as "row,col" keys. */
  choosable(game, player) {
    if (this.armed) {
      const keys = new Set();
      for (let r = 0; r < game.board.size; r++) {
        for (let c = 0; c < game.board.cols; c++) if (game.canUsePowerup(this.armed, [r, c])) keys.add(`${r},${c}`);
      }
      return keys;
    }
    return new Set(game.legalMoves(player).map(cellKey));
  }

  /**
   * What a click on this player's turn does: { move: [r, c] }, { use: id, target } or null (nothing, or it picked
   * a powerup that now waits for its tile). Clicking the waiting powerup again puts it back.
   */
  actionFromClick(game, player, event) {
    const slot = this.inventorySlots.find((s) => contains(s.rect, event.x, event.y));
    if (slot) {
      if (slot.playerId !== player.id || !game.held(player.id, slot.id)) return null;
      if (this.armed === slot.id) {
        this.armed = null;
        return null;
      }
      if (powerupById(slot.id).target) {
        this.armed = slot.id;
        return null;
      }
      return game.canUsePowerup(slot.id) ? { use: slot.id, target: null } : null;
    }
    const cell = this.layout.cellAt(event.x, event.y);
    if (!cell) return null;
    if (this.armed) {
      if (!game.canUsePowerup(this.armed, cell)) return null;
      const use = this.armed;
      this.armed = null;
      return { use, target: cell };
    }
    return game.isLegal(cell, player) ? { move: cell } : null;
  }

  /** Waits for this player's choice on this device: { move } or { use, target } (see actionFromClick). */
  async requestAction(game, player) {
    this.activeId = player.id;
    try {
      for (;;) {
        for (const event of await this.tick(game, this.choosable(game, player))) {
          if (event.type !== "click") continue;
          const action = this.actionFromClick(game, player, event);
          if (action) return action;
        }
      }
    } finally {
      this.activeId = null;
      this.armed = null;
    }
  }

  async requestMove(game, player) {
    for (;;) {
      const action = await this.requestAction(game, player);
      if (action.move) return action.move;
    }
  }

  async waitForAgent(game) {
    let waited = 0;
    while (waited < theme.AGENT_DELAY) waited += await this.tick(game, null, true);
  }

  /** The bot's move after at least AGENT_DELAY, animating while it thinks. */
  async thinkFor(game, player) {
    let result = null;
    const job = chooseBotMove(game, player.agent.key, player.agent.depth).then(
      (move) => (result = { move }),
      (error) => (result = { error }),
    );
    void job;
    await this.waitForAgent(game);
    while (!result) await this.tick(game);
    if (result.error) throw result.error;
    return result.move;
  }

  /** True on a click (play again), false if the player leaves via Exit / Esc. */
  async showResult(game) {
    const winner = game.winner;
    this.winnerBanner = winner ? [winner.id, winner.name] : null;
    this.highlightId = null;
    if (winner && winner.kind === "human") sound.victory();
    else if (winner && game.players.some((p) => p.kind === "human")) sound.defeat();
    try {
      for (;;) {
        for (const event of await this.tick(game)) if (event.type === "click") return true;
      }
    } catch (error) {
      if (error instanceof LeaveGame) return false;
      throw error;
    }
  }

  /**
   * Handles input, draws one frame and advances animations. Returns the events it did not consume
   * (or the seconds elapsed when returnDt is set). hoverable: Set of "row,col" keys that highlight under the mouse.
   */
  async tick(game, hoverable = null, returnDt = false) {
    const screen = this.screen;
    screen.setKeyboard(false);
    screen.setLeftPanel(this.statsOpen ? STATS_PANEL_WIDTH : 0);
    screen.setRightPanel(game.items ? INVENTORY_WIDTH : 0);
    sound.menuMusic(false); // the menu music fades out once a game is on screen
    const events = [];
    for (const event of screen.takeEvents()) {
      if (event.type === "key" && event.key === "Escape") throw new LeaveGame();
      if (event.type === "click" && this.statsButton && this.layout.overStats(event.x, event.y)) {
        this.statsOpen = !this.statsOpen;
        continue;
      }
      if (event.type === "click" && this.layout.overExit(event.x, event.y)) throw new LeaveGame();
      if (event.type === "click" && this.layout.overSound(event.x, event.y)) {
        sound.toggleMuted();
        continue;
      }
      if (event.type === "click" && this.overlay?.click(event.x, event.y)) continue;
      events.push(event);
    }

    const { x, y } = screen.mouse;
    const cell = this.layout.cellAt(x, y);
    this.hover = hoverable && cell && hoverable.has(cellKey(cell)) ? cell : null;
    const overSlot = this.activeId !== null &&
      this.inventorySlots.some((s) => s.playerId === this.activeId && game.held(s.playerId, s.id) &&
        contains(s.rect, x, y));
    screen.setCursor(Boolean(this.hover) || this.layout.overExit(x, y) || this.layout.overSound(x, y) ||
      (this.statsButton && this.layout.overStats(x, y)) || Boolean(this.overlay?.hovered(x, y)) || overSlot);

    const [owners, dots] = this.animator.displayState();
    const [phase, t] = this.animator.current();
    this.renderer.blocked = game.board.blocked;
    this.renderer.away = new Set(game.players.filter((p) => game.isAway(p.id)).map((p) => p.id));
    // each player's score is their total orbs (dots) as drawn this frame: those on the board plus those flying out
    // of a burst (the bursting cell is already drawn empty while they fly, so leaving them out made scores dip)
    const inFlight = new Map();
    for (const p of phase?.projectiles ?? []) inFlight.set(p.owner, (inFlight.get(p.owner) ?? 0) + p.dots);
    const scores = game.players.map((p) => {
      let count = inFlight.get(p.id) ?? 0;
      for (let i = 0; i < owners.length; i++) if (owners[i] === p.id) count += dots[i];
      return [p.id, count, p.name];
    });
    if (this.obstacleEntry) scores.push([OBSTACLE_ID, game.board.blockedIndices().length, "Obstacle"]);
    if (phase && phase !== this.soundedPhase) {
      this.soundedPhase = phase;
      playPhaseSound(phase.sound);
    }
    this.renderer.statsButton = this.statsButton;
    this.renderer.items = this.items;
    this.renderer.statsOn = this.statsOpen;
    const armedPowerup = this.armed ? powerupById(this.armed) : null;
    const status = armedPowerup ? `${armedPowerup.name}: pick ${armedPowerup.target}` : this.status;
    this.renderer.draw(screen.ctx, owners, dots, phase, t, this.highlightId, this.hover, scores, this.winnerBanner,
      status, this.resultHint, sound.isMuted());
    this.overlay?.draw(screen.ctx);
    if (this.statsOpen) drawStats(screen.ctx, game, screen.mouse);
    if (game.items) {
      this.inventorySlots = drawInventory(screen.ctx, game, { activeId: this.activeId, armed: this.armed, mouse: { x, y } });
      // a powerup's description on hover: a slot in the panel, or one lying on the board
      const slot = this.inventorySlots.find((s) => contains(s.rect, x, y));
      const at = cell ? cell[0] * game.board.cols + cell[1] : -1;
      const tipId = slot ? slot.id : at >= 0 && this.items?.[at] && !owners[at] ? this.items[at] : 0;
      if (tipId) drawPowerupTip(screen.ctx, powerupById(tipId), x, y, screen.view);
    } else {
      this.inventorySlots = [];
    }
    const dt = await screen.nextFrame();
    this.animator.update(dt);
    return returnDt ? dt : events;
  }
}

function playPhaseSound(cue) {
  if (!cue) return;
  if (cue.kind === "place") sound.place();
  else if (cue.kind === "level") sound.level(cue.dots);
  else if (cue.kind === "pop") sound.pop(cue.combo, cue.count);
  else if (cue.kind === "fuse") sound.fuse(cue.duration, fuseFlashTimes());
  else if (cue.kind === "boom") sound.boom(cue.count);
  else if (cue.kind === "decay") sound.decay();
  else if (cue.kind === "vanish") sound.vanish();
}

/** Whose turn it is, for the status line of a local game. */
function localStatus(game) {
  const player = game.currentPlayer;
  if (player.kind === "agent") return `${player.name} is thinking`;
  const humans = game.players.filter((p) => p.kind !== "agent").length;
  return humans === 1 ? "Your turn" : `${player.name}'s turn`;
}

/** Runs a local game to the end. */
export async function playGame(game, view) {
  view.start(game);
  while (!game.isOver() && game.turn < 10_000) {
    view.status = localStatus(game);
    await view.show(game);
    const player = game.currentPlayer;
    let move;
    if (player.kind === "agent") {
      // bots use whatever powerups they hold first, then move
      for (let use = game.botPowerupUse(); use && !game.isOver(); use = game.botPowerupUse()) {
        await view.waitForAgent(game);
        await view.animateUse(game, game.usePowerup(use.id, use.target));
      }
      if (game.isOver()) break;
      move = await view.thinkFor(game, player);
    } else {
      const action = await view.requestAction(game, player);
      if (action.use) {
        // a powerup: it acts, and it is still this player's turn
        await view.animateUse(game, game.usePowerup(action.use, action.target));
        continue;
      }
      move = action.move;
    }
    const record = game.step(move);
    view.status = null;
    await view.animateMove(game, record);
  }
  view.status = null;
  await view.show(game);
  return game.winner;
}
