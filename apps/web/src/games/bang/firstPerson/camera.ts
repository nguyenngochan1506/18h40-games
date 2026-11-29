import type { BangCameraLook, GameTablePresence } from '../../../generated/protocol';

export const seatRadius = 3.7;
export const spectatorFov = 56;
export const cameraSpeedRange = { min: .5, max: 2, step: .25, initial: 1 };

export const centeredLook = { yaw: 0, pitch: -20 };
const maxYaw = 100, minPitch = -85, maxPitch = 8;
const lookStep = 5, maxWirePitch = Math.floor(maxPitch / lookStep) * lookStep;

export function playerCameraPosition({ angle }: { angle: number }, seatCount: number) {
  const radius = Math.max(4.25, 4 + Math.min(3, Math.max(0, seatCount - 4)) * .2);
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

export function quantizeCameraLook(look: BangCameraLook): BangCameraLook {
  return {
    yaw: quantizeAngle(look.yaw, -maxYaw, maxYaw, centeredLook.yaw),
    pitch: quantizeAngle(look.pitch, minPitch, maxWirePitch, centeredLook.pitch),
  };
}

export function readCameraLook(presence: GameTablePresence | undefined): BangCameraLook | undefined {
  if (presence?.game !== 'bang') return;
  const look = presence.payload;
  if (!look || !Number.isInteger(look.yaw) || !Number.isInteger(look.pitch)) return;
  const quantized = quantizeCameraLook(look);
  if (quantized.yaw === look.yaw && quantized.pitch === look.pitch) return look;
}

export function standeeLook(look: BangCameraLook = centeredLook) {
  return {
    yaw: Math.max(-60, Math.min(60, -look.yaw)) * Math.PI / 180 || 0,
    pitch: Math.max(-20, Math.min(20, look.pitch - centeredLook.pitch)) * Math.PI / 180,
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
  { allowed, now, lastManual, seatCount }: { allowed: boolean; now: number; lastManual: number; seatCount: number },
) {
  if (!allowed || !seat || !target || seat.angle === target.angle || now - lastManual < 4000) return null;
  const camera = playerCameraPosition(seat, seatCount);
  const heading = Math.atan2(camera.x - target.x, camera.z - target.z);
  const offset = (seat.angle - heading) * 180 / Math.PI;
  const bearing = ((offset % 360 + 540) % 360) - 180;
  return Math.max(-100, Math.min(100, yaw + Math.max(-35, Math.min(35, bearing - yaw))));
}
