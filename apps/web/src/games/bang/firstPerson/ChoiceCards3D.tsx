import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { MathUtils, Vector3 } from 'three';
import type { Group, MeshBasicMaterial } from 'three';
import { cardFace } from '../cardCatalog';
import { backFiles, cardArt } from '../scene/assetMap';
import PrintedFace, { cardSlabGeometry } from './PrintedFace';
import { bindSceneTarget } from './ProjectTargets';
import type { SceneModels } from './ProjectTargets';
import type { SceneChoice } from './sceneChoices';
import type { ScenePoint } from './sceneFx';
import { tableHeight } from './camera';

type TrayProps = { items: SceneChoice[]; models: SceneModels; layer: RefObject<HTMLDivElement | null>; labels: RefObject<HTMLDivElement>; draw: ScenePoint; reduced: boolean; front?: boolean };
type ChoicePose = { width: number; height: number; x: number; y: number; row: number };
const depth = .035;

function ChoiceCard({ choice, index, pose, models, layer, labels, draw, reduced, front }: Omit<TrayProps, 'items'> & { choice: SceneChoice; index: number; pose: ChoicePose }) {
  const node = useRef<Group>(null), border = useRef<MeshBasicMaterial>(null);
  const [from, at] = useMemo(() => [new Vector3(), new Vector3()], []);
  const began = useRef<number | null>(null);
  const key = `choice-${choice.key}`;
  const register = bindSceneTarget(models, key, pose.width, pose.height, depth);
  const face = choice.card === null ? undefined : cardFace(choice.card);
  const file = choice.card !== null && face ? cardArt(choice.card, face.kind) : backFiles.card;
  const slot = choice.storeSlot ?? choice.handSlot;
  const caption = slot === undefined ? choice.caption ?? (choice.card === null && choice.pick ? choice.label : undefined) : slot + 1;
  useFrame(({ invalidate }, delta) => {
    const card = node.current;
    if (!card?.parent) return;
    const now = performance.now();
    began.current ??= now;
    const flight = reduced || front ? 1 : MathUtils.clamp((now - began.current - Math.min(index, 8) * 22) / 300, 0, 1);
    const button = layer.current?.querySelector(`[data-scene-target="${key}"]`);
    card.visible = !button?.hasAttribute('data-receive-source');
    const hovered = button?.hasAttribute('data-scene-hover');
    const lift = choice.picked ? .14 : hovered ? .08 : 0;
    const y = reduced || Math.abs(card.position.y - pose.y - lift) < .001 ? pose.y + lift
      : MathUtils.damp(card.position.y, pose.y + lift, 28, Math.min(delta, 1 / 30));
    if (flight < 1) {
      card.parent.worldToLocal(from.set(...draw));
      at.set(pose.x, pose.y + lift, -pose.row * .075);
      card.position.copy(from.lerp(at, 1 - (1 - flight) ** 3));
      card.position.y += Math.sin(Math.PI * flight) * .16;
      card.scale.setScalar(.6 + .4 * flight);
      invalidate();
    } else {
      card.position.set(pose.x, y, -pose.row * .075);
      card.scale.setScalar(1);
      if (y !== pose.y + lift) invalidate();
    }
    border.current?.color.set(choice.picked ? '#ffdb7b' : hovered ? '#d39452' : '#6f4b2b');
  });
  return <group ref={el => { node.current = el; register(el); }} rotation={[-.12, 0, 0]} position={[pose.x, pose.y, -pose.row * .075]}>
    <mesh geometry={cardSlabGeometry(pose.width, pose.height, depth)}><meshBasicMaterial ref={border} color="#6f4b2b" /></mesh>
    <group position={[0, 0, depth / 2 + .001]}><PrintedFace file={file} width={pose.width - .034} height={pose.height - .034} /></group>
    <group rotation={[0, Math.PI, 0]}>
      <group position={[0, 0, depth / 2 + .001]}><PrintedFace file={backFiles.card} width={pose.width - .034} height={pose.height - .034} /></group>
    </group>
    {caption !== undefined && <Html center portal={labels} position={[0, -pose.height / 2 + .055, .055]} className="first-person-choice-label" zIndexRange={[3, 2]}>
      {caption}
    </Html>}
  </group>;
}

export default function ChoiceCards3D({ items, location = [0, .98, 0], ...scene }: TrayProps & { location?: ScenePoint }) {
  const tray = useRef<Group>(null);
  const point = useMemo(() => new Vector3(), []);
  const lines = Math.ceil(items.length / 8), columns = Math.ceil(items.length / Math.max(1, lines));
  const width = Math.min(.5, 3.4 / Math.max(1, columns), .95 / Math.max(1, lines));
  const height = width * 1.55;
  const framed = items.some(item => item.pick);
  const halfWidth = (columns * (width + .055) - .055) / 2;
  const fullHeight = lines * (height + .08) + .14;
  useFrame(({ camera, size }) => {
    const group = tray.current;
    if (!group) return;
    group.position.set(...location);
    group.rotation.set(0, Math.atan2(camera.position.x - location[0], camera.position.z - location[2]), 0);
    group.scale.setScalar(1);
    if (!framed) return;
    camera.updateMatrixWorld();
    group.updateWorldMatrix(true, false);
    const centreVisible = [-halfWidth, halfWidth].every(x => [0, fullHeight].every(y => {
      point.set(x, y, 0).applyMatrix4(group.matrixWorld).project(camera);
      return Math.abs(point.x) < .94 && point.y > -.72 && point.y < .88 && Math.abs(point.z) < 1;
    }));
    if (centreVisible && !scene.front) return;

    const downward = Math.max(.01, -camera.getWorldDirection(point).y);
    const distance = Math.min(1.10, Math.max(.35, (camera.position.y - tableHeight) * .56 / downward));
    const viewHeight = distance / camera.projectionMatrix.elements[5];
    const scale = Math.min(1, viewHeight * .60 * size.width / size.height / halfWidth, viewHeight * (scene.front ? .70 : .84) / fullHeight);
    group.position.copy(camera.localToWorld(point.set(0, viewHeight * (scene.front ? .18 : .37) - fullHeight * scale / 2, -distance)));
    group.quaternion.copy(camera.quaternion);
    group.scale.setScalar(scale);
  }, -1);
  return <group ref={tray} position={location}>
    {items.map((choice, index) => {
      const row = Math.floor(index / columns);
      const column = index % columns;
      const count = Math.min(columns, items.length - row * columns);
      return <ChoiceCard key={choice.key} choice={choice} index={index} {...scene} pose={{
        width, height, x: (column - (count - 1) / 2) * (width + .055),
        y: (lines - row - .5) * (height + .08), row,
      }} />;
    })}
  </group>;
}
