import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameSettings } from '../../../generated/protocol.ts';
import { canRotatePointer, centeredLook, followTurnYaw, rotateLook, tableSeats } from './camera.ts';
import { FX_BUDGET, FX_CONCURRENT } from '../fx/fx.ts';
import type { FxBatch } from '../fx/fx.ts';
import { anchorPosition, canPlaySceneFx, cueTarget, equipmentRadius, pileOffset, planSceneFx } from './sceneFx.ts';
import { selectBoardMode } from './viewMode.ts';

test('first-person drag starts with the right mouse button or one primary touch or pen', () => {
  assert.equal(canRotatePointer({ pointerType: 'mouse', button: 0, isPrimary: true }), false);
  assert.equal(canRotatePointer({ pointerType: 'mouse', button: 2, isPrimary: true }), true);
  assert.equal(canRotatePointer({ pointerType: 'touch', button: 0, isPrimary: true }), true);
  assert.equal(canRotatePointer({ pointerType: 'touch', button: 0, isPrimary: false }), false);
  assert.equal(canRotatePointer({ pointerType: 'pen', button: 0, isPrimary: true }), true);
  assert.equal(canRotatePointer({ pointerType: 'pen', button: 2, isPrimary: true }), false);
});

test('first-person camera keeps yaw and pitch within their limits', () => {
  assert.deepEqual(rotateLook(centeredLook, 8, -7), { yaw: 8, pitch: -22 });
  assert.deepEqual(rotateLook(centeredLook, -999, -999), { yaw: -100, pitch: -65 });
  assert.deepEqual(rotateLook(centeredLook, 999, 999), { yaw: 100, pitch: 0 });
  assert.deepEqual(rotateLook({ yaw: 100, pitch: -65 }, -6, 5), { yaw: 94, pitch: -60 });
});

test('turn follow eases only toward another seat after four seconds without manual input', () => {
  const [own, right, opposite, left] = tableSeats(4);
  const idle = { allowed: true, now: 5000, lastManual: 1000 };
  assert.equal(followTurnYaw(own, right, 0, idle), 35);
  assert.equal(followTurnYaw(own, left, 0, idle), -35);
  assert.equal(followTurnYaw(own, opposite, 0, idle), 0);
  assert.equal(followTurnYaw(own, right, -100, idle), -65);
  assert.equal(followTurnYaw(own, right, 0, { ...idle, lastManual: 1001 }), null);
  assert.equal(followTurnYaw(own, right, 0, { ...idle, allowed: false }), null);
  assert.equal(followTurnYaw(own, own, 0, idle), null);
  assert.equal(followTurnYaw(undefined, right, 0, idle), null);
});

test('turn follow caps the step toward the true bearing at an eight-seat table', () => {
  const seats = tableSeats(8);
  const idle = { allowed: true, now: 5000, lastManual: 1000 };
  assert.equal(followTurnYaw(seats[0], seats[1], 60, idle), 67.5);
  assert.equal(followTurnYaw(seats[0], seats[1], 0, idle), 35);
  assert.equal(followTurnYaw(seats[0], seats[7], -60, idle), -67.5);
  assert.equal(followTurnYaw(seats[0], seats[7], 100, idle), 65);
});

test('3D FX anchors follow seat IDs and face the piles toward the viewer', () => {
  const [first, second] = tableSeats(4);
  const seats = new Map([[4, first], [9, second]]);
  const center = anchorPosition('table', seats, 9);
  const round = (point: number[]) => point.map(coordinate => Number(coordinate.toFixed(3)) || 0);
  assert.deepEqual(round(center), [0, .99, 0]);
  assert.deepEqual(round(anchorPosition(4, seats, 9)), [0, 1.38, 3.367]);
  assert.deepEqual(round(anchorPosition('health-4', seats, 9)), [0, 2.15, 3.478]);
  assert.deepEqual(round(anchorPosition('health-9', seats, 9)), [2.59, 1.68, 0]);
  assert.deepEqual(round(anchorPosition(9, seats, 9)), [2.701, 1.38, 0]);
  assert.deepEqual(round(anchorPosition('equipment-9', seats, 9)), [equipmentRadius, .96, 0]);
  assert.deepEqual(round(anchorPosition('hand', seats, 9)), [2.59, 1.26, 0]);
  assert.deepEqual(round(anchorPosition('draw', seats, 9)), [0, 1.004, pileOffset]);
  assert.deepEqual(round(anchorPosition('discard', seats, null)), [pileOffset, .958, 0]);
  assert.deepEqual(anchorPosition('hand', seats, null), center);
  assert.deepEqual(anchorPosition('store-9', seats, 9), center);
  assert.deepEqual(anchorPosition(11, seats, 9), center);
});

