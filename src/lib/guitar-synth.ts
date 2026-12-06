/** Karplus-Strong pluck with a short body resonance. Cached per note. */

const cache = new Map<string, AudioBuffer>();

function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export type GuitarTone = "classical" | "electric";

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
  const loss = tone === "electric" ? 0.9984 - Math.min(0.004, freq / 40000) : 0.9935 - Math.min(0.01, freq / 9000);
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
      warm += 0.16 * (data[i]! - warm);
      data[i] = warm * gain;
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
  const electric = tone === "electric";
  space.delay.delayTime.setTargetAtTime(electric ? 0.12 : 0.22, now, 0.02);
  space.feedback.gain.setTargetAtTime(electric ? 0.32 : 0.15, now, 0.02);
  space.echo.gain.setTargetAtTime(electric ? 0.3 : 0.16, now, 0.02);
  space.wet.gain.setTargetAtTime(electric ? 0.12 : 0.28, now, 0.02);

  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const amp = ctx.createGain();
  const level = 0.5 + velocity * 0.38;
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.exponentialRampToValueAtTime(level, now + 0.004);
  amp.gain.exponentialRampToValueAtTime(level * (electric ? 0.62 : 0.35), now + 0.16);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + (electric ? 2.4 : 1.6));
  const color = ctx.createBiquadFilter();
  color.type = "lowpass";
  color.frequency.value = electric ? 5200 : 1800;
  src.connect(color);
  color.connect(amp);
  amp.connect(dest);
  amp.connect(space.input);
  src.start(now);
  src.stop(now + (electric ? 2.6 : 1.8));

  const pick = ctx.createOscillator();
  pick.type = electric ? "sawtooth" : "triangle";
  pick.frequency.setValueAtTime(midiToFreq(midi) * (electric ? 1 : 0.5), now);
  const pickGain = ctx.createGain();
  pickGain.gain.setValueAtTime(0.0001, now);
  pickGain.gain.exponentialRampToValueAtTime(electric ? 0.16 + velocity * 0.12 : 0.08, now + 0.003);
  pickGain.gain.exponentialRampToValueAtTime(0.0001, now + (electric ? 0.08 : 0.2));
  pick.connect(pickGain);
  pickGain.connect(dest);
  pick.start(now);
  pick.stop(now + 0.25);
}
