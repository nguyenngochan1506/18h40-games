import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameSettings } from '../../../generated/protocol.ts';
import { canRotatePointer, centeredLook, clampCameraOffset, followTurnYaw, moveLook, movedCameraPosition, playerCameraPosition, playerFov, quantizeCameraLook, readCameraLook, readCameraSpeed, rotateLook, seatRadius, standeeBaseHeight, standeeLook, tableHeight, tableRadius, tableSeats } from './camera.ts';
import { FX_BUDGET, FX_CONCURRENT } from '../fx/fx.ts';
import type { FxBatch } from '../fx/fx.ts';
import { anchorPosition, canPlaySceneFx, cueTarget, equipmentRadius, pileOffset, planOpeningDeal, planSceneFx } from './sceneFx.ts';
import { projectedBounds, projectedDepthAt } from './projection.ts';
import { sceneQuality } from './sceneQuality.ts';
import { demoGame } from '../demo/demo.ts';
import { selectBoardMode } from './viewMode.ts';
import { handCardPose, handCardWidth } from './handLayout.ts';

test('3D hand fans around the camera and compresses wide hands', () => {
  const span = 1.8, aspect = 16 / 9;
  const center = handCardPose(0, 1, span, aspect);
  assert.equal(center.x, 0);
  assert.ok(center.angle === 0);
  const [left, middle, right] = [0, 2, 4].map(index => handCardPose(index, 5, span, aspect));
  assert.ok(left.x < middle.x && middle.x < right.x);
  assert.ok(left.angle > 0 && right.angle < 0 && middle.y > left.y && left.z < right.z);
  const large = Array.from({ length: 15 }, (_, index) => handCardPose(index, 15, span, aspect));
  assert.ok(large[1].x - large[0].x < handCardPose(1, 5, span, aspect).x - left.x);
  assert.ok(large.every(pose => Math.abs(pose.x) + pose.scale * handCardWidth < span * aspect / 2));
  const hovered = handCardPose(2, 5, span, aspect, 'hover');
  const picked = handCardPose(2, 5, span, aspect, 'picked');
  assert.ok(middle.y < hovered.y && hovered.y < picked.y && middle.z < hovered.z && hovered.z < picked.z);
  assert.ok(picked.scale > middle.scale);
});

test('first-person drag starts with the right mouse button or one primary touch or pen', () => {
  assert.equal(canRotatePointer({ pointerType: 'mouse', button: 0, isPrimary: true }), false);
  assert.equal(canRotatePointer({ pointerType: 'mouse', button: 2, isPrimary: true }), true);
  assert.equal(canRotatePointer({ pointerType: 'touch', button: 0, isPrimary: true }), true);
  assert.equal(canRotatePointer({ pointerType: 'touch', button: 0, isPrimary: false }), false);
  assert.equal(canRotatePointer({ pointerType: 'pen', button: 0, isPrimary: true }), true);
  assert.equal(canRotatePointer({ pointerType: 'pen', button: 2, isPrimary: true }), false);
});

test('first-person camera keeps yaw and pitch within their limits', () => {
  assert.deepEqual(rotateLook(centeredLook, 8, -7), { yaw: 8, pitch: -27, dx: 0, dz: 0 });
  assert.deepEqual(rotateLook(centeredLook, -999, -999), { yaw: -100, pitch: -85, dx: 0, dz: 0 });
  assert.deepEqual(rotateLook(centeredLook, 999, 999), { yaw: 100, pitch: 8, dx: 0, dz: 0 });
  assert.deepEqual(rotateLook({ yaw: 100, pitch: -85, dx: .6, dz: -2 }, -6, 5), { yaw: 94, pitch: -80, dx: .6, dz: -2 });
  assert.deepEqual(playerCameraPosition(tableSeats(4)[0], 4), { x: 0, y: 2.4, z: 3.95 });
  assert.ok(Math.abs(playerCameraPosition(tableSeats(8)[0], 8).z - 4.3) < 1e-9);
});

test('stored camera speed falls back safely and matches the range control', () => {
  for (const value of [null, '', ' ', 'invalid', 'Infinity']) assert.equal(readCameraSpeed(value), 1);
  assert.equal(readCameraSpeed('0'), .5);
  assert.equal(readCameraSpeed(' 1.25 '), 1.25);
  assert.equal(readCameraSpeed('1.4'), 1.5);
  assert.equal(readCameraSpeed('12'), 2);
});

