/**
 * The Stats panel, drawn left of the board while a game goes on (the Stats button toggles it; the screen makes room
 * for it, see Screen.setLeftPanel): total orbs over the rounds, for everyone together and for each player.
 * The data is game.stats (a sample before the first move and one after every turn). The x axis is rounds (one turn
 * per player), the y axis orbs (dots), not tiles. Hovering a chart shows a crosshair and the values at that turn.
 * Each player's line is solid in their colour, with their name and count at its end and in the legend.
 */
import { drawText, fillCircle, fillRoundRect, strokeRoundRect, textWidth } from "./screen.js";
import * as theme from "./theme.js";

/** Logical pixels the panel takes left of the game window. */
export const STATS_PANEL_WIDTH = 380;

// The panel, in game-window coordinates (so it sits at negative x).
const PANEL = { x: -STATS_PANEL_WIDTH + 12, y: 12, w: STATS_PANEL_WIDTH - 20, h: theme.HEIGHT - 24 };
const PLOT_LEFT = PANEL.x + 48;
const PLOT_RIGHT = PANEL.x + PANEL.w - 84; // room for the end labels
const TOTAL_PLOT = { top: 96, bottom: 236 };
const PLAYER_PLOT = { top: 354, bottom: 548 };

const fonts = {
  title: theme.font(22, true),
  heading: theme.font(15, true),
  label: theme.font(12),
  value: theme.font(12, true),
};

/** A tidy step (1, 2 or 5 times a power of ten) at least `raw`. */
function niceStep(raw) {
  const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  for (const m of [1, 2, 5, 10]) if (m * power >= raw) return m * power;
  return 10 * power;
}

function alignedText(ctx, text, f, colour, x, y, align) {
  ctx.font = f.css;
  ctx.fillStyle = colour;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}

/** Draws the panel. mouse: { x, y } in game-window coordinates, for the hover readout. */
export function drawStats(ctx, game, mouse) {
  fillRoundRect(ctx, PANEL, theme.BUTTON_RADIUS, theme.BACKGROUND);
  strokeRoundRect(ctx, PANEL, theme.BUTTON_RADIUS, theme.TILE, 2);
  alignedText(ctx, "Stats", fonts.title, theme.TEXT, PLOT_LEFT - 30, PANEL.y + 28, "left");

  const samples = game.stats ?? [];
  const rounds = samples.map((s) => game.roundOf(s.turn));
  const totals = samples.map((s) => s.totals.reduce((a, b) => a + b, 0));
  const xMin = rounds.length ? rounds[0] : 0;
  const xMax = Math.max(xMin + 1, rounds.length ? rounds[rounds.length - 1] : 1);
  const xOf = (round) => PLOT_LEFT + ((round - xMin) / (xMax - xMin)) * (PLOT_RIGHT - PLOT_LEFT);

  // hover: the sample nearest the mouse, when it is over either chart
  let hovered = -1;
  const overPlot = (plot) => mouse.x >= PLOT_LEFT - 6 && mouse.x <= PLOT_RIGHT + 6 && mouse.y >= plot.top - 6 &&
    mouse.y <= plot.bottom + 6;
  if (samples.length > 1 && (overPlot(TOTAL_PLOT) || overPlot(PLAYER_PLOT))) {
    let best = Infinity;
    rounds.forEach((r, i) => {
      const d = Math.abs(xOf(r) - mouse.x);
      if (d < best) [best, hovered] = [d, i];
    });
  }

  alignedText(ctx, "Total orbs, all players", fonts.heading, theme.TEXT, PLOT_LEFT - 30, TOTAL_PLOT.top - 24, "left");
  drawChart(ctx, TOTAL_PLOT, rounds, [{ values: totals, colour: theme.TEXT, label: "Total" }], xOf, xMin,
    xMax, hovered, false);

  alignedText(ctx, "Orbs per player", fonts.heading, theme.TEXT, PLOT_LEFT - 30, PLAYER_PLOT.top - 62, "left");
  drawLegend(ctx, game.players, PLAYER_PLOT.top - 36);
  const playerSeries = game.players.map((p, i) => ({
    values: samples.map((s) => s.totals[i]),
    colour: theme.PLAYER_COLOURS[p.id],
    label: p.name,
  }));
  drawChart(ctx, PLAYER_PLOT, rounds, playerSeries, xOf, xMin, xMax, hovered, true);
  drawText(ctx, "Round", fonts.label, theme.MUTED_TEXT, (PLOT_LEFT + PLOT_RIGHT) / 2, PLAYER_PLOT.bottom + 32);

  if (hovered >= 0) drawReadout(ctx, game, samples[hovered], rounds[hovered], totals[hovered], mouse);
}

/** Legend for the per-player chart: a line sample in each colour and the name, wrapping onto a second row if needed. */
function drawLegend(ctx, players, y) {
  let x = PLOT_LEFT - 30;
  for (const p of players) {
    const w = 24 + 6 + textWidth(ctx, p.name, fonts.label);
    if (x + w > PANEL.x + PANEL.w - 12) {
      x = PLOT_LEFT - 30;
      y += 18;
    }
    ctx.save();
    ctx.strokeStyle = theme.PLAYER_COLOURS[p.id];
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 24, y);
    ctx.stroke();
    ctx.restore();
    alignedText(ctx, p.name, fonts.label, theme.TEXT, x + 30, y, "left");
    x += w + 14;
  }
}

