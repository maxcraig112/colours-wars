/**
 * Game sounds, synthesised with the Web Audio API (no audio files).
 *   place():      a new tile lands (it starts with 3 dots, so it plays level 3)
 *   level(dots):  a dot was added; 1, 2, 3 dots climb an arpeggio (4 is a burst)
 *   pop(combo):   a burst wave: a chord that climbs one scale step and gains a voice with each further wave in a turn
 *   fuse(secs):   a lit fuse flashing: quickening beeps that climb, over a hiss
 *   boom(count):  a fuse bursting: a deep thump and a rumble
 *   decay():      a 1 fading away: a soft falling note and a breath of noise
 *   powerupAppear(), powerupTake(): a powerup turns up / is taken; skip(): a turn is skipped; vanish(): a tile goes
 *   victory():    you won
 *   defeat():     you lost
 *   tick():       the last seconds of your turn
 *   menuMusic(on): the menus' music, a soft loop in the game's key (see below); it fades in and out
 * Browsers only allow audio after the user has interacted, so unlock() runs on the first click or key press.
 * The mute setting is remembered in this browser.
 */
const MUTE_KEY = "colour-wars-muted";

let context = null;
let master = null;
let muted = loadMuted();

function loadMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Creates or resumes the audio context. Called once at load (browsers allow sound straight away on sites the
 * person uses a lot) and again on every click, tap or key press until it is running. Music that is wanted starts
 * the moment it can.
 */
export function unlock() {
  try {
    if (!context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      context = new AudioContext();
      master = context.createGain();
      master.gain.value = 0.5;
      master.connect(context.destination);
      context.addEventListener?.("statechange", () => menuMusic(musicWanted));
    }
    if (context.state === "suspended") context.resume().then(() => menuMusic(musicWanted), () => {});
    else menuMusic(musicWanted);
  } catch {
    context = null; // no audio on this device
  }
}

/** Tries to start audio now, and again on the first interaction anywhere on the page if the browser said no. */
export function unlockWhenAllowed() {
  unlock();
  const retry = () => {
    unlock();
    if (context?.state === "running") {
      for (const type of GESTURES) window.removeEventListener(type, retry, true);
    }
  };
  for (const type of GESTURES) window.addEventListener(type, retry, true);
}

const GESTURES = ["pointerdown", "pointerup", "keydown", "touchend", "click"];

export function isMuted() {
  return muted;
}

export function toggleMuted() {
  muted = !muted;
  try {
    localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // storage unavailable: the setting lasts for this visit
  }
  return muted;
}

function ready() {
  return !muted && context && context.state === "running";
}

/** One enveloped oscillator note, optionally sliding to another pitch. */
function note(freq, { type = "sine", start = 0, duration = 0.12, volume = 0.3, slideTo = null, attack = 0.005 } = {}) {
  const t0 = context.currentTime + start;
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + duration);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(master);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

/** A short filtered noise burst: the "air" of a pop. */
function noise(freq, { duration = 0.08, volume = 0.18, start = 0, type = "bandpass", q = 1.2 } = {}) {
  const t0 = context.currentTime + start;
  const length = Math.ceil(context.sampleRate * duration);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
  const source = context.createBufferSource();
  source.buffer = buffer;
  const filter = context.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  const gain = context.createGain();
  gain.gain.value = volume;
  source.connect(filter).connect(gain).connect(master);
  source.start(t0);
}

// Pitches come from C major: levels 1-2-3 climb an arpeggio (C, E, G), and each pop is a chord built in the scale.
const C5 = 523.25;
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MAX_POP_DEGREE = 7; // after an octave of climbing the chords stay put (but keep getting fuller)
const MAX_VOICES = 7;

/** The frequency of a C major scale degree counted from C5 (0 = C5, 2 = E5, 7 = C6, -7 = C4). */
function degree(d) {
  const octave = Math.floor(d / 7);
  return C5 * 2 ** ((12 * octave + MAJOR[((d % 7) + 7) % 7]) / 12);
}