test('camera presence quantizes the look and seat-relative movement and rejects invalid wire values', () => {
  assert.deepEqual(quantizeCameraLook({ yaw: NaN, pitch: NaN, dx: NaN, dz: NaN }), centeredLook);
  assert.deepEqual(quantizeCameraLook({ yaw: 19, pitch: -17, dx: .36, dz: -2.68 }), { yaw: 20, pitch: -15, dx: 4, dz: -27 });
  assert.deepEqual(quantizeCameraLook({ yaw: 107, pitch: 8, dx: 5, dz: -30 }), { yaw: 100, pitch: 5, dx: 22, dz: -65 });
  assert.deepEqual(quantizeCameraLook({ yaw: -101, pitch: -90, dx: -8, dz: 1 }), { yaw: -100, pitch: -85, dx: -22, dz: 0 });
  assert.deepEqual(readCameraLook({ game: 'bang', payload: { ...centeredLook, dx: 4, dz: -27 } }), { ...centeredLook, dx: .4, dz: -2.7 });
  for (const payload of [
    { ...centeredLook, pitch: 10 }, { ...centeredLook, yaw: 6 }, { ...centeredLook, pitch: -31 }, { ...centeredLook, yaw: 105 },
    { ...centeredLook, dx: -23 }, { ...centeredLook, dx: 23 }, { ...centeredLook, dx: .4 },
    { ...centeredLook, dz: 1 }, { ...centeredLook, dz: -66 }, { ...centeredLook, dz: -.4 }, null,
  ]) assert.equal(readCameraLook({ game: 'bang', payload }), undefined);
});

test('turning in place preserves the camera and standee position and movement follows the new yaw', () => {
  const origin = playerCameraPosition({ angle: 0 }, 4);
  const forward = moveLook(centeredLook, 3, 0, 4);
  const turned = rotateLook(forward, 90, -15);
  const moveRight = moveLook(turned, 0, .6, 4);
  assert.deepEqual(forward, { ...centeredLook, dz: -3 });
  assert.deepEqual(movedCameraPosition(origin, 0, turned), movedCameraPosition(origin, 0, forward));
  const { x, y, z, yaw } = standeeLook(turned, 4);
  const standee = standeeLook(forward, 4);
  assert.deepEqual({ x, y, z }, { x: standee.x, y: standee.y, z: standee.z });
  assert.notEqual(yaw, standee.yaw);
  assert.deepEqual(moveLook(turned, .6, 0, 4), { ...turned, dx: .6 });
  assert.deepEqual(moveLook(turned, -.6, 0, 4), { ...turned, dx: -.6 });
  assert.deepEqual(moveRight, { ...turned, dz: -2.4 });
  assert.deepEqual(moveLook(turned, 0, -.6, 4), { ...turned, dz: -3.6 });

  const back = moveLook(moveLook(centeredLook, .62, 0, 4), -.62, 0, 4);
  assert.deepEqual(back, centeredLook);
  assert.deepEqual(moveLook(moveLook(centeredLook, 0, -.62, 4), 0, .62, 4), centeredLook);
  assert.deepEqual(movedCameraPosition(origin, 0, centeredLook), origin);
});

test('free movement reaches the far edge and sides and stays in front of the seat', () => {
  const radius = tableRadius - .9;
  for (const count of [4, 6, 8]) {
    const origin = playerCameraPosition({ angle: 0 }, count);
    const far = moveLook(centeredLook, 20, 0, count);
    assert.ok(Math.abs(origin.z + far.dz + radius) < 1e-9);
    for (const side of [-1, 1]) {
      const atCenter = moveLook(centeredLook, origin.z, 0, count);
      const lateral = movedCameraPosition(origin, 0, moveLook(atCenter, 0, side * 20, count));
      assert.ok(Math.abs(lateral.x - side * radius) < 1e-9);
    }
    const boundary = moveLook(far, 2, 1, count);
    const moved = movedCameraPosition(origin, 0, boundary);
    assert.ok(Math.abs(Math.hypot(moved.x, moved.z) - radius) < 1e-9 && moved.x > 0);
    assert.deepEqual(clampCameraOffset({ dx: 0, dz: 10 }, count), { dx: 0, dz: 0 });
    assert.deepEqual(moveLook(centeredLook, 0, .6, count), { ...centeredLook, dx: .6 });
    const rotatedSeat = tableSeats(4)[1];
    const rotatedCamera = movedCameraPosition(playerCameraPosition(rotatedSeat, count), rotatedSeat.angle, far);
    assert.ok(Math.abs(rotatedCamera.x + radius) < 1e-9 && Math.abs(rotatedCamera.z) < 1e-9);
  }
});

