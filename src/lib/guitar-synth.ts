/** Karplus-Strong pluck with a short body resonance. Cached per note. */

const cache = new Map<string, AudioBuffer>();

function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export type GuitarTone = "classical" | "acoustic" | "electric";

const SHAPE = {
  classical: { loss: 0.9935, warm: 0.16, bright: 0 },
  acoustic: { loss: 0.9964, warm: 0.38, bright: 0.5 },
  electric: { loss: 0.9984, warm: 0, bright: 0 },
} as const;

function renderPluck(ctx: AudioContext, freq: number, tone: GuitarTone): AudioBuffer {
  const sr = ctx.sampleRate;
  const seconds = 2.6;
  const period = Math.max(8, Math.round(sr / freq));
  const len = Math.floor(sr * seconds);
  const buffer = ctx.createBuffer(1, len, sr);
  const data = buffer.getChannelData(0);
  const ring = new Float32Array(period);
  for (let i = 0; i < period; i++) ring[i] = Math.random() * 2 - 1;
  let idx = 0;
  let prev = 0;
  const shape = SHAPE[tone];
  const loss = shape.loss - (tone === "electric" ? Math.min(0.004, freq / 40000) : Math.min(0.01, freq / 9000));
  for (let i = 0; i < len; i++) {
    const y = (ring[idx]! + prev) * 0.5 * loss;
    prev = ring[idx]!;
    ring[idx] = y;
    data[i] = y;
    idx = (idx + 1) % period;
  }
  let peak = 0.0001;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(data[i]!));
  const gain = 0.9 / peak;
  if (tone === "electric") {
    for (let i = 0; i < len; i++) data[i] = Math.tanh(data[i]! * 2.4) * gain;
  } else {
    let warm = 0;
    for (let i = 0; i < len; i++) {
      const raw = data[i]!;
      warm += shape.warm * (raw - warm);
      data[i] = (warm * (1 - shape.bright) + raw * shape.bright) * gain;
    }
  }
  for (let i = 0; i < 80; i++) data[i] = data[i]! * (i / 80);
  return buffer;
}

type Room = {
  input: GainNode;
  delay: DelayNode;
  feedback: GainNode;
  echo: GainNode;
  wet: GainNode;
};

const rooms = new WeakMap<AudioContext, Room>();

function room(ctx: AudioContext, dest: AudioNode): Room {
  const existing = rooms.get(ctx);
  if (existing) return existing;
  const input = ctx.createGain();
  const delay = ctx.createDelay(0.6);
  delay.delayTime.value = 0.2;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.16;
  const tone = ctx.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 2600;
  const echo = ctx.createGain();
  echo.gain.value = 0.18;
  input.connect(delay);
  delay.connect(feedback);
  feedback.connect(tone);
  tone.connect(delay);
  delay.connect(echo);
  echo.connect(dest);

  const seconds = 1.3;
  const length = Math.floor(ctx.sampleRate * seconds);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2.2;
  }
  const reverb = ctx.createConvolver();
  reverb.buffer = impulse;
  const wet = ctx.createGain();
  wet.gain.value = 0.26;
  input.connect(reverb);
  reverb.connect(wet);
  wet.connect(dest);

  const made = { input, delay, feedback, echo, wet };
  rooms.set(ctx, made);
  return made;
}

export function playPluck(
  ctx: AudioContext,
  dest: AudioNode,
  midi: number,
  velocity: number,
  tone: GuitarTone = "classical",
) {
  const key = `${ctx.sampleRate}:${tone}:${midi}`;
  let buffer = cache.get(key);
  if (!buffer) {
    buffer = renderPluck(ctx, midiToFreq(midi), tone);
    cache.set(key, buffer);
  }
  const space = room(ctx, dest);
  const now = ctx.currentTime;
  const spaceOf = {
    classical: { delay: 0.22, feedback: 0.15, echo: 0.16, wet: 0.28, hold: 0.35, ring: 1.6, cutoff: 1800 },
    acoustic: { delay: 0.16, feedback: 0.18, echo: 0.2, wet: 0.22, hold: 0.5, ring: 2.05, cutoff: 3400 },
    electric: { delay: 0.12, feedback: 0.32, echo: 0.3, wet: 0.12, hold: 0.62, ring: 2.4, cutoff: 5200 },
  }[tone];
  space.delay.delayTime.setTargetAtTime(spaceOf.delay, now, 0.02);
  space.feedback.gain.setTargetAtTime(spaceOf.feedback, now, 0.02);
  space.echo.gain.setTargetAtTime(spaceOf.echo, now, 0.02);
  space.wet.gain.setTargetAtTime(spaceOf.wet, now, 0.02);

  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const amp = ctx.createGain();
  const level = 0.5 + velocity * 0.38;
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.exponentialRampToValueAtTime(level, now + 0.004);
  amp.gain.exponentialRampToValueAtTime(level * spaceOf.hold, now + 0.16);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + spaceOf.ring);
  const color = ctx.createBiquadFilter();
  color.type = "lowpass";
  color.frequency.value = spaceOf.cutoff;
  src.connect(color);
  color.connect(amp);
  amp.connect(dest);
  amp.connect(space.input);
  src.start(now);
  src.stop(now + spaceOf.ring + 0.2);

  const pick = ctx.createOscillator();
  pick.type = tone === "electric" ? "sawtooth" : "triangle";
  pick.frequency.setValueAtTime(midiToFreq(midi) * (tone === "classical" ? 0.5 : 1), now);
  const pickGain = ctx.createGain();
  const snap = tone === "acoustic" ? 0.2 : tone === "electric" ? 0.16 + velocity * 0.12 : 0.08;
  pickGain.gain.setValueAtTime(0.0001, now);
  pickGain.gain.exponentialRampToValueAtTime(snap, now + 0.003);
  pickGain.gain.exponentialRampToValueAtTime(0.0001, now + (tone === "classical" ? 0.2 : 0.07));
  pick.connect(pickGain);
  pickGain.connect(dest);
  if (tone === "acoustic") {
    const body = ctx.createOscillator();
    body.type = "sine";
    body.frequency.setValueAtTime(midiToFreq(midi) / 2, now);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.16 * velocity, now + 0.01);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    body.connect(bodyGain);
    bodyGain.connect(dest);
    body.start(now);
    body.stop(now + 0.3);
  }
  pick.start(now);
  pick.stop(now + 0.25);
}
