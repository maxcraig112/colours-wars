/**
 * Testing mode (click the C of the title): set up any position by hand and play it out, pausing whenever you like.
 *   - click a player's colour under the board to pick them
 *   - click a tile to give it one more dot in that colour (no limit), right-click to take one away
 *   - or pick Obstacle (after the colours): click a tile to block it; right-clicking an obstacle always removes it
 *   - the Powerups panel on the right: click a slot to give that player one more, right-click to take one away
 *   - Clear empties the board; Play starts the game from the position, with the picked player moving first
 *   - Pause (or Exit / Esc) mid-game goes back to editing the board as it stands, with the player whose turn it
 *     was picked, so Play carries on from there
 * Cells left at 4 or more dots burst (each in its own colour) when Play is pressed. When a game ends, the board goes
 * back to how it was when Play was last pressed, so it can be tweaked and replayed.
 */
import { buildMovePhases, speedUpLongChains } from "./animation.js";
import { DEFAULT_SEATS, EMPTY } from "./constants.js";
import { Game, makePlayer } from "./game.js";
import { GameView, playGame } from "./graphics.js";
import { applyMode, newSeed, turnChances } from "./modes.js";
import { OBSTACLE_ID } from "./renderer.js";
import { LeaveGame, contains, drawText, fillRoundRect, strokeRoundRect } from "./screen.js";
import * as sound from "./sound.js";
import * as theme from "./theme.js";

const BUTTON_FONT = theme.font(14, true);
const CLEAR_RECT = { x: 86, y: 10, w: 64, h: 28 }; // right of Exit
const PLAY_RECT = { x: theme.WIDTH - 14 - 76 - 8 - 64, y: 10, w: 64, h: 28 }; // left of Sound

/** Pause pressed mid-game. */
class PauseGame extends Error {}

export function testingSettings() {
  return { players: 2, rows: 5, cols: 5, mode: "classic" };
}

function buildPlayers(count) {
  const players = [];
  for (let id = 1; id <= count; id++) players.push(makePlayer(id, ...DEFAULT_SEATS[id - 1], "human"));
  return players;
}

/** Buttons drawn on top of the board by the view: [{ label, rect, primary, onClick }]. */
function buttonOverlay(buttons) {
  const hit = (x, y) => buttons.find((b) => contains(b.rect, x, y));
  return {
    draw(ctx) {
      for (const { label, rect, primary } of buttons) {
        if (primary) fillRoundRect(ctx, rect, theme.BUTTON_RADIUS, theme.TEXT);
        else strokeRoundRect(ctx, rect, theme.BUTTON_RADIUS, theme.TEXT, 2);
        drawText(ctx, label, BUTTON_FONT, primary ? theme.BACKGROUND : theme.TEXT, rect.x + rect.w / 2,
          rect.y + rect.h / 2);
      }
    },
    hovered: (x, y) => Boolean(hit(x, y)),
    click(x, y) {
      const button = hit(x, y);
      button?.onClick();
      return Boolean(button);
    },
  };
}

/** Runs Testing until Exit / Esc in the editor (throws LeaveGame back to the menu). */
export async function runTesting(screen, settings) {
  const view = new GameView(screen);
  view.fastChains = true;
  const players = buildPlayers(settings.players);
  const state = {
    game: new Game(players, settings.rows, settings.cols), // the board being edited
    placed: new Uint8Array(players.length), // who has had a first turn, carried over a pause
    selected: players[0].id, // who moves first when Play is pressed: the last colour picked
    tool: players[0].id, // what a click puts down: a player id, or OBSTACLE_ID
    mode: settings.mode, // the game settings: Fuse and Decay carry into each Play
    stats: [], // the Stats samples and turn count, carried over a pause
    turn: 0,
  };
  applyMode(state.game, settings.mode, newSeed()); // one obstacle layout for the whole session; Clear keeps it
  // Testing always has the Powerups panel, so powerups can be handed out by clicking it (they only appear on the
  // board by themselves with the Powerups setting)
  state.game.items ??= new Int8Array(state.game.board.owners.length);
  for (;;) {
    await edit(view, state);
    await play(view, state);
  }
}

