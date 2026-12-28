/** Menu screens. Each is an async function that returns the player's choice, or throws LeaveGame on Back / Esc. */
import { allEntries } from "./agents.js";
import { MAX_SIZE, MIN_SIZE } from "./constants.js";
import { SETTINGS, hasSetting, modeName, modeSettings, withSetting } from "./modes.js";
import * as protocol from "./protocol.js";
import { LeaveGame, centredRect, contains, fillRoundRect, strokeRoundRect } from "./screen.js";
import * as sound from "./sound.js";
import * as theme from "./theme.js";
import { TextBox } from "./ui.js";

const CENTRE_X = theme.CENTRE_X;

export const DEFAULT_BOARD_SIZE = 5;
export const DEFAULT_SEARCH_DEPTH = 3;
// Searches run in a Web Worker, so the page stays responsive even at the deepest setting.
export const MAX_SEARCH_DEPTH = 8;

export const sizeLabel = (size) => `${size} x ${size}`;

export function singleplayerSettings() {
  return { agentKey: "cell", depth: DEFAULT_SEARCH_DEPTH, opponents: 1, size: DEFAULT_BOARD_SIZE, mode: "classic" };
}

export function hostSettings() {
  return { size: DEFAULT_BOARD_SIZE, maxPlayers: 2, mode: "classic" };
}

export function localSettings() {
  return { size: DEFAULT_BOARD_SIZE, players: 2, mode: "classic" };
}

/** The last bot picked in the lobby, so the next Add bot starts from it. */
export function botChoice() {
  return { agentKey: "cell", depth: DEFAULT_SEARCH_DEPTH };
}

/** Returns "single", "multi" or "testing". `attract` (optional) draws the bots' game behind the menu. */
export async function mainMenu(ui, attract = null) {
  for (;;) {
    ui.begin({ backOnEscape: false });
    attract?.draw(ui.ctx, ui.screen.view);
    // music on / off (the same setting as the Sound button in games)
    if (ui.button(sound.isMuted() ? "Muted" : "Sound", [theme.WIDTH - 14 - 45, 26], 90, 32)) sound.toggleMuted();
    const title = ui.text("Colour Wars", ui.titleFont, theme.TEXT, [CENTRE_X, 190]);
    // a hidden way into Testing: click the C of the title
    const c = { x: title.x, y: title.y, w: ui.textWidth("C", ui.titleFont), h: title.h };
    if (ui.clicks.some((click) => contains(c, click.x, click.y))) return "testing";
    if (ui.button("Singleplayer", [CENTRE_X, 300], 260, 48, true, true)) return "single";
    if (ui.button("Multiplayer", [CENTRE_X, 364], 260, 48, true, true)) return "multi";
    await ui.end();
  }
}

export async function singleplayerSetup(ui, settings) {
  const entries = allEntries();
  let index = Math.max(0, entries.findIndex((e) => e.key === settings.agentKey));
  settings.depth = Math.min(settings.depth, MAX_SEARCH_DEPTH);
  for (;;) {
    ui.begin();
    ui.title("Singleplayer");
    ui.text("Opponent", ui.smallFont, theme.MUTED_TEXT, [CENTRE_X, 125]);
    index = ui.picker(entries.map((e) => e.displayName), index, 160);
    const entry = entries[index];
    ui.wrapped(entry.description, ui.smallFont, theme.MUTED_TEXT, CENTRE_X, 200, 400);
    settings.depth = ui.stepper("Search depth", settings.depth, 1, MAX_SEARCH_DEPTH, 258,
      entry.takesDepth ? String(settings.depth) : "-", entry.takesDepth);
    settings.opponents = ui.stepper("Opponents", settings.opponents, 1, protocol.MAX_PLAYERS - 1, 310);
    settings.size = ui.stepper("Grid size", settings.size, MIN_SIZE, MAX_SIZE, 362, sizeLabel(settings.size));
    const openSettings = settingsButton(ui, settings.mode, 414);
    if (ui.button("Back", [CENTRE_X - 120, 500], 200)) throw new LeaveGame();
    if (ui.button("Start", [CENTRE_X + 120, 500], 200, 48, true, true)) {
      settings.agentKey = entry.key;
      return settings;
    }
    await ui.end();
    if (openSettings) settings.mode = await settingsPopup(ui, settings.mode);
  }
}

