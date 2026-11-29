type Point = { x: number; y: number };
type FacePoint = Point & { z: number };

export const projectedEquipmentFaces = new WeakMap<Element, FacePoint[]>();

export function projectedBounds(corners: FacePoint[], width: number, height: number) {
  if (corners.length !== 4 || corners.some(point => !Number.isFinite(point.x + point.y + point.z) || Math.abs(point.z) > 1)) return null;
  const pixels = corners.map(({ x, y, z }) => ({ x: (x + 1) * width / 2, y: (1 - y) * height / 2, z }));
  const left = Math.max(0, Math.min(...pixels.map(point => point.x)));
  const right = Math.min(width, Math.max(...pixels.map(point => point.x)));
  const top = Math.max(0, Math.min(...pixels.map(point => point.y)));
  const bottom = Math.min(height, Math.max(...pixels.map(point => point.y)));
  if (right - left < 2 || bottom - top < 2) return null;
  const depth = corners.reduce((sum, point) => sum + point.z, 0) / corners.length;
  const face = pixels.map(({ x, y, z }) => ({ x: (x - left) / (right - left), y: (y - top) / (bottom - top), z }));
  return { left, top, width: right - left, height: bottom - top, depth, face };
}

function cross(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function pointInProjectedFace(face: readonly FacePoint[], point: Point) {
  let orientation = 0;
  for (let i = 0; i < face.length; i++) {
    const side = Math.sign(cross(face[i], face[(i + 1) % face.length], point));
    if (!side) continue;
    if (orientation && side !== orientation) return false;
    orientation = side;
  }
  return orientation !== 0;
}

export function projectedDepthAt(face: readonly FacePoint[], point: Point) {
  if (!pointInProjectedFace(face, point)) return null;
  const [a, b, c] = face;
  const area = cross(a, b, c);
  if (area === 0) return null;
  // NDC depth varies linearly across a projected plane in screen space.
  return a.z + (cross(a, point, c) * (b.z - a.z) + cross(a, b, point) * (c.z - a.z)) / area;
}

export function nearestProjectedEquipment<T extends HTMLElement>(nodes: ArrayLike<T>, point: Point) {
  let nearest: T | null = null;
  let nearestDepth = Infinity;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    const face = projectedEquipmentFaces.get(node);
    if (!face) continue;
    const rect = node.getBoundingClientRect();
    const x = (point.x - rect.left) / rect.width, y = (point.y - rect.top) / rect.height;
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) continue;
    const depth = projectedDepthAt(face, { x, y });
    if (depth !== null && depth < nearestDepth) {
      nearest = node;
      nearestDepth = depth;
    }
  }
  return nearest;
}

export function projectedEquipmentAt(layer: Element, point: Point) {
  return nearestProjectedEquipment(layer.querySelectorAll<HTMLButtonElement>('.projected-equipment:not([data-offscreen], :disabled)'), point);
}
