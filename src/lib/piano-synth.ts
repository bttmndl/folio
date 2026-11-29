/** Short hammered piano tone built from a few harmonics. */

const noise = new Map<number, AudioBuffer>();

function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  let buffer = noise.get(ctx.sampleRate);
  if (buffer) return buffer;
  const len = Math.floor(ctx.sampleRate * 0.05);
  buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  noise.set(ctx.sampleRate, buffer);
  return buffer;
}

const rooms = new WeakMap<AudioContext, GainNode>();

function room(ctx: AudioContext, dest: AudioNode): GainNode {
  const existing = rooms.get(ctx);
  if (existing) return existing;
  const input = ctx.createGain();
  const delay = ctx.createDelay(0.5);
  delay.delayTime.value = 0.16;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.2;
  const tone = ctx.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 2400;
  const echo = ctx.createGain();
  echo.gain.value = 0.22;
  input.connect(delay);
  delay.connect(feedback);
  feedback.connect(tone);
  tone.connect(delay);
  delay.connect(echo);
  echo.connect(dest);

  const seconds = 1.15;
  const length = Math.floor(ctx.sampleRate * seconds);
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2.6;
  }
  const reverb = ctx.createConvolver();
  reverb.buffer = impulse;
  const wet = ctx.createGain();
  wet.gain.value = 0.2;
  input.connect(reverb);
  reverb.connect(wet);
  wet.connect(dest);
  rooms.set(ctx, input);
  return input;
}

export function playPiano(ctx: AudioContext, dest: AudioNode, midi: number, velocity: number) {
  const t = ctx.currentTime;
  const freq = midiToFreq(midi);
  const master = ctx.createGain();
  const peak = 0.34 + velocity * 0.4;
  master.gain.setValueAtTime(0.0001, t);
  master.gain.exponentialRampToValueAtTime(peak, t + 0.006);
  master.gain.exponentialRampToValueAtTime(peak * 0.32, t + 0.22);
  master.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
  master.connect(dest);
  master.connect(room(ctx, dest));

  const partials = [1, 2, 3, 4];
  const levels = [1, 0.42, 0.16, 0.06];
  partials.forEach((n, i) => {
    const osc = ctx.createOscillator();
    osc.type = i === 0 ? "triangle" : "sine";
    osc.frequency.setValueAtTime(freq * n, t);
    const gain = ctx.createGain();
    gain.gain.value = levels[i]!;
    osc.connect(gain);
    gain.connect(master);
    osc.start(t);
    osc.stop(t + 1.55);
  });

  const hammer = ctx.createBufferSource();
  hammer.buffer = noiseBuffer(ctx);
  const hammerGain = ctx.createGain();
  hammerGain.gain.value = 0.18 * velocity;
  const filter = ctx.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = 1800;
  hammer.connect(filter);
  filter.connect(hammerGain);
  hammerGain.connect(dest);
  hammer.start(t);
  hammer.stop(t + 0.05);
}
