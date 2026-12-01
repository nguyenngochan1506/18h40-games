export const handDistance = 1.15;
export const handCardWidth = .65;
export const handCardDepth = .035;

export function handCardPose(index: number, count: number, span: number, aspect: number, lift: 'none' | 'hover' | 'picked' = 'none', compact = 0) {
  const offset = index - (count - 1) / 2;
  const base = span * Math.min(.16, aspect * .21);
  const scale = base * (1 - .46 * compact);
  const step = Math.min(scale * .57, span * Math.min(.44, aspect * .53) / Math.max(1, count - 1));
  const angle = -Math.max(-.20, Math.min(.20, offset * .048));
  const extra = lift === 'picked' ? .23 : lift === 'hover' ? .14 : 0;
  const z = -handDistance + index / Math.max(1, count) * .032 + extra * .46;
  const perspective = -z / handDistance;
  return {
    x: offset * step * perspective,
    y: (span * (-.394 - .081 * compact - Math.min(.014, offset * offset * .0011)) + base * extra / 2 + (lift === 'picked' ? span * .016 : 0)) * perspective,
    z,
    angle,
    scale: scale * (1 + extra) * perspective,
  };
}
