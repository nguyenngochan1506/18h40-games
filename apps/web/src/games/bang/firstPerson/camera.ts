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