/**
 * The game settings row: "Settings" and a button naming what is on. Returns true when the button is clicked; the
 * screen then opens settingsPopup after its frame.
 */
export function settingsButton(ui, mode, y, enabled = true) {
  ui.text("Settings", ui.bodyFont, enabled ? theme.TEXT : theme.DISABLED, [CENTRE_X - 130, y]);
  const width = 194;
  let label = modeName(mode);
  if (ui.textWidth(label, ui.buttonFont) > width - 24) label = `${modeSettings(mode).length} on`;
  return ui.button(label, [CENTRE_X + 125, y], width, 40, enabled);
}

/**
 * A popup over the current screen: the settings as a list of tick boxes (each described on hover) and Close.
 * Close, Esc or a click outside the panel closes it. Returns the mode as left.
 */
export async function settingsPopup(ui, mode) {
  const behind = ui.snapshot();
  const rowGap = 52;
  const panel = centredRect(CENTRE_X, theme.HEIGHT / 2, 360, 150 + SETTINGS.length * rowGap);
  for (;;) {
    try {
      ui.begin();
    } catch (error) {
      if (error instanceof LeaveGame) return mode; // Esc
      throw error;
    }
    ui.backdrop(behind);
    fillRoundRect(ui.ctx, panel, theme.BUTTON_RADIUS, theme.BACKGROUND);
    strokeRoundRect(ui.ctx, panel, theme.BUTTON_RADIUS, theme.TEXT, 2);
    ui.text("Settings", ui.headingFont, theme.TEXT, [CENTRE_X, panel.y + 40]);
    SETTINGS.forEach((setting, i) => {
      const y = panel.y + 96 + i * rowGap;
      const on = ui.checkbox(setting.name, hasSetting(mode, setting.key), [panel.x + 48, y], setting.description);
      mode = withSetting(mode, setting.key, on);
    });
    const closed = ui.button("Close", [CENTRE_X, panel.y + panel.h - 42], 180, 44, true, true);
    const outside = ui.clicks.some((c) => !contains(panel, c.x, c.y));
    if (closed || outside) return mode;
    await ui.end();
  }
}

/** Returns "local" (everyone on this device) or "online". */
export async function multiplayerMenu(ui) {
  for (;;) {
    ui.begin();
    ui.title("Multiplayer", 150);
    if (ui.button("Local play", [CENTRE_X, 270], 260, 48, true, true)) return "local";
    if (ui.button("Online play", [CENTRE_X, 334], 260, 48, true, true)) return "online";
    ui.text("Local play passes one device between players", ui.smallFont, theme.MUTED_TEXT, [CENTRE_X, 400]);
    if (ui.button("Back", [CENTRE_X, 470], 200)) throw new LeaveGame();
    await ui.end();
  }
}

export async function localSetup(ui, settings) {
  for (;;) {
    ui.begin();
    ui.title("Local play");
    settings.players = ui.stepper("Players", settings.players, protocol.MIN_PLAYERS, protocol.MAX_PLAYERS, 200);
    settings.size = ui.stepper("Grid size", settings.size, MIN_SIZE, MAX_SIZE, 270, sizeLabel(settings.size));
    const openSettings = settingsButton(ui, settings.mode, 340);
    if (ui.button("Back", [CENTRE_X - 120, 500], 200)) throw new LeaveGame();
    if (ui.button("Start", [CENTRE_X + 120, 500], 200, 48, true, true)) return settings;
    await ui.end();
    if (openSettings) settings.mode = await settingsPopup(ui, settings.mode);
  }
}