test('camera rises gradually and the standee clears the table as it rises with the camera', () => {
  const origin = playerCameraPosition({ angle: 0 }, 4);
  const heights = [0, 1, 2, 3.5, 5].map(forward =>
    movedCameraPosition(origin, 0, moveLook(centeredLook, forward, 0, 4)).y);
  assert.equal(heights[0], 2.4);
  assert.ok(heights[1] > heights[0] && heights[2] > heights[1] && heights[3] > heights[2]);
  assert.deepEqual(heights.slice(3), [3, 3]);
  for (const count of [4, 8]) {
    const rest = playerCameraPosition({ angle: 0 }, count);
    for (const side of [-1, 0, 1]) {
      for (let step = 0; step <= 100; step++) {
        const look = { ...centeredLook, ...clampCameraOffset({ dx: side * step / 50, dz: -step / 15 }, count) };
        const standee = standeeLook(look, count);
        const radius = Math.hypot(standee.x, seatRadius + standee.z);
        if (radius <= tableRadius + .55) assert.ok(standeeBaseHeight + standee.y >= tableHeight + .04);
        if (Math.hypot(look.dx, look.dz) >= 3.5) {
          assert.ok(Math.abs(standee.y - .6) < 1e-9);
          assert.ok(Math.abs(seatRadius + standee.z - rest.z - look.dz) < 1e-9);
        }
      }
    }
  }
});

test('player framing reserves a name gutter as the room fills or the viewport narrows', () => {
  assert.ok(playerFov(16 / 9, 4) >= 58);
  assert.ok(playerFov(16 / 9, 6) > playerFov(16 / 9, 4));
  assert.ok(playerFov(1437 / 821, 6) > playerFov(16 / 9, 6));
});

test('turn follow eases only toward another seat after four seconds without manual input', () => {
  const [own, right, opposite, left] = tableSeats(4);
  const idle = { allowed: true, now: 5000, lastManual: 1000, seatCount: 4 };
  const bearing = Math.min(35, Math.atan2(3.7, 3.95) * 180 / Math.PI);
  assert.ok(Math.abs(followTurnYaw(own, right, 0, idle)! - bearing) < 1e-9);
  assert.ok(Math.abs(followTurnYaw(own, left, 0, idle)! + bearing) < 1e-9);
  assert.equal(followTurnYaw(own, opposite, 0, idle), 0);
  assert.equal(followTurnYaw(own, right, -100, idle), -65);
  assert.equal(followTurnYaw(own, right, 0, { ...idle, lastManual: 1001 }), null);
  assert.equal(followTurnYaw(own, right, 0, { ...idle, allowed: false }), null);
  assert.equal(followTurnYaw(own, own, 0, idle), null);
  assert.equal(followTurnYaw(undefined, right, 0, idle), null);
});

test('turn follow preserves a slightly turned view after moving and resumes when seated', () => {
  const [own, , opposite] = tableSeats(4);
  const idle = { allowed: true, now: 5000, lastManual: 1000, seatCount: 4 };
  assert.equal(followTurnYaw(own, opposite, 6, { ...idle, dz: -6 }), null);
  assert.equal(followTurnYaw(own, opposite, 6, { ...idle, dx: .1 }), null);
  assert.equal(followTurnYaw(own, opposite, 6, { ...idle, dx: 0, dz: 0 }), 0);
});