/** A plucked voice: a quick attack and a short ringing decay, slightly detuned for warmth. */
function pluck(freq, { start = 0, duration = 0.32, volume = 0.2 } = {}) {
  note(freq, { type: "triangle", start, duration, volume, attack: 0.004 });
  note(freq * 1.003, { type: "sine", start, duration: duration * 0.8, volume: volume * 0.5, attack: 0.004 });
}

/** A dot added (or a tile placed, which starts at 3): 1, 2 and 3 dots climb C, E, G. */
export function level(dots) {
  if (!ready()) return;
  const d = [0, 0, 2, 4][Math.min(Math.max(dots, 1), 3)];
  pluck(degree(d), { duration: 0.18, volume: 0.24 });
}

export function place() {
  if (!ready()) return;
  level(3);
  note(196, { type: "sine", duration: 0.12, volume: 0.16, slideTo: 110 }); // a soft thump under it
}

/**
 * Scale degrees of the chord for the nth pop in a turn (combo 0 = first). The root climbs one scale step per pop
 * and every pop adds a voice: triad, then a bass note, a 7th, the octave, a 9th, a lower bass, the 10th.
 */
export function chordDegrees(combo) {
  const root = Math.min(combo, MAX_POP_DEGREE);
  const extra = [root - 7, root + 6, root + 7, root + 8, root - 14, root + 9];
  const voices = Math.min(3 + combo, MAX_VOICES);
  return [root, root + 2, root + 4, ...extra].slice(0, voices);
}

/** A burst wave: a chord that climbs and grows with each further wave in the same turn. count: cells bursting. */
export function pop(combo, count = 1) {
  if (!ready()) return;
  const degrees = chordDegrees(combo);
  const volume = Math.min(0.5, 0.34 + 0.02 * (count - 1)) / Math.sqrt(degrees.length);
  degrees.forEach((d, i) => pluck(degree(d), { start: i * 0.008, duration: 0.42, volume }));
  noise(degree(degrees[0]) * 3, { duration: 0.05, volume: 0.1 + 0.02 * Math.min(count, 6) }); // the pop's click
}

/** A lit fuse: a beep on each white blink (times from fuseFlashTimes, over `duration` seconds), climbing, plus a hiss. */
export function fuse(duration, times = [1, 3, 5, 7, 9].map((n) => Math.sqrt(n / 10))) {
  if (!ready()) return;
  times.forEach((t, i) => {
    note(880 * 2 ** (i / 6), { type: "square", start: t * duration, duration: 0.06, volume: 0.07 });
  });
  for (let s = 0; s < duration; s += 0.08) noise(5200, { start: s, duration: 0.09, volume: 0.03 + 0.05 * (s / duration) });
}

/** A fuse bursting: a low thump that drops away, a rumble of low noise, and a crack on top. count: fuses at once. */
export function boom(count = 1) {
  if (!ready()) return;
  const loud = Math.min(1, 0.75 + 0.1 * (count - 1));
  note(150, { type: "sine", duration: 0.55, volume: 0.5 * loud, slideTo: 38, attack: 0.004 });
  note(90, { type: "triangle", duration: 0.4, volume: 0.25 * loud, slideTo: 30, attack: 0.004 });
  noise(500, { duration: 0.5, volume: 0.6 * loud, type: "lowpass", q: 0.7 });
  noise(2400, { duration: 0.07, volume: 0.25 * loud }); // the crack
}

/** A 1 fading away: a soft note sliding down, and a quiet breath of noise. */
export function decay() {
  if (!ready()) return;
  note(degree(4), { type: "sine", start: 0.12, duration: 0.45, volume: 0.16, slideTo: degree(-5), attack: 0.03 });
  note(degree(4) * 1.5, { type: "triangle", start: 0.12, duration: 0.3, volume: 0.05, slideTo: degree(-3) });
  noise(900, { start: 0.12, duration: 0.4, volume: 0.06, type: "lowpass", q: 0.5 });
}

