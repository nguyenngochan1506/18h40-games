import type { BangCameraLook, GameTablePresence } from '../../../generated/protocol';

export const seatRadius = 3.7;
export const spectatorFov = 56;
export const cameraSpeedRange = { min: .5, max: 2, step: .25, initial: 1 };

export const centeredLook = { yaw: 0, pitch: -20, lean: 0 };
export const tableRadius = 3.08;
export const tableHeight = .92;
export const standeeBaseHeight = .58;
const tableEndInset = .9;
const outsideLeanDistance = 1.5;
const standeeClearanceRadius = tableRadius + .56;
const degrees = Math.PI / 180;
const maxYaw = 100, minPitch = -85, maxPitch = 8;
const lookStep = 5, maxWirePitch = Math.floor(maxPitch / lookStep) * lookStep;

export function playerCameraPosition({ angle }: { angle: number }, seatCount: number) {
  const radius = Math.max(3.95, 3.7 + Math.min(3, Math.max(0, seatCount - 4)) * .2);
  return { x: Math.sin(angle) * radius, y: 2.4, z: Math.cos(angle) * radius };
}

export const standeeLabelHeight = 2.39;

export function playerFov(aspect: number, seatCount: number) {
  if (!Number.isFinite(aspect) || aspect <= 0) return spectatorFov;
  const camera = playerCameraPosition({ angle: 0 }, seatCount);
  const pitch = -centeredLook.pitch * Math.PI / 180;
  const side = Math.max(0, ...tableSeats(seatCount).slice(1).map(seat =>
    Math.abs(seat.x) / ((camera.z - seat.z) * Math.cos(pitch) + (camera.y - standeeLabelHeight) * Math.sin(pitch))));
  // Both sides need space for the name labels at the closest seats.
  return Math.max(seatCount === 4 ? 58 : 56, 2 * Math.atan(side / (.86 * aspect)) * 180 / Math.PI);
}

function quantizeAngle(value: number, min: number, max: number, fallback: number) {
  const rounded = Math.round(value / lookStep) * lookStep;
  return Number.isNaN(rounded) ? fallback : Math.max(min, Math.min(max, rounded)) || 0;
}

export function quantizeCameraLook(look: typeof centeredLook): BangCameraLook {
  return {
    yaw: quantizeAngle(look.yaw, -maxYaw, maxYaw, centeredLook.yaw),
    pitch: quantizeAngle(look.pitch, minPitch, maxWirePitch, centeredLook.pitch),
    lean: Math.round(clampLean(look.lean) * 10),
  };
}

export function readCameraLook(presence: GameTablePresence | undefined): typeof centeredLook | undefined {
  if (presence?.game !== 'bang' || !presence.payload) return;
  const { yaw, pitch, lean } = presence.payload;
  const look = { yaw, pitch, lean: lean / 10 };
  const quantized = quantizeCameraLook(look);
  if (quantized.yaw === yaw && quantized.pitch === pitch && quantized.lean === lean) return look;
}

export function clampLean(lean: number) {
  return Math.max(0, Math.min(1, lean)) || 0;
}

function leanOffset(x: number, z: number, heading: number, lean: number) {
  const dx = -Math.sin(heading), dz = -Math.cos(heading);
  const along = x * dx + z * dz;
  const disc = along * along - (x * x + z * z - tableRadius * tableRadius);
  const halfChord = along < 0 && disc > 0 ? Math.sqrt(disc) : 0;
  const farInset = -along + halfChord - tableEndInset;
  // Blend into the shorter outside reach so turning across a tangent does not jump.
  const across = Math.min(1, halfChord / .25);
  const distance = clampLean(lean) * (outsideLeanDistance + (farInset - outsideLeanDistance) * across);
  return { x: dx * distance, z: dz * distance, distance };
}

export function leanedCameraPosition(origin: ReturnType<typeof playerCameraPosition>, angle: number, yaw: number, lean: number) {
  const offset = leanOffset(origin.x, origin.z, angle - yaw * degrees, lean);
  return {
    x: origin.x + offset.x,
    y: Math.max(tableHeight + .62, origin.y - offset.distance * .18),
    z: origin.z + offset.z,
  };
}

export function standeeLook(look: typeof centeredLook, seatCount: number) {
  const lean = clampLean(look.lean);
  const origin = playerCameraPosition({ angle: 0 }, seatCount);
  const offset = leanOffset(origin.x, origin.z, -look.yaw * degrees, lean);
  const x = offset.x;
  const z = offset.z + (origin.z - seatRadius) * lean;
  const radius = Math.hypot(x, seatRadius + z);
  // Lift the standee before the bottom of the tilted frame reaches the rim.
  const lift = clampLean((seatRadius - radius) / (seatRadius - standeeClearanceRadius));
  const pitch = look.pitch - centeredLook.pitch - lean * 12;
  return {
    yaw: Math.max(-60, Math.min(60, -look.yaw)) * degrees || 0,
    pitch: Math.max(-20, Math.min(20, pitch)) * degrees || 0,
    x: x || 0,
    y: (tableHeight + .05 - standeeBaseHeight) * lift,
    z: z || 0,
  };
}

export function readCameraSpeed(stored: string | null) {
  const { min, max, step, initial } = cameraSpeedRange;
  const speed = stored?.trim() ? Number(stored) : NaN;
  return Number.isFinite(speed) ? Math.min(max, Math.max(min, Math.round(speed / step) * step)) : initial;
}

export function canRotatePointer({ pointerType, button, isPrimary }: Pick<PointerEvent, 'pointerType' | 'button' | 'isPrimary'>) {
  return isPrimary && button === (pointerType === 'mouse' ? 2 : 0);
}

export function rotateLook(look: typeof centeredLook, yaw: number, pitch: number) {
  return {
    ...look,
    yaw: Math.min(maxYaw, Math.max(-maxYaw, look.yaw + yaw)),
    pitch: Math.min(maxPitch, Math.max(minPitch, look.pitch + pitch)),
  };
}

export function tableSeats(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const angle = index * 2 * Math.PI / count;
    return { angle, x: Math.sin(angle) * seatRadius, z: Math.cos(angle) * seatRadius };
  });
}

export function followTurnYaw(
  seat: ReturnType<typeof tableSeats>[number] | undefined,
  target: ReturnType<typeof tableSeats>[number] | undefined,
  yaw: number,
  { allowed, now, lastManual, seatCount, lean = 0 }: { allowed: boolean; now: number; lastManual: number; seatCount: number; lean?: number },
) {
  if (!allowed || lean > 0 || !seat || !target || seat.angle === target.angle || now - lastManual < 4000) return null;
  const camera = playerCameraPosition(seat, seatCount);
  const heading = Math.atan2(camera.x - target.x, camera.z - target.z);
  const offset = (seat.angle - heading) * 180 / Math.PI;
  const bearing = ((offset % 360 + 540) % 360) - 180;
  return Math.max(-100, Math.min(100, yaw + Math.max(-35, Math.min(35, bearing - yaw))));
}
