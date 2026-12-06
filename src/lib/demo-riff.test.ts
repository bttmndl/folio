import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_RIFF } from "./demo-riff.ts";

test("the showcase riff is a short original phrase", () => {
  assert.ok(DEMO_RIFF.length >= 16);
  assert.equal(DEMO_RIFF[0]!.midi, 57);
  assert.ok(DEMO_RIFF.every((note) => note.midi >= 40 && note.midi <= 80));
  for (let i = 1; i < DEMO_RIFF.length; i++) assert.ok(DEMO_RIFF[i]!.at > DEMO_RIFF[i - 1]!.at);
});
