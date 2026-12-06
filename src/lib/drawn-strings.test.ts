import assert from "node:assert/strict";
import test from "node:test";
import { createStringDraw, updateStrings } from "./drawn-strings.ts";

function pinch(x: number, y: number) {
  const points = Array.from({ length: 21 }, () => ({ x, y }));
  points[0] = { x, y: y + 0.12 };
  points[4] = { x, y };
  points[5] = { x: x + 0.02, y: y + 0.05 };
  points[8] = { x: x + 0.004, y };
  points[9] = { x, y: y + 0.08 };
  return { points };
}

test("a pinch on each hand holds a straight line into a string", () => {
  const play = createStringDraw();
  const hands = [pinch(0.2, 0.4), pinch(0.8, 0.6)];
  updateStrings(play, hands, 100, 1000, 1000);
  updateStrings(play, hands, 100, 1000, 1000);
  updateStrings(play, hands, 200, 1000, 1000);
  updateStrings(play, hands, 50, 1000, 1000);
  assert.equal(play.strings.length, 1);
  assert.equal(play.strings[0]!.midi, 40);
});

test("touching the drawn string plucks it", () => {
  const play = createStringDraw();
  play.strings.push({ a: { x: 0.2, y: 0.5 }, b: { x: 0.8, y: 0.5 }, midi: 40, vibe: 0, hot: false });
  const points = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.2 }));
  points[0] = { x: 0.5, y: 0.35 };
  points[4] = { x: 0.62, y: 0.28 };
  points[8] = { x: 0.5, y: 0.5 };
  points[9] = { x: 0.5, y: 0.3 };
  const notes = updateStrings(play, [{ points }], 30, 1000, 1000);
  assert.equal(notes.length, 1);
  assert.equal(notes[0]!.midi, 40);
  assert.ok(play.strings[0]!.vibe > 0.5);
});
