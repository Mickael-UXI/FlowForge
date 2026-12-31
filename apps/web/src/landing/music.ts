/**
 * Ambient music composed in code with the Web Audio API (adapted from the
 * site-bonito recipe). Nothing plays before a click.
 */
const TEMPO = 72;
const STEP_SECONDS = 60 / TEMPO / 4;
const STEPS_PER_BAR = 16;
const CHORD_STEPS = STEPS_PER_BAR * 2;
/** Am9, Fmaj7, Cmaj7, G6 as MIDI notes. */
const CHORDS = [
  [57, 60, 64, 67, 71],
  [53, 57, 60, 64],
  [48, 52, 55, 59],
  [55, 59, 62, 64],
];
const ARPEGGIO = new Map([
  [0, 0],
  [3, 2],
  [6, 1],
  [10, 3],
  [12, 2],
  [14, 1],
]);
const BELL_STEPS = [4, 10];
const SCHEDULE_EVERY_MS = 100;
const SCHEDULE_AHEAD_S = 0.35;
const MASTER_GAIN = 0.7;
const FADE_IN_S = 1.6;
const FADE_OUT_S = 0.5;

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export interface Ambient {
  play: () => Promise<void>;
  pause: () => void;
  dispose: () => void;
}

export function createAmbient(): Ambient {
  const context = new AudioContext();
  const master = context.createGain();
  master.gain.value = 0;
  master.connect(context.createDynamicsCompressor()).connect(context.destination);
  const echo = context.createGain();
  const delay = context.createDelay(2);
  delay.delayTime.value = STEP_SECONDS * 3;
  const feedback = context.createGain();
  feedback.gain.value = 0.34;
  echo.connect(delay);
  delay.connect(feedback).connect(delay);
  delay.connect(master);

  let step = 0;
  let nextAt = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let sleep: ReturnType<typeof setTimeout> | undefined;

  const envelope = (at: number, peak: number, attack: number, hold: number, release: number) => {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + attack);
    gain.gain.setValueAtTime(peak, at + attack + hold);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + hold + release);
    return gain;
  };
  const tone = (type: OscillatorType, frequency: number, at: number, until: number, detune = 0) => {
    const node = context.createOscillator();
    node.type = type;
    node.frequency.value = frequency;
    node.detune.value = detune;
    node.start(at);
    node.stop(until);
    node.onended = () => node.disconnect();
    return node;
  };
  const pad = (midi: number, at: number, seconds: number) => {
    const amp = envelope(at, 0.05, 1.4, seconds - 1.4, 2);
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(500, at);
    filter.frequency.linearRampToValueAtTime(1500, at + seconds / 2);
    filter.frequency.linearRampToValueAtTime(600, at + seconds + 2);
    for (const detune of [-7, 7]) tone('sawtooth', hz(midi), at, at + seconds + 2, detune).connect(filter);
    filter.connect(amp).connect(master);
  };
  const pluck = (midi: number, at: number, seconds: number, peak: number, type: OscillatorType) => {
    const amp = envelope(at, peak, 0.012, 0, seconds);
    tone(type, hz(midi), at, at + seconds + 0.1).connect(amp);
    amp.connect(master);
    amp.connect(echo);
  };
  const playStep = (at: number) => {
    const position = step % (CHORD_STEPS * CHORDS.length);
    const chord = CHORDS[Math.floor(position / CHORD_STEPS)]!;
    const inBar = position % STEPS_PER_BAR;
    const bar = Math.floor(position / STEPS_PER_BAR);
    if (position % CHORD_STEPS === 0) {
      const seconds = CHORD_STEPS * STEP_SECONDS;
      for (const midi of chord) pad(midi, at, seconds);
      const amp = envelope(at, 0.2, 0.4, seconds - 1, 0.9);
      tone('sine', hz(chord[0]! - 12), at, at + seconds + 0.4).connect(amp).connect(master);
    }
    const note = ARPEGGIO.get(inBar);
    if (note !== undefined) pluck(chord[note]! + 12, at, 0.5, 0.09, 'triangle');
    // A high answer every other bar keeps the loop from sounding mechanical.
    if (bar % 2 === 1 && BELL_STEPS.includes(inBar)) {
      pluck(chord[(bar + BELL_STEPS.indexOf(inBar)) % chord.length]! + 24, at, 2, 0.05, 'sine');
    }
  };
  const schedule = () => {
    while (nextAt < context.currentTime + SCHEDULE_AHEAD_S) {
      playStep(nextAt);
      step += 1;
      nextAt += STEP_SECONDS;
    }
  };
  const fade = (to: number, seconds: number) => {
    master.gain.cancelScheduledValues(context.currentTime);
    master.gain.setValueAtTime(master.gain.value, context.currentTime);
    master.gain.linearRampToValueAtTime(to, context.currentTime + seconds);
  };

  return {
    async play() {
      clearTimeout(sleep);
      await context.resume();
      step = 0;
      nextAt = context.currentTime + 0.05;
      fade(MASTER_GAIN, FADE_IN_S);
      clearInterval(timer);
      timer = setInterval(schedule, SCHEDULE_EVERY_MS);
      schedule();
    },
    pause() {
      clearInterval(timer);
      fade(0, FADE_OUT_S);
      sleep = setTimeout(() => void context.suspend(), FADE_OUT_S * 1000 + 100);
    },
    dispose() {
      clearInterval(timer);
      clearTimeout(sleep);
      void context.close();
    },
  };
}
