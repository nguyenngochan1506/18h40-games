import type { BangCameraLook, GameTablePresence } from '../../../generated/protocol';

export const seatRadius = 3.7;
export const spectatorFov = 56;
export const cameraSpeedRange = { min: .5, max: 2, step: .25, initial: 1 };

export const centeredLook = { yaw: 0, pitch: -20, dx: 0, dz: 0 };
export const tableRadius = 3.08;
export const tableHeight = .92;
export const standeeBaseHeight = .58;
const walkRadius = tableRadius - .9;
const seatHalfWidth = .65;
const maxRise = .6;
const riseDistance = 3.5;
type CameraOffset = Pick<typeof centeredLook, 'dx' | 'dz'>;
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
    dx: clamp(Math.round(look.dx * 10) || 0, -22, 22),
    dz: clamp(Math.round(look.dz * 10) || 0, -65, 0),
  };
}

export function readCameraLook(presence: GameTablePresence | undefined): typeof centeredLook | undefined {
  if (presence?.game !== 'bang' || !presence.payload) return;
  const { yaw, pitch, dx, dz } = presence.payload;
  const look = { yaw, pitch, dx: dx / 10, dz: dz / 10 };
  const quantized = quantizeCameraLook(look);
  if (quantized.yaw === yaw && quantized.pitch === pitch && quantized.dx === dx && quantized.dz === dz) return look;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function clampCameraOffset({ dx, dz }: CameraOffset, seatCount: number): CameraOffset {
  const seat = playerCameraPosition({ angle: 0 }, seatCount).z;
  const x = Math.abs(dx), z = seat + dz;
  const length = Math.hypot(x, z);
  if (length <= walkRadius) return { dx, dz };

  // Join the table circle to the seat with tangent sides so movement can slide along the perimeter.
  const seatSquared = seat * seat + seatHalfWidth * seatHalfWidth;
  const tangentLength = Math.sqrt(seatSquared - walkRadius * walkRadius);
  const tangentX = walkRadius * (walkRadius * seatHalfWidth + tangentLength * seat) / seatSquared;
  const tangentZ = walkRadius * (walkRadius * seat - tangentLength * seatHalfWidth) / seatSquared;
  const sideX = seatHalfWidth - tangentX, sideZ = seat - tangentZ;
  if (z >= tangentZ && z <= seat && x <= tangentX + sideX * (z - tangentZ) / sideZ) return { dx, dz };

  const t = clamp(((x - tangentX) * sideX + (z - tangentZ) * sideZ) / (sideX * sideX + sideZ * sideZ), 0, 1);
  const candidates = [
    { x: x * walkRadius / length, z: z * walkRadius / length },
    { x: tangentX + t * sideX, z: tangentZ + t * sideZ },
    { x: Math.min(x, seatHalfWidth), z: seat },
  ];
  const distance = (point: typeof candidates[number]) => Math.hypot(point.x - x, point.z - z);
  const closest = candidates.reduce((best, point) => distance(point) < distance(best) ? point : best);
  return { dx: Math.sign(dx) * closest.x || 0, dz: Math.min(0, closest.z - seat) };
}

export function moveLook(look: typeof centeredLook, forward: number, right: number, seatCount: number) {
  const angle = look.yaw * degrees;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const dx = look.dx + sin * forward + cos * right;
  const dz = look.dz - cos * forward + sin * right;
  return { ...look, ...clampCameraOffset({ dx: Math.abs(dx) < 1e-9 ? 0 : dx, dz: Math.abs(dz) < 1e-9 ? 0 : dz }, seatCount) };
}

function cameraRise(distance: number) {
  const progress = clamp(distance / riseDistance, 0, 1);
  return maxRise * progress * progress * (3 - 2 * progress);
}

export function movedCameraPosition(origin: ReturnType<typeof playerCameraPosition>, angle: number, { dx, dz }: CameraOffset) {
  return {
    x: origin.x + dx * Math.cos(angle) + dz * Math.sin(angle),
    y: origin.y + cameraRise(Math.hypot(dx, dz)),
    z: origin.z - dx * Math.sin(angle) + dz * Math.cos(angle),
  };
}

export function standeeLook(look: typeof centeredLook, seatCount: number) {
  const { dx: x, dz } = clampCameraOffset(look, seatCount);
  const origin = playerCameraPosition({ angle: 0 }, seatCount);
  const distance = Math.hypot(x, dz);
  const z = dz + (origin.z - seatRadius) * Math.min(1, distance);
  const radius = Math.hypot(x, seatRadius + z);
  // Lift the standee before the bottom of the tilted frame reaches the rim.
  const clearance = (tableHeight + .05 - standeeBaseHeight) *
    clamp((seatRadius - radius) / (seatRadius - standeeClearanceRadius), 0, 1);
  const pitch = look.pitch - centeredLook.pitch - 12 * Math.min(1, distance / (origin.z + walkRadius));
  return {
    yaw: clamp(-look.yaw, -60, 60) * degrees || 0,
    pitch: clamp(pitch, -20, 20) * degrees || 0,
    x,
    y: Math.max(clearance, cameraRise(distance)),
    z,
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
  { allowed, now, lastManual, seatCount, dx = 0, dz = 0 }: { allowed: boolean; now: number; lastManual: number; seatCount: number; dx?: number; dz?: number },
) {
  if (!allowed || dx !== 0 || dz !== 0 || !seat || !target || seat.angle === target.angle || now - lastManual < 4000) return null;
  const camera = playerCameraPosition(seat, seatCount);
  const heading = Math.atan2(camera.x - target.x, camera.z - target.z);
  const offset = (seat.angle - heading) * 180 / Math.PI;
  const bearing = ((offset % 360 + 540) % 360) - 180;
  return Math.max(-100, Math.min(100, yaw + Math.max(-35, Math.min(35, bearing - yaw))));
}
