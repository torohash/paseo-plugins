import assert from "node:assert/strict";
import test from "node:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import { dial } from "../client/dial.ts";
import { createMeter } from "../client/speed.ts";

test("ignores first chunk, coalesces updates, and counts code points", () => {
  const measure = createMeter();
  assert.equal(measure("first", 0), undefined);
  assert.equal(measure("abcd", 30), undefined);
  const speed = measure("漢あ🙂", 200);
  assert.equal(speed.chars, 35);
  assert.equal(speed.tokens, 23);
});

test("uses only the latest second", () => {
  const measure = createMeter();
  measure("start", 0);
  measure("a".repeat(100), 100);
  for (let i = 2; i <= 10; i++) measure("abcd", i * 100);
  const speed = measure("abcd", 1100);
  assert.equal(speed.tokens, 10);
  assert.equal(speed.chars, 40);
});

test("a pause or clock change starts a new measurement", () => {
  const measure = createMeter();
  measure("start", 0);
  measure("abc", 300);
  assert.equal(measure("after pause", 2000), undefined);
  assert.equal(measure("abcd", 2250).tokens, 4);
  assert.equal(measure("new clock", 100), undefined);
});

test("shows a prompt first reading and limits subsequent changes", () => {
  const measure = createMeter();
  measure("first", 0);
  assert.equal(measure("abcd", 50), undefined);
  assert.equal(measure("abcd", 100).tokens, 20);
  assert.equal(measure("abcd", 150), undefined);
  assert.equal(measure("abcd", 249), undefined);
  assert.equal(measure("abcd", 250).tokens, 20);
});

test("Paseo accepts both colors of the fixed dial", () => {
  for (const color of [undefined, "#52be97"]) {
    assert.equal(findSvgIconProblem(dial(color).svg), null);
  }
});
