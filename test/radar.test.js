import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, distanceFromTime, parseScan, polarToCanvas,
  trailOpacity, signalStrength, validateSettings } from "../public/radar-core.js";

test("Echo time 0.0005 s corresponds to 75 km", () => {
  assert.equal(distanceFromTime(0.0005), 75);
});
test("Echo time 0.0008 s corresponds to 120 km", () => {
  assert.equal(distanceFromTime(0.0008), 120);
});
test("Zero echo time is accepted", () => {
  assert.equal(distanceFromTime(0), 0);
});
test("Invalid echo times are rejected", () => {
  for (const time of [-1, NaN, Infinity, "0.1", null]) assert.throws(() => distanceFromTime(time));
});
test("A scan preserves both echoes and their shared azimuth", () => {
  const scan = parseScan(JSON.stringify({ scanAngle: 90, echoResponses: [
    { time: 0.0005, power: 3.16 }, { time: 0.0008, power: 0.48 },
  ] }));
  assert.deepEqual(scan, { angle: 90, echoes: [{ distance: 75, power: 3.16 }, { distance: 120, power: 0.48 }] });
});
test("An empty scan remains a valid measurement", () => {
  assert.deepEqual(parseScan({ scanAngle: 232, echoResponses: [] }), { angle: 232, echoes: [] });
});
test("Invalid scan structures are rejected", () => {
  for (const data of [null, [], {}, "{", { scanAngle: 360, echoResponses: [] },
    { scanAngle: -1, echoResponses: [] }, { scanAngle: "90", echoResponses: [] },
    { scanAngle: 0, echoResponses: [null] }]) assert.throws(() => parseScan(data));
});
test("North is at the top of the canvas", () => {
  assert.deepEqual(polarToCanvas(0, 150, 200, 200, 100), { x: 200, y: 100 });
});
test("East is at the right of the canvas", () => {
  const point = polarToCanvas(90, 150, 200, 200, 100);
  assert.equal(point.x, 300);
  assert.ok(Math.abs(point.y - 200) < 1e-10);
});
test("South and west follow clockwise azimuths", () => {
  const south = polarToCanvas(180, 150, 200, 200, 100);
  const west = polarToCanvas(270, 150, 200, 200, 100);
  assert.ok(Math.abs(south.x - 200) < 1e-10);
  assert.equal(south.y, 300);
  assert.equal(west.x, 100);
  assert.ok(Math.abs(west.y - 200) < 1e-10);
});
test("Half the range occupies half the radius", () => {
  assert.deepEqual(polarToCanvas(0, 75, 200, 200, 100), { x: 200, y: 150 });
});
test("Trail brightness decreases monotonically and reaches zero", () => {
  const values = [0, 1, 2, 3, 4].map((turn) => trailOpacity(0, turn, 3));
  assert.equal(values[0], 1);
  assert.equal(values[3], 0);
  assert.equal(values[4], 0);
  for (let index = 1; index < values.length; index += 1) assert.ok(values[index] <= values[index - 1]);
});
test("A new echo remains visible and invalid history is safe", () => {
  assert.equal(trailOpacity(7, 7, 3), 1);
  assert.equal(trailOpacity(7, 6, 3), 1);
  assert.equal(trailOpacity(0, 1, 0), 0);
});
test("Signal strength uses a bounded monotonic logarithmic scale", () => {
  const values = [0, 0.25, 1, 16, 10000].map(signalStrength);
  assert.equal(values[0], 0);
  assert.equal(values.at(-1), 1);
  for (let index = 1; index < values.length; index += 1) assert.ok(values[index] >= values[index - 1]);
});
test("Default settings match the emulator specification", () => {
  assert.deepEqual(validateSettings(DEFAULT_SETTINGS), {
    measurementsPerRotation: 180, rotationSpeed: 10, numberOfTargets: 5, targetSpeed: 3000,
  });
});
test("Numeric form strings and valid boundary values are accepted", () => {
  assert.deepEqual(validateSettings({ measurementsPerRotation: "1", rotationSpeed: "0.1",
    numberOfTargets: "50", targetSpeed: "20000" }), {
    measurementsPerRotation: 1, rotationSpeed: 0.1, numberOfTargets: 50, targetSpeed: 20000,
  });
});
test("Out of range, fractional counts and missing settings are rejected", () => {
  for (const patch of [{ measurementsPerRotation: 0 }, { measurementsPerRotation: 361 },
    { measurementsPerRotation: 1.5 }, { rotationSpeed: 0 }, { rotationSpeed: 61 },
    { numberOfTargets: 0 }, { numberOfTargets: 51 }, { targetSpeed: -1 },
    { targetSpeed: 20001 }, { targetSpeed: "" }, { targetSpeed: null }]) {
    assert.throws(() => validateSettings({ ...DEFAULT_SETTINGS, ...patch }));
  }
  assert.throws(() => validateSettings({}));
});