/** A powerup turns up: a soft two-note chime. */
export function powerupAppear() {
  if (!ready()) return;
  pluck(degree(9), { duration: 0.3, volume: 0.12 });
  pluck(degree(11), { start: 0.09, duration: 0.4, volume: 0.1 });
}

/** A powerup is taken: a quick sparkle running up. */
export function powerupTake() {
  if (!ready()) return;
  [7, 9, 11, 14].forEach((d, i) => pluck(degree(d), { start: i * 0.05, duration: 0.25, volume: 0.13 }));
  noise(7000, { start: 0.12, duration: 0.12, volume: 0.05 });
}

/** A powerup is used: a bright rising slide with a chord on top. */
export function powerupUse() {
  if (!ready()) return;
  note(degree(0), { type: "triangle", duration: 0.22, volume: 0.12, slideTo: degree(7) });
  for (const d of [7, 11, 14]) pluck(degree(d), { start: 0.16, duration: 0.4, volume: 0.07 });
}

/** A turn is skipped: two falling notes. */
export function skip() {
  if (!ready()) return;
  note(degree(4), { type: "triangle", duration: 0.14, volume: 0.16 });
  note(degree(0), { type: "triangle", start: 0.13, duration: 0.24, volume: 0.16, slideTo: degree(-1) });
}

/** A tile vanishes: an airy whoosh that rises and is gone. */
export function vanish() {
  if (!ready()) return;
  noise(1800, { duration: 0.35, volume: 0.12, q: 0.8 });
  note(degree(2), { duration: 0.35, volume: 0.08, slideTo: degree(14), attack: 0.02 });
}

/** You won: a quick C major scale up an octave, landing on a full chord. */
export function victory() {
  if (!ready()) return;
  const start = 0.3; // let the last pop ring first
  const step = 0.075;
  for (let d = 0; d <= 7; d++) pluck(degree(d), { start: start + d * step, duration: 0.2, volume: 0.2 });
  const end = start + 8 * step;
  for (const d of [-7, 0, 4, 7, 9, 11, 14]) pluck(degree(d), { start: end, duration: 1.1, volume: 0.11 });
}