function drawChart(ctx, plot, rounds, series, xOf, xMin, xMax, hovered, endLabels) {
  const height = plot.bottom - plot.top;
  const maxValue = Math.max(4, ...series.flatMap((s) => s.values));
  const yStep = niceStep(maxValue / 4);
  const yMax = Math.ceil(maxValue / yStep) * yStep;
  const yOf = (v) => plot.bottom - (v / yMax) * height;

  // recessive grid and axes
  ctx.save();
  ctx.lineWidth = 1;
  for (let v = 0; v <= yMax + 1e-9; v += yStep) {
    const y = Math.round(yOf(v)) + 0.5;
    ctx.strokeStyle = v === 0 ? theme.MUTED_TEXT : theme.TILE;
    ctx.beginPath();
    ctx.moveTo(PLOT_LEFT, y);
    ctx.lineTo(PLOT_RIGHT, y);
    ctx.stroke();
    alignedText(ctx, String(v), fonts.label, theme.MUTED_TEXT, PLOT_LEFT - 8, y, "right");
  }
  const xStep = Math.max(1, niceStep((xMax - xMin) / 5));
  for (let r = Math.ceil(xMin / xStep) * xStep; r <= xMax + 1e-9; r += xStep) {
    drawText(ctx, String(Math.round(r)), fonts.label, theme.MUTED_TEXT, xOf(r), plot.bottom + 14);
  }
  ctx.restore();

  if (rounds.length < 2) {
    drawText(ctx, "Fills in as the game goes", fonts.label, theme.MUTED_TEXT, (PLOT_LEFT + PLOT_RIGHT) / 2,
      plot.top + height / 2);
    return;
  }

  if (hovered >= 0) {
    ctx.save();
    ctx.strokeStyle = theme.MUTED_TEXT;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    const x = Math.round(xOf(rounds[hovered])) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, plot.top);
    ctx.lineTo(x, plot.bottom);
    ctx.stroke();
    ctx.restore();
  }

  for (const s of series) {
    ctx.save();
    ctx.beginPath();
    s.values.forEach((v, i) => (i ? ctx.lineTo(xOf(rounds[i]), yOf(v)) : ctx.moveTo(xOf(rounds[i]), yOf(v))));
    ctx.strokeStyle = s.colour;
    ctx.lineWidth = series.length > 1 ? 2.5 : 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
    ctx.restore();
    if (hovered >= 0) {
      const x = xOf(rounds[hovered]);
      const y = yOf(s.values[hovered]);
      fillCircle(ctx, x, y, 6, theme.BACKGROUND); // surface ring
      fillCircle(ctx, x, y, 4, s.colour);
    }
  }

  // end labels: name and latest value right of each line, nudged apart so they don't overlap
  const last = rounds.length - 1;
  const labels = series.map((s) => ({ s, y: yOf(s.values[last]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < labels.length; i++) labels[i].y = Math.max(labels[i].y, labels[i - 1].y + 15);
  const overflow = labels.length ? labels[labels.length - 1].y - (plot.bottom + 4) : 0;
  if (overflow > 0) for (const l of labels) l.y -= overflow;
  for (const { s, y } of labels) {
    const text = endLabels ? `${s.label} ${s.values[last]}` : String(s.values[last]);
    fillCircle(ctx, PLOT_RIGHT + 9, y, 4, s.colour);
    alignedText(ctx, text, fonts.value, theme.TEXT, PLOT_RIGHT + 16, y, "left");
  }
}

/** The values at the hovered turn, in a box beside the mouse (kept inside the panel). */
function drawReadout(ctx, game, sample, round, total, mouse) {
  const lines = [
    { text: `Round ${round.toFixed(round % 1 ? 1 : 0)}`, colour: null, bold: true },
    { text: `Total ${total}`, colour: theme.TEXT, bold: false },
    ...game.players.map((p, i) => ({ text: `${p.name} ${sample.totals[i]}`, colour: theme.PLAYER_COLOURS[p.id] })),
  ];
  const lineH = 17;
  const pad = 9;
  const w = Math.max(...lines.map((l) => textWidth(ctx, l.text, fonts.value))) + 2 * pad + 14;
  const h = lines.length * lineH + 2 * pad;
  let x = mouse.x + 14;
  if (x + w > PANEL.x + PANEL.w - 6) x = mouse.x - 14 - w;
  const y = Math.min(Math.max(PANEL.y + 6, mouse.y - h / 2), PANEL.y + PANEL.h - 6 - h);
  const box = { x, y, w, h };
  fillRoundRect(ctx, box, theme.BUTTON_RADIUS, theme.BACKGROUND);
  strokeRoundRect(ctx, box, theme.BUTTON_RADIUS, theme.TEXT, 1.5);
  lines.forEach((l, i) => {
    const ly = y + pad + lineH * (i + 0.5);
    if (l.colour) fillCircle(ctx, x + pad + 4, ly, 4, l.colour);
    alignedText(ctx, l.text, l.bold ? fonts.value : fonts.label, theme.TEXT, x + pad + 14, ly, "left");
  });
}
