import { useFrame } from '@react-three/fiber';
import { useMemo } from 'react';
import type { RefObject } from 'react';
import { Vector3 } from 'three';
import type { Object3D } from 'three';
import { projectedBounds, projectedFaces } from './projection';

export type SceneModels = Map<string, { object: Object3D; width: number; height: number; depth: number }>;
const quadCorners = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]];

export function bindSceneTarget(models: SceneModels, key: string, width: number, height: number, depth = 0) {
  return (object: Object3D | null) => {
    if (object) models.set(key, { object, width, height, depth });
    else models.delete(key);
  };
}

export default function ProjectTargets({ layer, models }: { layer: RefObject<HTMLDivElement | null>; models: SceneModels }) {
  const [planeCorners, boxCorners] = useMemo(() => [4, 8].map(length => Array.from({ length }, () => new Vector3())), []);
  useFrame(({ camera, size }) => {
    if (!layer.current) return;
    camera.updateMatrixWorld();
    for (const node of layer.current.querySelectorAll<HTMLElement>('[data-scene-target]')) {
      // Motion owns the dragged card until it returns to its projected position.
      if (node.matches('.projected-hand-card:is(.card-dragging,.card-returning)')) continue;
      const model = models.get(node.dataset.sceneTarget!);
      let rect = null;
      if (model?.object.visible) {
        model.object.updateWorldMatrix(true, false);
        const corners = model.depth ? boxCorners : planeCorners;
        corners.forEach((point, index) => {
          const [x, y] = quadCorners[index % 4];
          point.set(x * model.width, y * model.height, (index < 4 ? -.5 : .5) * model.depth)
            .applyMatrix4(model.object.matrixWorld).project(camera);
        });
        rect = projectedBounds(corners, size.width, size.height);
      }
      node.toggleAttribute('data-offscreen', !rect);
      if (!rect) continue;
      node.style.setProperty('--scene-x', `${rect.left}px`);
      node.style.setProperty('--scene-y', `${rect.top}px`);
      node.style.setProperty('--scene-w', `${rect.width}px`);
      node.style.setProperty('--scene-h', `${rect.height}px`);
      node.style.setProperty('--scene-depth', String(Math.round((1 - rect.depth) * 1000000)));
      if (node.hasAttribute('data-scene-shape')) {
        projectedFaces.set(node, rect.faces);
        node.style.setProperty('--scene-face', `polygon(${rect.outline.map(({ x, y }) => `${x * 100}% ${y * 100}%`).join(', ')})`);
      }
    }
  });
  return null;
}
