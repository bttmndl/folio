/** Original showcase riff. A driving rock phrase, not a copied song. */

export type DemoNote = { at: number; midi: number; velocity: number };

const PHRASE: DemoNote[] = [
  { at: 0, midi: 57, velocity: 0.92 },
  { at: 150, midi: 57, velocity: 0.5 },
  { at: 300, midi: 52, velocity: 0.86 },
  { at: 460, midi: 55, velocity: 0.7 },
  { at: 700, midi: 64, velocity: 0.96 },
  { at: 860, midi: 62, velocity: 0.58 },
  { at: 1020, midi: 59, velocity: 0.82 },
  { at: 1260, midi: 52, velocity: 0.9 },
  { at: 1580, midi: 57, velocity: 0.84 },
  { at: 1740, midi: 60, velocity: 0.68 },
  { at: 1900, midi: 64, velocity: 0.94 },
  { at: 2140, midi: 67, velocity: 0.74 },
  { at: 2380, midi: 64, velocity: 0.9 },
  { at: 2540, midi: 59, velocity: 0.62 },
  { at: 2700, midi: 55, velocity: 0.8 },
  { at: 3020, midi: 52, velocity: 1 },
];

export const DEMO_RIFF: DemoNote[] = [...PHRASE, ...PHRASE.map((note) => ({ ...note, at: note.at + 3360 }))];