test('3D FX accept only fresh batches while visible with motion enabled', () => {
  const batch: FxBatch = { id: 17, events: [], waiting: null };
  const enabled = { enabled: true, hidden: false, reduced: false };
  assert.equal(canPlaySceneFx(batch, null, enabled), true);
  assert.equal(canPlaySceneFx(batch, 16, enabled), true);
  assert.equal(canPlaySceneFx(batch, 17, enabled), false);
  assert.equal(canPlaySceneFx(batch, 18, enabled), false);
  assert.equal(canPlaySceneFx(batch, 16, { ...enabled, enabled: false }), false);
  assert.equal(canPlaySceneFx(batch, 16, { ...enabled, hidden: true }), false);
  assert.equal(canPlaySceneFx(batch, 16, { ...enabled, reduced: true }), false);
});

test('3D flights use filtered faces and the shared cue budget', () => {
  const context = { players: [], seats: [], you: 0 };
  const batch: FxBatch = { id: 2, waiting: null, events: [
    { type: 'cards_drawn', player: 0, count: 1 },
    { type: 'cards_received', player: 0, cards: [1] },
    { type: 'cards_drawn', player: 2, count: 1 },
    { type: 'card_equipped', player: 2, card: 65 },
    { type: 'turn_started', player: 2 },
  ] };
  const flights = planSceneFx(batch, context, false);
  assert.deepEqual(flights.map(cue => [cue.kind, cue.from, cue.to, cue.card]), [
    ['card', 'draw', 'hand', 1],
    ['card', 'draw', 2, undefined],
    ['card', 2, 'equipment-2', 65],
  ]);
  const crowded = planSceneFx({ ...batch, events: [{ type: 'cards_drawn', player: 2, count: 24 }] }, context, false);
  assert.ok(crowded.length > FX_CONCURRENT);
  for (const cue of crowded) {
    assert.ok(cue.start + cue.duration <= FX_BUDGET);
    assert.ok(crowded.filter(other => other.start <= cue.start && cue.start < other.start + other.duration).length <= FX_CONCURRENT);
  }
});

test('draws, store claims and stolen cards land at the recipient seat instead of the equipment rack', () => {
  const batch: FxBatch = { id: 3, waiting: null, events: [
    { type: 'cards_drawn', player: 2, count: 1 },
    { type: 'store_card_claimed', player: 2, slot: 0 },
    { type: 'cards_stolen', source: 2, target: 0, count: 1 },
    { type: 'card_equipped', player: 2, card: 65 },
  ] };
  const flights = planSceneFx(batch, { players: [], seats: [], you: 0 }, false);
  assert.deepEqual(flights.map(cue => [cue.from, cueTarget(cue)]), [
    ['draw', 2], ['store-2', 2], ['hand', 2], [2, 'equipment-2'],
  ]);
  assert.equal(cueTarget({ kind: 'equip', to: 2 }), 'equipment-2');
  assert.equal(cueTarget({ kind: 'jail', to: 2 }), 'equipment-2');
});

test('seats follow game order around the table at a constant radius', () => {
  for (let count = 4; count <= 8; count++) {
    const seats = tableSeats(count);
    assert.equal(seats.length, count);
    assert.deepEqual(seats[0], { angle: 0, x: 0, z: 3.7 });
    const spacing = Math.hypot(seats[0].x - seats[1].x, seats[0].z - seats[1].z);
    for (const [index, seat] of seats.entries()) {
      const next = seats[(index + 1) % count];
      assert.ok(Math.abs(Math.hypot(seat.x, seat.z) - 3.7) < 1e-10);
      assert.ok(Math.abs(Math.hypot(seat.x - next.x, seat.z - next.z) - spacing) < 1e-10);
      assert.equal(seat.angle, index * 2 * Math.PI / count);
    }
  }
});

test('the first-person option probes WebGL only when enabled', () => {
  const settings: Extract<GameSettings, { game: 'bang' }> = {
    game: 'bang', payload: { mode: 'classic', roles: { deputy: 0, outlaw: 2, renegade: 1 }, expansions: [] },
  };
  const unexpected = () => assert.fail('2D boards must not probe the GPU');
  assert.equal(selectBoardMode(settings, unexpected), '2d');
  assert.equal(selectBoardMode({ ...settings, payload: { ...settings.payload, first_person: false } }, unexpected), '2d');
  assert.equal(selectBoardMode({ game: 'uno', payload: {} }, unexpected), '2d');
  settings.payload.first_person = true;
  assert.equal(selectBoardMode(settings, () => true), '3d');
  assert.equal(selectBoardMode(settings, () => false), 'fallback');
});
