import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameSettings } from '../../../generated/protocol.ts';
import { canRotatePointer, centeredLook, followTurnYaw, leanedCameraPosition, playerCameraPosition, playerFov, quantizeCameraLook, readCameraLook, readCameraSpeed, rotateLook, seatRadius, standeeBaseHeight, standeeLook, tableHeight, tableRadius, tableSeats } from './camera.ts';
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
  assert.deepEqual(rotateLook(centeredLook, 8, -7), { yaw: 8, pitch: -27, lean: 0 });
  assert.deepEqual(rotateLook(centeredLook, -999, -999), { yaw: -100, pitch: -85, lean: 0 });
  assert.deepEqual(rotateLook(centeredLook, 999, 999), { yaw: 100, pitch: 8, lean: 0 });
  assert.deepEqual(rotateLook({ yaw: 100, pitch: -85, lean: .6 }, -6, 5), { yaw: 94, pitch: -80, lean: .6 });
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

test('camera presence quantizes yaw, pitch and lean and rejects invalid wire values', () => {
  assert.deepEqual(quantizeCameraLook({ yaw: NaN, pitch: NaN, lean: NaN }), centeredLook);
  assert.deepEqual(quantizeCameraLook({ yaw: 19, pitch: -17, lean: .36 }), { yaw: 20, pitch: -15, lean: 4 });
  assert.deepEqual(quantizeCameraLook({ yaw: 107, pitch: 8, lean: 5 }), { yaw: 100, pitch: 5, lean: 10 });
  assert.deepEqual(quantizeCameraLook({ yaw: -101, pitch: -90, lean: -1 }), { yaw: -100, pitch: -85, lean: 0 });
  assert.deepEqual(readCameraLook({ game: 'bang', payload: { ...centeredLook, lean: 4 } }), { ...centeredLook, lean: .4 });
  for (const payload of [
    { ...centeredLook, pitch: 10 }, { ...centeredLook, yaw: 6 }, { ...centeredLook, pitch: -31 },
    { ...centeredLook, yaw: 105 }, { ...centeredLook, lean: -1 }, { ...centeredLook, lean: 11 }, { ...centeredLook, lean: .4 }, null,
  ]) {
    assert.equal(readCameraLook({ game: 'bang', payload }), undefined);
  }
});

test('lean crosses the table toward the far edge and retains a short reach outside', () => {
  for (const seatCount of [4, 6, 8]) for (const seat of tableSeats(seatCount)) {
    const origin = playerCameraPosition(seat, seatCount);
    assert.deepEqual(leanedCameraPosition(origin, seat.angle, 0, 0), origin);
    for (const yaw of [-35, -20, 0, 20, 35]) {
      const heading = seat.angle - yaw * Math.PI / 180;
      const far = leanedCameraPosition(origin, seat.angle, yaw, 1);
      assert.ok(Math.abs(Math.hypot(far.x - .9 * Math.sin(heading), far.z - .9 * Math.cos(heading)) - tableRadius) < 1e-9);
      assert.ok(Math.hypot(far.x - origin.x, far.z - origin.z) > 3);
      for (const lean of [.1, .4, .6, 1]) {
        assert.ok(leanedCameraPosition(origin, seat.angle, yaw, lean).y >= tableHeight + .6);
      }
    }
    for (const yaw of [-100, -70, 70, 100]) {
      const outside = leanedCameraPosition(origin, seat.angle, yaw, 1);
      assert.ok(Math.abs(Math.hypot(outside.x - origin.x, outside.z - origin.z) - 1.5) < 1e-9);
    }
  }
  const origin = playerCameraPosition({ angle: 0 }, 8);
  const tangent = Math.asin(tableRadius / origin.z) * 180 / Math.PI;
  const before = leanedCameraPosition(origin, 0, tangent - .00001, 1);
  const after = leanedCameraPosition(origin, 0, tangent + .00001, 1);
  assert.ok(Math.hypot(after.x - before.x, after.z - before.z) < .02);
});

test('standees reach the same far endpoint and clear the rim before crossing the tabletop', () => {
  assert.deepEqual(standeeLook(centeredLook, 4), { yaw: 0, pitch: 0, x: 0, y: 0, z: 0 });
  for (const seatCount of [4, 8]) for (const yaw of [-100, -35, 0, 35, 100]) {
    const origin = playerCameraPosition({ angle: 0 }, seatCount);
    const camera = leanedCameraPosition(origin, 0, yaw, 1);
    const standee = standeeLook({ ...centeredLook, yaw, lean: 1 }, seatCount);
    assert.ok(Math.hypot(standee.x - camera.x, seatRadius + standee.z - camera.z) < 1e-9);
    assert.ok(standee.pitch < 0);
    for (let step = 0; step <= 100; step++) {
      const pose = standeeLook({ ...centeredLook, yaw, lean: step / 100 }, seatCount);
      if (Math.hypot(pose.x, seatRadius + pose.z) <= tableRadius + .55) {
        assert.ok(standeeBaseHeight + pose.y >= tableHeight + .04);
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

test('turn follow preserves a slightly turned view while leaning and resumes when seated', () => {
  const [own, , opposite] = tableSeats(4);
  const idle = { allowed: true, now: 5000, lastManual: 1000, seatCount: 4 };
  assert.equal(followTurnYaw(own, opposite, 6, { ...idle, lean: 1 }), null);
  assert.equal(followTurnYaw(own, opposite, 6, { ...idle, lean: .1 }), null);
  assert.equal(followTurnYaw(own, opposite, 6, { ...idle, lean: 0 }), 0);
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
  assert.deepEqual(sceneQuality({ cores: 8, memory: 8, saveData: false }), { shadows: true, maxDpr: 2, maxAnisotropy: 8, confetti: 18 });
  assert.deepEqual(sceneQuality({}), { shadows: true, maxDpr: 2, maxAnisotropy: 8, confetti: 18 });
  for (const device of [{ cores: 4 }, { memory: 4 }, { saveData: true }]) {
    assert.deepEqual(sceneQuality(device), { shadows: false, maxDpr: 1, maxAnisotropy: 2, confetti: 8 });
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