/** Lets the player edit the board until they press Play. */
async function edit(view, state) {
  const { game } = state;
  const { board } = game;
  let playing = false;
  view.start(game);
  view.overlay = buttonOverlay([
    {
      label: "Clear",
      rect: CLEAR_RECT,
      onClick: () => {
        board.owners.fill(EMPTY);
        board.dots.fill(0);
        state.placed.fill(0);
        state.stats = [];
        state.turn = 0;
        game.stats = state.stats;
        game.items?.fill(0);
        for (const held of game.inventory) held.fill(0); // Powerups held
        view.resync(game);
      },
    },
    { label: "Play", rect: PLAY_RECT, primary: true, onClick: () => (playing = true) },
  ]);
  view.obstacleEntry = true;
  view.statsButton = false; // Clear sits there (the panel itself stays as it was, showing the paused game's stats)
  game.stats = state.stats;
  const hoverable = new Set();
  for (let i = 0; i < board.owners.length; i++) hoverable.add(`${Math.floor(i / board.cols)},${i % board.cols}`);
  const setBlocked = (i, blocked) => {
    const others = board.blockedIndices().filter((j) => j !== i);
    board.setBlocked(blocked ? [...others, i] : others);
    if (blocked && game.items) game.items[i] = 0; // an obstacle covers any powerup there
  };
  try {
    while (!playing) {
      const placingObstacles = state.tool === OBSTACLE_ID;
      view.status = placingObstacles ? "Click to block, right-click to unblock" : "Click +1, right-click -1";
      view.highlightId = placingObstacles ? null : state.tool;
      view.renderer.selectedId = state.tool;
      for (const event of await view.tick(game, hoverable)) {
        const slot = view.inventorySlots.find((s) => contains(s.rect, event.x, event.y));
        if (slot) {
          // the Powerups panel: click gives that player one more, right-click takes one away
          const held = game.inventory[game.indexOf(slot.playerId)];
          if (event.type === "click") held[slot.id] = Math.min(99, held[slot.id] + 1);
          else if (event.type === "rightclick" && held[slot.id] > 0) held[slot.id] -= 1;
          if (event.type === "click") sound.powerupTake();
          continue;
        }
        if (event.type === "click") {
          const chip = (view.renderer.scoreRects ?? []).find((s) => contains(s.rect, event.x, event.y));
          if (chip) {
            state.tool = chip.id;
            if (chip.id !== OBSTACLE_ID) state.selected = chip.id;
            continue;
          }
        }
        const cell = view.layout.cellAt(event.x, event.y);
        if (!cell) continue;
        const i = cell[0] * board.cols + cell[1];
        if (board.isBlocked(i)) {
          if (event.type === "rightclick") setBlocked(i, false);
        } else if (event.type === "click" && state.tool === OBSTACLE_ID) {
          setBlocked(i, true);
          sound.place();
        } else if (event.type === "click") {
          board.owners[i] = state.tool;
          board.dots[i] += 1;
          sound.level(Math.min(board.dots[i], 3));
        } else if (event.type === "rightclick" && board.dots[i] > 0) {
          board.dots[i] -= 1;
          if (board.dots[i] === 0) board.owners[i] = EMPTY;
        }
        view.resync(game);
      }
    }
  } finally {
    view.overlay = null;
    view.obstacleEntry = false;
    view.statsButton = true;
    view.renderer.selectedId = null;
    view.status = null;
  }
}

/**
 * Plays a local game from the edited position. On Pause (or Exit / Esc) the position as it stands goes back to the
 * editor; when the game ends, the position from when Play was pressed does.
 */
async function play(view, state) {
  const setup = state.game.board;
  const saved = {
    owners: setup.owners.slice(),
    dots: setup.dots.slice(),
    placed: state.placed.slice(),
    stats: state.stats.slice(),
    turn: state.turn,
    items: state.game.items?.slice() ?? null,
    inventory: state.game.inventory.map((held) => held.slice()),
  };
  const game = new Game(state.game.players, setup.size, setup.cols);
  if (setup.blocked) game.board.setBlocked(setup.blockedIndices());
  game.board.owners.set(setup.owners);
  game.board.dots.set(setup.dots);
  // anyone who has had a turn or has tiles adds dots; anyone else places a fresh tile on their first turn
  game.players.forEach((p, i) => (game.placed[i] = state.placed[i] || game.board.tileCount(p.id) > 0 ? 1 : 0));
  game.currentIndex = game.indexOf(state.selected);
  game.stats = state.stats.slice();
  game.turn = state.turn;
  game.items = state.game.items?.slice() ?? null; // powerups lying on the board
  game.inventory = state.game.inventory.map((held) => held.slice()); // powerups held, kept on the editor's game
  game.chances = turnChances(state.mode, newSeed());

  const keepPosition = () => {
    setup.owners.set(game.board.owners);
    setup.dots.set(game.board.dots);
    state.placed.set(game.placed);
    state.stats = game.stats;
    state.turn = game.turn;
    if (game.items) state.game.items.set(game.items);
    state.game.inventory = game.inventory.map((held) => held.slice());
    if (!game.isOver()) state.selected = state.tool = game.currentPlayer.id;
  };

  view.resultHint = "click to go back to editing";
  try {
    view.start(game);
    view.overlay = buttonOverlay([
      {
        label: "Pause",
        rect: PLAY_RECT,
        primary: true,
        onClick: () => {
          throw new PauseGame();
        },
      },
    ]);
    if (game.board.resolveExplosions(null) > 0) {
      const phases = buildMovePhases(game.board.lastFrames, null, null, false, setup.cols, game.board.blocked);
      view.animator.play(speedUpLongChains(phases));
      while (view.animator.busy()) await view.tick(game);
    }
    game.updateEliminations(); // a player paused out of the game, or knocked out by those bursts
    if (!game.isOver() && game.out[game.currentIndex]) game.moveToNextAlive();
    await playGame(game, view);
    view.overlay = null;
    await view.showResult(game);
    setup.owners.set(saved.owners);
    setup.dots.set(saved.dots);
    state.placed.set(saved.placed);
    state.stats = saved.stats;
    state.turn = saved.turn;
    if (saved.items) state.game.items.set(saved.items);
    state.game.inventory = saved.inventory;
  } catch (error) {
    if (!(error instanceof PauseGame || error instanceof LeaveGame)) throw error;
    keepPosition();
  } finally {
    view.overlay = null;
    view.resultHint = "click to play again";
  }
}
