import { useFrame } from '@react-three/fiber';
import { useMemo } from 'react';
import type { RefObject } from 'react';
import { Vector3 } from 'three';
import type { Object3D } from 'three';
import { projectedBounds, projectedEquipmentFaces } from './projection';

export type SceneModels = Map<string, { object: Object3D; width: number; height: number }>;
const quadCorners = [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]];

export function bindSceneTarget(models: SceneModels, key: string, width: number, height: number) {
  return (object: Object3D | null) => {
    if (object) models.set(key, { object, width, height });
    else models.delete(key);
  };
}

export default function ProjectTargets({ layer, models }: { layer: RefObject<HTMLDivElement | null>; models: SceneModels }) {
  const corners = useMemo(() => Array.from({ length: 4 }, () => new Vector3()), []);
  useFrame(({ camera, size }) => {
    if (!layer.current) return;
    camera.updateMatrixWorld();
    for (const node of layer.current.querySelectorAll<HTMLElement>('[data-scene-target]')) {
      const model = models.get(node.dataset.sceneTarget!);
      let rect = null;
      if (model) {
        model.object.updateWorldMatrix(true, false);
        corners.forEach((point, index) => {
          const [x, y] = quadCorners[index];
          point.set(x * model.width, y * model.height, 0)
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
      node.style.setProperty('--scene-depth', String(Math.round((1 - rect.depth) * 10000)));
      if (node.dataset.cardId !== undefined) {
        projectedEquipmentFaces.set(node, rect.face);
        node.style.setProperty('--scene-face', `polygon(${rect.face.map(({ x, y }) => `${x * 100}% ${y * 100}%`).join(', ')})`);
      }
    }
  });
  return null;
}