/** You lost: a slower, softer scale down an octave, settling on a low minor chord. */
export function defeat() {
  if (!ready()) return;
  const start = 0.3;
  const step = 0.11;
  const minor = [7, 6, 5, 4, 3, 2, 1, 0].map((d) => degree(d) * (d === 2 || d === 5 || d === 6 ? 2 ** (-1 / 12) : 1));
  minor.forEach((freq, i) => pluck(freq, { start: start + i * step, duration: 0.24, volume: 0.15 }));
  const end = start + 8 * step;
  for (const freq of [degree(-7), degree(0), degree(2) * 2 ** (-1 / 12), degree(4)]) {
    pluck(freq, { start: end, duration: 1.2, volume: 0.09 });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Menu music: an eight-bar loop in C major (C, Am, F, G, two bars each) made of the same plucked tones as the game:
// a soft pad under each chord, a quiet bass, a rolling arpeggio, and every other time round a little bell melody.

const MUSIC_BEAT = 60 / 88; // seconds
const LOOKAHEAD = 0.4; // seconds of music scheduled ahead of the audio clock
const CHORDS = [
  [0, 2, 4], // C
  [-2, 0, 2], // Am
  [-4, -2, 0], // F
  [-3, -1, 1], // G
];
const ARPEGGIO = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 2, 1]; // chord tone per eighth (3 = the octave)
// [beat within the loop, scale degree, length in beats]
const MELODY = [
  [0, 4, 2], [2, 2, 1], [3, 4, 1], [4, 7, 3],
  [8, 5, 2], [10, 4, 1], [11, 2, 1], [12, 0, 3],
  [16, 3, 2], [18, 2, 1], [19, 3, 1], [20, 5, 3],
  [24, 4, 2], [26, 6, 1], [27, 4, 1], [28, 1, 4],
];
const EIGHTHS_PER_CHORD = 16;
const EIGHTHS_PER_LOOP = EIGHTHS_PER_CHORD * CHORDS.length;

let music = null; // { gain, timer, eighth, nextTime } while playing
let musicWanted = false; // the last menuMusic(on): a menu is on screen
const MUSIC_VOLUME = 1; // the music's fader, over the master volume

/** One tone of the music at audio time t, through the music's own fader. */
function musicTone(freq, t, { type = "sine", duration = 0.3, volume = 0.05, attack = 0.01 } = {}) {
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(gain).connect(music.gain);
  osc.start(t);
  osc.stop(t + duration + 0.05);
}

function playEighth(eighth, t) {
  const inLoop = eighth % EIGHTHS_PER_LOOP;
  const loop = Math.floor(eighth / EIGHTHS_PER_LOOP);
  const chord = CHORDS[Math.floor(inLoop / EIGHTHS_PER_CHORD)];
  const step = inLoop % EIGHTHS_PER_CHORD;
  const beat = MUSIC_BEAT;
  if (step === 0) {
    for (const d of chord) {
      musicTone(degree(d - 7), t, { duration: beat * 8.5, volume: 0.03, attack: 1.2 }); // pad
      musicTone(degree(d - 7) * 1.004, t, { type: "triangle", duration: beat * 8, volume: 0.012, attack: 1.4 });
    }
  }
  if (step % 8 === 0 || step % 8 === 6) {
    musicTone(degree(chord[0] - 14), t, { duration: beat * 1.6, volume: 0.09, attack: 0.02 }); // bass
  }
  const tones = [...chord, chord[0] + 7];
  if (!(loop % 4 === 0 && loop > 0 && inLoop < EIGHTHS_PER_CHORD && step % 2 === 1)) {
    // the arpeggio (sparser for the first bars of every fourth loop, for a breath; the very first plays in full)
    const freq = degree(tones[ARPEGGIO[step]]);
    musicTone(freq, t, { type: "triangle", duration: 0.32, volume: 0.035, attack: 0.004 });
    musicTone(freq * 1.003, t, { duration: 0.26, volume: 0.018, attack: 0.004 });
  }
  if (loop % 2 === 1 && inLoop % 2 === 0) {
    for (const [at, d, length] of MELODY) {
      if (at * 2 !== inLoop) continue;
      musicTone(degree(d + 7), t, { duration: beat * length * 0.95 + 0.3, volume: 0.03, attack: 0.006 }); // bell
      musicTone(degree(d + 14), t, { duration: beat * 0.8, volume: 0.008, attack: 0.004 }); // its shimmer
    }
  }
}

function scheduleMusic() {
  if (!music || !context) return;
  while (music.nextTime < context.currentTime + LOOKAHEAD) {
    playEighth(music.eighth, music.nextTime);
    music.eighth += 1;
    music.nextTime += MUSIC_BEAT / 2;
  }
}

/**
 * Turns the menu music on or off; call it every frame (it only acts on a change). It stays off while muted, while
 * the page is hidden, and until the browser allows audio (the first click or key press).
 */
export function menuMusic(on) {
  musicWanted = on;
  const want = on && ready() && !document.hidden;
  if (want && !music) {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(MUSIC_VOLUME, context.currentTime + 0.3);
    gain.connect(master);
    music = { gain, eighth: 0, nextTime: context.currentTime + 0.02, timer: null };
    music.timer = setInterval(scheduleMusic, 100);
    scheduleMusic();
  } else if (!want && music) {
    const { gain, timer } = music;
    music = null;
    clearInterval(timer);
    if (context) {
      const now = context.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
      setTimeout(() => gain.disconnect(), 1200);
    }
  }
}

export function tick(urgent = false) {
  if (!ready()) return;
  note(urgent ? 1318.5 : 987.77, { type: "square", duration: 0.05, volume: 0.06 });
}
