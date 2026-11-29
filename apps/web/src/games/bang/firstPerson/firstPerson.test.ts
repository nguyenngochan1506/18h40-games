import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameSettings } from '../../../generated/protocol.ts';
import { canRotatePointer, centeredLook, followTurnYaw, rotateLook, tableSeats } from './camera.ts';
import { FX_BUDGET, FX_CONCURRENT } from '../fx/fx.ts';
import type { FxBatch } from '../fx/fx.ts';
import { anchorPosition, canPlaySceneFx, cueTarget, equipmentRadius, pileOffset, planOpeningDeal, planSceneFx } from './sceneFx.ts';
import { projectedBounds, projectedDepthAt } from './projection.ts';
import { sceneQuality } from './sceneQuality.ts';
import { demoGame } from '../demo/demo.ts';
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

test('projected targets clip partially visible meshes and reject offscreen or behind-camera targets', () => {
  const corners = [{ x: -.5, y: .5, z: .4 }, { x: 1.5, y: .5, z: .4 }, { x: 1.5, y: -.5, z: .4 }, { x: -.5, y: -.5, z: .4 }];
  assert.deepEqual(projectedBounds(corners, 800, 600), {
    left: 200, top: 150, width: 600, height: 300, depth: .4,
    face: [{ x: 0, y: 0, z: .4 }, { x: 4 / 3, y: 0, z: .4 }, { x: 4 / 3, y: 1, z: .4 }, { x: 0, y: 1, z: .4 }],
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
    return projectedDepthAt(card.face, point) !== null;
  };
  assert.equal(hits(barrel, 36, 25), true);
  assert.equal(hits(schofield, 36, 25), false);
  assert.equal(hits(barrel, 37, 43), false);
  assert.equal(hits(schofield, 37, 43), true);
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
  assert.deepEqual(sceneQuality({ cores: 8, memory: 8, saveData: false }), { shadows: true, maxDpr: 1.5, confetti: 18 });
  assert.deepEqual(sceneQuality({}), { shadows: true, maxDpr: 1.5, confetti: 18 });
  for (const device of [{ cores: 4 }, { memory: 4 }, { saveData: true }]) {
    assert.deepEqual(sceneQuality(device), { shadows: false, maxDpr: 1, confetti: 8 });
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