export const TESTING_MIN_SIDE = 1;
export const TESTING_MAX_SIDE = 30;

/** Testing: set up a board by hand, then play it out. The grid is any rows x columns, typed in. */
export async function testingSetup(ui, settings) {
  const boxes = [
    new TextBox(2, { value: String(settings.rows) }),
    new TextBox(2, { value: String(settings.cols) }),
  ];
  let focused = 0;
  const side = (box) => (/^\d+$/.test(box.value) ? Number(box.value) : NaN);
  for (;;) {
    ui.begin({ keyboard: true });
    ui.title("Testing");
    settings.players = ui.stepper("Players", settings.players, protocol.MIN_PLAYERS, protocol.MAX_PLAYERS, 180);

    ui.text("Grid size", ui.bodyFont, theme.TEXT, [CENTRE_X - 130, 250]);
    const rects = [centredRect(CENTRE_X + 72, 250, 80, 44), centredRect(CENTRE_X + 178, 250, 80, 44)];
    rects.forEach((rect, i) => {
      if (ui.clicks.some((c) => contains(rect, c.x, c.y))) focused = i;
      if (contains(rect, ui.mouse.x, ui.mouse.y)) ui.hand = true;
    });
    const submitted = boxes[focused].handle(ui.events, "0123456789");
    rects.forEach((rect, i) => {
      strokeRoundRect(ui.ctx, rect, theme.BUTTON_RADIUS, i === focused ? theme.TEXT : theme.DISABLED, 2);
      const caret = i === focused && Math.floor(performance.now() / 530) % 2 === 0 ? "|" : "";
      ui.text(boxes[i].value + caret, ui.buttonFont, theme.TEXT, [rect.x + rect.w / 2, rect.y + rect.h / 2]);
    });
    ui.text("x", ui.buttonFont, theme.MUTED_TEXT, [CENTRE_X + 125, 250]);
    const [rows, cols] = boxes.map(side);
    const valid = [rows, cols].every((n) => n >= TESTING_MIN_SIDE && n <= TESTING_MAX_SIDE);
    ui.text(valid ? "rows x columns" : `each side ${TESTING_MIN_SIDE} to ${TESTING_MAX_SIDE}`, ui.smallFont,
      theme.MUTED_TEXT, [CENTRE_X + 125, 284]);

    const openSettings = settingsButton(ui, settings.mode, 330);
    ui.wrapped("Pick a colour under the board, click a tile to add a dot and right-click to take one away. " +
      "Pick Obstacle to block tiles. Play starts the game from there, with the picked colour moving first.",
    ui.smallFont, theme.MUTED_TEXT, CENTRE_X, 390, 460);
    if (ui.button("Back", [CENTRE_X - 120, 500], 200)) throw new LeaveGame();
    if (ui.button("Start", [CENTRE_X + 120, 500], 200, 48, valid, true) || (submitted && valid)) {
      settings.rows = rows;
      settings.cols = cols;
      return settings;
    }
    await ui.end();
    if (openSettings) settings.mode = await settingsPopup(ui, settings.mode);
  }
}

/** Returns "host" or "join". */
export async function onlineMenu(ui) {
  for (;;) {
    ui.begin();
    ui.title("Online play", 150);
    if (ui.button("Host a game", [CENTRE_X, 270], 260, 48, true, true)) return "host";
    if (ui.button("Join a game", [CENTRE_X, 334], 260, 48, true, true)) return "join";
    if (ui.button("Back", [CENTRE_X, 470], 200)) throw new LeaveGame();
    await ui.end();
  }
}

export async function hostSetup(ui, settings) {
  for (;;) {
    ui.begin();
    ui.title("Host a game");
    settings.size = ui.stepper("Grid size", settings.size, MIN_SIZE, MAX_SIZE, 200, sizeLabel(settings.size));
    settings.maxPlayers = ui.stepper("Players", settings.maxPlayers, protocol.MIN_PLAYERS, protocol.MAX_PLAYERS, 270);
    const openSettings = settingsButton(ui, settings.mode, 340);
    if (ui.button("Back", [CENTRE_X - 120, 500], 200)) throw new LeaveGame();
    if (ui.button("Create room", [CENTRE_X + 120, 500], 200, 48, true, true)) return settings;
    await ui.end();
    if (openSettings) settings.mode = await settingsPopup(ui, settings.mode);
  }
}

