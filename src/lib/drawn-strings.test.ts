import assert from "node:assert/strict";
import test from "node:test";
import { createStringDraw, updateStrings } from "./drawn-strings.ts";

function pinch(x: number, y: number) {
  const points = Array.from({ length: 21 }, () => ({ x: x + 0.1, y: y + 0.12 }));
  points[0] = { x, y: y + 0.12 };
  points[4] = { x, y };
  points[8] = { x: x + 0.004, y };
  points[12] = { x: x + 0.07, y: y + 0.05 };
  points[16] = { x: x + 0.09, y: y + 0.07 };
  points[20] = { x: x + 0.11, y: y + 0.09 };
  points[5] = { x: x + 0.02, y: y + 0.05 };
  points[9] = { x, y: y + 0.08 };
  return { points };
}

function handAt(thumbX: number, thumbY: number) {
  const points = Array.from({ length: 21 }, () => ({ x: thumbX, y: thumbY - 0.2 }));
  points[0] = { x: thumbX, y: thumbY - 0.15 };
  points[4] = { x: thumbX, y: thumbY };
  points[8] = { x: thumbX + 0.08, y: thumbY - 0.08 };
  points[12] = { x: thumbX + 0.1, y: thumbY - 0.1 };
  points[9] = { x: thumbX, y: thumbY - 0.08 };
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

test("only the thumb plays, and one touch plays one string", () => {
  const play = createStringDraw();
  play.strings.push(
    { a: { x: 0.1, y: 0.4 }, b: { x: 0.9, y: 0.4 }, midi: 40, vibe: 0, hot: false },
    { a: { x: 0.1, y: 0.55 }, b: { x: 0.9, y: 0.55 }, midi: 45, vibe: 0, hot: false },
  );
  const onLow = handAt(0.5, 0.4);
  const notes = updateStrings(play, [onLow], 30, 1000, 1000);
  assert.equal(notes.length, 1);
  assert.equal(notes[0]!.midi, 40);
  const again = updateStrings(play, [onLow], 30, 1000, 1000);
  assert.equal(again.length, 0);
  const otherFingers = handAt(0.5, 0.2);
  otherFingers.points[8] = { x: 0.5, y: 0.55 };
  otherFingers.points[12] = { x: 0.5, y: 0.55 };
  const ignored = updateStrings(play, [otherFingers], 30, 1000, 1000);
  assert.equal(ignored.length, 0);
  updateStrings(play, [handAt(0.5, 0.1)], 30, 1000, 1000);
  const raised = updateStrings(play, [handAt(0.5, 0.4)], 30, 1000, 1000, 12);
  assert.equal(raised.length, 1);
  assert.equal(raised[0]!.midi, 52);
});