test('turn follow caps the step toward the true bearing at an eight-seat table', () => {
  const seats = tableSeats(8);
  const idle = { allowed: true, now: 5000, lastManual: 1000, seatCount: 8 };
  const bearing = Math.atan2(seats[1].x, 4.3 - seats[1].z) * 180 / Math.PI;
  assert.ok(Math.abs(followTurnYaw(seats[0], seats[1], 60, idle)! - bearing) < 1e-9);
  assert.equal(followTurnYaw(seats[0], seats[1], 0, idle), 35);
  assert.ok(Math.abs(followTurnYaw(seats[0], seats[7], -60, idle)! + bearing) < 1e-9);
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

test('projected targets clip partially visible meshes and reject offscreen or behind-camera targets', () => {
  const corners = [{ x: -.5, y: .5, z: .4 }, { x: 1.5, y: .5, z: .4 }, { x: 1.5, y: -.5, z: .4 }, { x: -.5, y: -.5, z: .4 }];
  const outline = [{ x: 0, y: 0, z: .4 }, { x: 4 / 3, y: 0, z: .4 }, { x: 4 / 3, y: 1, z: .4 }, { x: 0, y: 1, z: .4 }];
  assert.deepEqual(projectedBounds(corners, 800, 600), {
    left: 200, top: 150, width: 600, height: 300, depth: .4, outline, faces: [outline],
  });
  assert.equal(projectedBounds(corners.map(point => ({ ...point, x: point.x + 2 })), 800, 600), null);
  assert.equal(projectedBounds(corners.map(point => ({ ...point, z: 1.01 })), 800, 600), null);
  assert.equal(projectedBounds([{ x: 0, y: 0, z: 0 }], 800, 600), null);
});

test('adjacent tilted equipment faces only accept points on the visible face', () => {
  const bounds = (pixels: number[][]) => projectedBounds(pixels.map(([x, y]) => ({ x: x / 50 - 1, y: 1 - y / 50, z: .4 })), 100, 100)!;
  const barrel = bounds([[10, 14], [38, 20], [32, 48], [2, 35]]);
  const schofield = bounds([[41, 22], [67, 29], [62, 60], [35, 50]]);
  const hits = (card: typeof barrel, x: number, y: number) => {
    const point = { x: (x - card.left) / card.width, y: (y - card.top) / card.height };
    assert.ok(point.x > 0 && point.x < 1 && point.y > 0 && point.y < 1, 'the bounding box accepts this point');
    return projectedDepthAt(card.faces[0], point) !== null;
  };
  assert.equal(hits(barrel, 36, 25), true);
  assert.equal(hits(schofield, 36, 25), false);
  assert.equal(hits(barrel, 37, 43), false);
  assert.equal(hits(schofield, 37, 43), true);
});

test('the projected standee hull includes its wooden sides with their own depth', () => {
  const front = [{ x: -.5, y: .5 }, { x: .5, y: .5 }, { x: .5, y: -.5 }, { x: -.5, y: -.5 }];
  const bounds = projectedBounds([
    ...front.map(point => ({ ...point, z: .25 })),
    ...front.map(({ x, y }) => ({ x: x + .25, y: y - .25, z: .75 })),
  ], 160, 160)!;
  assert.deepEqual(bounds.outline.map(({ x, y }) => [x, y]), [[0, 0], [.8, 0], [1, .2], [1, 1], [.2, 1], [0, .8]]);
  assert.equal(bounds.faces.length, 6);
  const side = { x: .9, y: .5 };
  assert.equal(projectedDepthAt(bounds.faces[0], side), null);
  const depth = (point: typeof side) => Math.min(...bounds.faces.map(face => projectedDepthAt(face, point) ?? Infinity));
  assert.ok(Math.abs(depth(side) - .5) < 1e-9);
  assert.equal(depth({ x: .5, y: .5 }), .25);
  assert.equal(depth({ x: .99, y: .01 }), Infinity);
});

test('overlapping equipment faces change their depth order across the overlap', () => {
  const tilted = [{ x: 0, y: 0, z: .2 }, { x: 1, y: 0, z: .8 }, { x: 1, y: 1, z: .8 }, { x: 0, y: 1, z: .2 }];
  const level = [{ x: .1, y: .1, z: .45 }, { x: .9, y: .1, z: .45 }, { x: .9, y: .9, z: .45 }, { x: .1, y: .9, z: .45 }];
  assert.ok(tilted.reduce((sum, point) => sum + point.z, 0) / tilted.length > level[0].z);
  const nearEdge = { x: .25, y: .55 }, farEdge = { x: .75, y: .55 };
  assert.ok(Math.abs(projectedDepthAt(tilted, nearEdge)! - .35) < 1e-9);
  assert.ok(Math.abs(projectedDepthAt(tilted, farEdge)! - .65) < 1e-9);
  assert.equal(projectedDepthAt(level, nearEdge), .45);
  assert.equal(projectedDepthAt(level, farEdge), .45);
});

test('3D quality uses the existing hardware and save-data thresholds', () => {
  assert.deepEqual(sceneQuality({ cores: 8, memory: 8, saveData: false }), { shadows: true, shadowMap: [1024, 1024], maxDpr: 2, maxAnisotropy: 8, confetti: 18 });
  assert.deepEqual(sceneQuality({}), { shadows: true, shadowMap: [1024, 1024], maxDpr: 2, maxAnisotropy: 8, confetti: 18 });
  for (const device of [{ cores: 4 }, { memory: 4 }, { saveData: true }]) {
    assert.deepEqual(sceneQuality(device), { shadows: false, shadowMap: [512, 512], maxDpr: 1, maxAnisotropy: 2, confetti: 8 });
  }
});

test('3D opening deal uses private faces only for the viewer and stays within the cue limits', () => {
  assert.equal(demoGame.view.perspective, 'player');
  const { table, hand, you } = demoGame.view.view;
  const cues = planOpeningDeal(table.players, you, hand);
  assert.equal(cues[0].from, 'draw');
  assert.deepEqual(cues.filter(cue => cue.to === 'hand').map(cue => cue.card), hand);
  assert.ok(cues.filter(cue => cue.to !== 'hand').every(cue => cue.card === undefined));
  assert.ok(planOpeningDeal(table.players, null, hand).every(cue => cue.card === undefined));
  for (const cue of cues) {
    assert.ok(cue.start + cue.duration <= FX_BUDGET);
    assert.ok(cues.filter(other => other.start <= cue.start && cue.start < other.start + other.duration).length <= FX_CONCURRENT);
  }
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
