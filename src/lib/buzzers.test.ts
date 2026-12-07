import assert from "node:assert/strict";
import test from "node:test";
import { createBuzzerPlay, midiAt, updateBuzzers } from "./buzzers.ts";

function at(x: number, y: number) {
  const points = Array.from({ length: 21 }, () => ({ x, y: y + 0.2 }));
  points[8] = { x, y };
  return { points };
}

function draw(play: ReturnType<typeof createBuzzerPlay>, cx: number, cy: number, r: number) {
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    updateBuzzers(play, [at(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r)], 1000, 1000, 0);
  }
}

test("drawing a circle makes a button, and the next circle is the next note", () => {
  const play = createBuzzerPlay();
  draw(play, 0.3, 0.5, 0.08);
  draw(play, 0.7, 0.5, 0.08);
  assert.equal(play.buttons.length, 2);
  assert.equal(midiAt(play.buttons, 0, 0), 48);
  assert.equal(midiAt(play.buttons, 1, 0), 49);
});

test("a circle drawn on the left stays the lower note", () => {
  const play = createBuzzerPlay();
  draw(play, 0.72, 0.45, 0.08);
  draw(play, 0.28, 0.55, 0.08);
  const left = play.buttons.findIndex((button) => button.x < 0.5);
  const right = play.buttons.findIndex((button) => button.x > 0.5);
  assert.equal(midiAt(play.buttons, left, 0), 48);
  assert.equal(midiAt(play.buttons, right, 12), 61);
});

test("tapping a button plays it once", () => {
  const play = createBuzzerPlay();
  play.buttons.push({ x: 0.4, y: 0.5, r: 70, vibe: 0 });
  const notes = updateBuzzers(play, [at(0.4, 0.5)], 1000, 1000, 0);
  assert.equal(notes.length, 1);
  assert.equal(notes[0]!.midi, 48);
  const again = updateBuzzers(play, [at(0.4, 0.5)], 1000, 1000, 0);
  assert.equal(again.length, 0);
});
