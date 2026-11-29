import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameSettings } from '../../../generated/protocol.ts';
import { canRotatePointer, centeredLook, rotateLook, tableSeats } from './camera.ts';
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
