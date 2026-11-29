type Point = { x: number; y: number };
type FacePoint = Point & { z: number };

export const projectedFaces = new WeakMap<Element, FacePoint[][]>();

const boxFaces = [
  [0, 1, 2, 3], [4, 5, 6, 7],
  [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7],
];

export function projectedBounds(corners: FacePoint[], width: number, height: number) {
  if ((corners.length !== 4 && corners.length !== 8)
    || corners.some(point => !Number.isFinite(point.x + point.y + point.z) || Math.abs(point.z) > 1)) return null;
  const pixels = corners.map(({ x, y, z }) => ({ x: (x + 1) * width / 2, y: (1 - y) * height / 2, z }));
  const left = Math.max(0, Math.min(...pixels.map(point => point.x)));
  const right = Math.min(width, Math.max(...pixels.map(point => point.x)));
  const top = Math.max(0, Math.min(...pixels.map(point => point.y)));
  const bottom = Math.min(height, Math.max(...pixels.map(point => point.y)));
  if (right - left < 2 || bottom - top < 2) return null;
  const depth = corners.reduce((sum, point) => sum + point.z, 0) / corners.length;
  const points = pixels.map(({ x, y, z }) => ({ x: (x - left) / (right - left), y: (y - top) / (bottom - top), z }));
  const box = points.length === 8;
  const outline = box ? convexHull(points) : points;
  if (outline.length < 3) return null;
  const faces = box ? boxFaces.map(face => face.map(index => points[index])) : [points];
  return { left, top, width: right - left, height: bottom - top, depth, outline, faces };
}

function cross(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function convexHull(points: FacePoint[]) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  function chain(order: FacePoint[]) {
    const edge: FacePoint[] = [];
    for (const point of order) {
      while (edge.length >= 2 && cross(edge[edge.length - 2], edge[edge.length - 1], point) <= 0) edge.pop();
      edge.push(point);
    }
    return edge.slice(0, -1);
  }
  return [...chain(sorted), ...chain(sorted.reverse())];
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

export function nearestProjectedTarget<T extends HTMLElement>(nodes: ArrayLike<T>, point: Point) {
  let nearest: T | null = null;
  let nearestDepth = Infinity;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i];
    const faces = projectedFaces.get(node);
    if (!faces) continue;
    const rect = node.getBoundingClientRect();
    const x = (point.x - rect.left) / rect.width, y = (point.y - rect.top) / rect.height;
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) continue;
    // An outline has no single plane, so compare depths across its projected surfaces.
    for (const face of faces) {
      const depth = projectedDepthAt(face, { x, y });
      if (depth !== null && depth < nearestDepth) {
        nearest = node;
        nearestDepth = depth;
      }
    }
  }
  return nearest;
}

export function projectedTargetAt(layer: Element, point: Point) {
  return nearestProjectedTarget(layer.querySelectorAll<HTMLButtonElement>('[data-scene-shape]:not([data-offscreen], :disabled)'), point);
}
