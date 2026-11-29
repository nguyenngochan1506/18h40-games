import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type { RefObject } from 'react';
import { MathUtils, PerspectiveCamera } from 'three';
import type { Group, MeshBasicMaterial } from 'three';
import type { CardId } from '../../../generated/protocol';
import { cardFace } from '../cardCatalog';
import { tableHeight } from './camera';
import { cardArt } from '../scene/assetMap';
import { handCardDepth, handCardPose, handCardWidth, handDistance } from './handLayout';
import PrintedFace, { cardSlabGeometry } from './PrintedFace';
import { bindSceneTarget } from './ProjectTargets';
import type { SceneModels } from './ProjectTargets';
import type { SceneCue } from './sceneFx';

type HandScene = { layer: RefObject<HTMLDivElement | null>; models: SceneModels; reduced: boolean; origin: { x: number; z: number } };

function frustumHeight(camera: PerspectiveCamera) {
  return 2 * Math.tan(camera.fov * Math.PI / 360) * handDistance;
}

function compactHand(camera: PerspectiveCamera, origin: HandScene['origin']) {
  return MathUtils.clamp((Math.hypot(camera.position.x - origin.x, camera.position.z - origin.z) - .08) / .72, 0, 1);
}

function HeldCard({ id, file, index, count, arriving, layer, models, reduced, origin }: HandScene & { id: CardId; file: string; index: number; count: number; arriving: boolean }) {
  const node = useRef<Group>(null);
  const frame = useRef<MeshBasicMaterial>(null);
  const placed = useRef(false);
  const key = `hand-${id}`;
  const register = bindSceneTarget(models, key, handCardWidth, 1, handCardDepth);
  useFrame(({ camera, invalidate }, delta) => {
    const card = node.current;
    if (!card || !(camera instanceof PerspectiveCamera)) return;
    const button = layer.current?.querySelector<HTMLButtonElement>(`[data-scene-target="${key}"]`);
    const picked = button?.classList.contains('is-picked');
    const hovered = button?.hasAttribute('data-scene-hover');
    card.visible = !!button && !arriving && !button.matches('.card-dragging,.card-returning,.card-flight-source');
    const pose = handCardPose(index, count, frustumHeight(camera), camera.aspect, picked ? 'picked' : hovered ? 'hover' : 'none', compactHand(camera, origin));
    const ease = (value: number, target: number) => {
      if (reduced || !placed.current || Math.abs(value - target) < .001) return target;
      invalidate();
      return MathUtils.damp(value, target, 18, Math.min(delta, 1 / 30));
    };
    card.position.set(ease(card.position.x, pose.x), ease(card.position.y, pose.y), ease(card.position.z, pose.z));
    card.rotation.z = ease(card.rotation.z, pose.angle);
    card.scale.setScalar(ease(card.scale.x, pose.scale));
    frame.current?.color.set(picked ? '#ffda8d' : hovered ? '#b98549' : '#6f4b2b');
    placed.current = true;
  }, -1);
  return <group ref={element => { node.current = element; register(element); }}>
    <mesh geometry={cardSlabGeometry(handCardWidth, 1, handCardDepth)}><meshBasicMaterial ref={frame} color="#6f4b2b" /></mesh>
    <group position={[0, 0, handCardDepth / 2 + .001]}>
      <PrintedFace file={file} width={handCardWidth - .026} height={.974} />
    </group>
  </group>;
}

export default function CameraHand({ hand, cues, jailed, ...scene }: HandScene & { hand: CardId[]; cues: SceneCue[]; jailed: boolean }) {
  const rig = useRef<Group>(null), anchor = useRef<Group>(null);
  const registerAnchor = bindSceneTarget(scene.models, 'hand', 0, 0);
  useFrame(({ camera }) => {
    if (!rig.current || !anchor.current || !(camera instanceof PerspectiveCamera)) return;
    rig.current.position.copy(camera.position);
    rig.current.quaternion.copy(camera.quaternion);
    // Keep flight anchors above the table at low camera heights without changing the fan's screen size.
    const aboveTable = (camera.position.y - tableHeight - .12) / 1.35;
    rig.current.scale.setScalar(jailed ? .18 : Math.min(1, aboveTable));
    const pose = handCardPose(0, 1, frustumHeight(camera), camera.aspect, 'none', compactHand(camera, scene.origin));
    anchor.current.position.set(pose.x, pose.y, pose.z);
    anchor.current.scale.setScalar(pose.scale);
  }, -1);
  return <group ref={rig}>
    <group ref={element => { anchor.current = element; registerAnchor(element); }} />
    {hand.map((id, index) => {
      const face = cardFace(id);
      return face && <HeldCard key={id} {...scene} id={id} file={cardArt(id, face.kind)} index={index} count={hand.length}
        arriving={cues.some(cue => cue.kind === 'card' && cue.card === id && cue.to === 'hand')} />;
    })}
  </group>;
}