/** Picks the agent and depth for one bot seat, like the singleplayer opponent. Cancel / Esc throws LeaveGame. */
export async function botPicker(ui, choice, seatName) {
  const entries = allEntries();
  let index = Math.max(0, entries.findIndex((e) => e.key === choice.agentKey));
  choice.depth = Math.min(choice.depth, MAX_SEARCH_DEPTH);
  for (;;) {
    ui.begin();
    ui.title(`Add bot (${seatName})`);
    index = ui.picker(entries.map((e) => e.displayName), index, 180);
    const entry = entries[index];
    ui.wrapped(entry.description, ui.smallFont, theme.MUTED_TEXT, CENTRE_X, 220, 400);
    choice.depth = ui.stepper("Search depth", choice.depth, 1, MAX_SEARCH_DEPTH, 300,
      entry.takesDepth ? String(choice.depth) : "-", entry.takesDepth);
    if (ui.button("Cancel", [CENTRE_X - 120, 500], 200)) throw new LeaveGame();
    if (ui.button("Add bot", [CENTRE_X + 120, 500], 200, 48, true, true)) {
      choice.agentKey = entry.key;
      return choice;
    }
    await ui.end();
  }
}

/** Edits the player's display name. Returns the new name ("" for none), or throws LeaveGame on Cancel / Esc. */
export async function nameSetup(ui, current) {
  const box = new TextBox(protocol.MAX_NAME_LENGTH, { value: current, upper: false });
  for (;;) {
    ui.begin({ keyboard: true });
    ui.title("Your name");
    const submitted = box.handle(ui.events);
    const field = centredRect(CENTRE_X, 250, 380, 64);
    strokeRoundRect(ui.ctx, field, theme.BUTTON_RADIUS, theme.TEXT, 2);
    const caret = Math.floor(performance.now() / 530) % 2 === 0 ? "|" : " ";
    ui.text(box.value + caret, ui.headingFont, theme.TEXT, [CENTRE_X, 250]);
    ui.text("Shown to everyone in the room", ui.smallFont, theme.MUTED_TEXT, [CENTRE_X, 310]);
    if (ui.button("Cancel", [CENTRE_X - 120, 500], 200)) throw new LeaveGame();
    if (ui.button("Save", [CENTRE_X + 120, 500], 200, 48, true, true) || submitted) return protocol.cleanName(box.value);
    await ui.end();
  }
}

export async function joinSetup(ui) {
  const box = new TextBox(protocol.CODE_LENGTH);
  for (;;) {
    ui.begin({ keyboard: true });
    ui.title("Join a game");
    const submitted = box.handle(ui.events, protocol.CODE_ALPHABET);
    for (let i = 0; i < protocol.CODE_LENGTH; i++) {
      const x = CENTRE_X + (i - (protocol.CODE_LENGTH - 1) / 2) * 76;
      strokeRoundRect(ui.ctx, centredRect(x, 250, 64, 80), theme.BUTTON_RADIUS, theme.TEXT, 2);
      if (i < box.value.length) ui.text(box.value[i], ui.codeFont, theme.TEXT, [x, 250]);
    }
    ui.text("Type the room code", ui.smallFont, theme.MUTED_TEXT, [CENTRE_X, 320]);
    const ready = protocol.isValidCode(box.value);
    if (ui.button("Back", [CENTRE_X - 120, 500], 200)) throw new LeaveGame();
    if (ui.button("Join", [CENTRE_X + 120, 500], 200, 48, ready, true) || (submitted && ready)) return box.value;
    await ui.end();
  }
}
