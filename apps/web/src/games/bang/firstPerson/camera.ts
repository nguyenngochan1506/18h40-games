export const seatRadius = 3.7;

export const centeredLook = { yaw: 0, pitch: -15 };

export function canRotatePointer({ pointerType, button, isPrimary }: Pick<PointerEvent, 'pointerType' | 'button' | 'isPrimary'>) {
  return isPrimary && button === (pointerType === 'mouse' ? 2 : 0);
}

export function rotateLook(look: typeof centeredLook, yaw: number, pitch: number) {
  return {
    yaw: Math.min(100, Math.max(-100, look.yaw + yaw)),
    pitch: Math.min(0, Math.max(-65, look.pitch + pitch)),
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
  { allowed, now, lastManual }: { allowed: boolean; now: number; lastManual: number },
) {
  if (!allowed || !seat || !target || seat.angle === target.angle || now - lastManual < 4000) return null;
  const heading = Math.atan2(seat.x - target.x, seat.z - target.z);
  const offset = (seat.angle - heading) * 180 / Math.PI;
  const bearing = ((offset % 360 + 540) % 360) - 180;
  return Math.max(-100, Math.min(100, yaw + Math.max(-35, Math.min(35, bearing - yaw))));
}
