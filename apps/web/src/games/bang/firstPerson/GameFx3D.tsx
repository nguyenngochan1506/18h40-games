import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import { AdditiveBlending, Color, Object3D, Quaternion, Vector3 } from 'three';
import type { BufferGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial } from 'three';
import { cardFace } from '../cardCatalog';
import { backFiles, cardArt } from '../scene/assetMap';
import PrintedFace from './PrintedFace';
import DynamiteModel from './DynamiteModel';
import { anchorPosition, cueProgress, cueTarget, tableHeight } from './sceneFx';
import type { SceneCue, ScenePoint, SeatPosition } from './sceneFx';
import type { SceneModels } from './ProjectTargets';

type OrbMesh = Mesh<BufferGeometry, MeshBasicMaterial>;
const up = new Vector3(0, 1, 0);
const confettiColors = ['#e8bb51', '#b54037', '#5c9679', '#f1ddab'].map(color => new Color(color));

function useCueFrame(cue: SceneCue, draw: (progress: number) => void) {
  useFrame(({ invalidate }) => {
    const progress = cueProgress(cue, performance.now());
    draw(progress);
    if (progress < 1) invalidate();
  });
}

function FlyingCard({ cue, from, to, models }: { cue: SceneCue; from: ScenePoint; to: ScenePoint; models: SceneModels }) {
  const card = useRef<Group>(null);
  const [source, target, size, rotation] = useMemo(() => [new Vector3(), new Vector3(), new Vector3(), new Quaternion()] as const, []);
  const face = cue.card === undefined ? undefined : cardFace(cue.card);
  const file = face && cue.card !== undefined ? cardArt(cue.card, face.kind) : backFiles.card;
  useCueFrame(cue, progress => {
    const mesh = card.current;
    if (!mesh) return;
    const hand = models.get(`hand-${cue.card}`)?.object ?? models.get('hand')?.object;
    const handFrom = cue.from === 'hand' ? hand : undefined;
    const handTo = cue.to === 'hand' ? hand : undefined;
    if (handFrom) handFrom.getWorldPosition(source); else source.set(...from);
    if (handTo) handTo.getWorldPosition(target); else target.set(...to);
    mesh.visible = progress < 1;
    const arc = Math.sin(Math.PI * progress);
    const lift = Math.min(.95, Math.hypot(target.x - source.x, target.z - source.z) * .22 + .26);
    mesh.position.copy(source).lerp(target, progress);
    mesh.position.y += lift * arc;
    mesh.rotation.set(-Math.PI / 2 + arc * .6, arc * .22, progress * .65);
    const attached = handFrom ?? handTo;
    const attachment = handFrom ? (1 - progress) ** 2 : progress ** 2;
    if (attached) {
      mesh.quaternion.slerp(attached.getWorldQuaternion(rotation), attachment);
      mesh.scale.setScalar(1 + (attached.getWorldScale(size).y / .60 - 1) * attachment);
    }
  });
  const printed = <PrintedFace file={file} width={.39} height={.60} />;
  return <group ref={card} position={from}>
    {cue.fuse ? <DynamiteModel rotation={[Math.PI / 2, Math.PI / 2, 0]} fallback={printed} /> : printed}
  </group>;
}

function Shot({ cue, from, to }: { cue: SceneCue; from: ScenePoint; to: ScenePoint }) {
  const trail = useRef<OrbMesh>(null), muzzle = useRef<OrbMesh>(null), smoke = useRef<OrbMesh>(null);
  const aim = useMemo(() => {
    const direction = new Vector3(...to).sub(new Vector3(...from));
    return { length: direction.length(), rotation: new Quaternion().setFromUnitVectors(up, direction.normalize()) };
  }, [from, to]);
  useCueFrame(cue, progress => {
    if (trail.current) {
      const reach = Math.min(1, progress * 3);
      trail.current.scale.y = Math.max(.001, aim.length * reach);
      trail.current.position.y = aim.length * reach / 2;
      trail.current.material.opacity = Math.max(0, .85 - 1.4 * progress);
    }
    if (muzzle.current) {
      muzzle.current.scale.setScalar(.38 + progress);
      muzzle.current.material.opacity = Math.max(0, 1 - 4 * progress);
    }
    if (smoke.current) {
      smoke.current.position.y = progress * .8;
      smoke.current.scale.setScalar(.55 + progress * 1.6);
      smoke.current.material.opacity = Math.sin(Math.PI * progress) * .38;
    }
  });
  return <group position={from}>
    <group quaternion={aim.rotation}>
      <mesh ref={trail}><cylinderGeometry args={[.018, .04, 1, 6]} /><meshBasicMaterial color="#ffb441" transparent opacity={0} depthWrite={false} blending={AdditiveBlending} /></mesh>
    </group>
    <mesh ref={muzzle}><sphereGeometry args={[.22, 10, 8]} /><meshBasicMaterial color="#ffc268" transparent opacity={0} depthWrite={false} blending={AdditiveBlending} /></mesh>
    <mesh ref={smoke}><sphereGeometry args={[.18, 8, 6]} /><meshBasicMaterial color="#978778" transparent opacity={0} depthWrite={false} /></mesh>
  </group>;
}

function Flash({ cue, at, labels }: { cue: SceneCue; at: ScenePoint; labels: RefObject<HTMLDivElement> }) {
  const light = useRef<OrbMesh>(null), smoke = useRef<OrbMesh>(null);
  const explosion = cue.kind === 'explosion';
  const dynamite = useRef<Group>(null);
  const color = cue.kind === 'heal' || cue.result === 'good' ? '#aeee76'
    : cue.kind === 'damage' || cue.result === 'bad' ? '#f7503b'
    : cue.kind === 'deflect' ? '#fff0ac' : '#ffaa53';
  useCueFrame(cue, progress => {
    if (dynamite.current) dynamite.current.visible = progress < .25;
    if (light.current) {
      light.current.scale.setScalar(.25 + progress * (explosion ? 1.8 : 1.15));
      light.current.material.opacity = Math.sin(Math.PI * progress) * (explosion ? .85 : .67);
    }
    if (smoke.current) {
      smoke.current.position.y = progress * .85;
      smoke.current.scale.setScalar(.35 + progress * 1.9);
      smoke.current.material.opacity = Math.sin(Math.PI * progress) * .56;
    }
  });
  return <group position={at}>
    {explosion && <group ref={dynamite} position={[0, -.22, 0]}>
      <DynamiteModel />
    </group>}
    <mesh ref={light}><sphereGeometry args={[explosion ? .52 : .23, 12, 8]} /><meshBasicMaterial color={color} transparent opacity={0} depthWrite={false} blending={AdditiveBlending} /></mesh>
    {explosion && <mesh ref={smoke}><sphereGeometry args={[.42, 9, 7]} /><meshBasicMaterial color="#675246" transparent opacity={0} depthWrite={false} /></mesh>}
    {cue.label && <Html center portal={labels} position={[0, explosion ? .55 : .31, 0]} zIndexRange={[3, 2]} className="first-person-fx-label">{cue.label}</Html>}
  </group>;
}

function Confetti({ cue, count }: { cue: SceneCue; count: number }) {
  const pieces = useRef<InstancedMesh>(null);
  const dummy = useMemo(() => new Object3D(), []);
  useLayoutEffect(() => {
    const mesh = pieces.current;
    if (!mesh) return;
    for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, confettiColors[i % confettiColors.length]);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, []);
  useCueFrame(cue, progress => {
    const mesh = pieces.current;
    if (!mesh) return;
    mesh.visible = progress < 1;
    for (let i = 0; i < mesh.count; i++) {
      const angle = i * 2.39996;
      const distance = (.85 + i % 5 * .49) * progress;
      dummy.position.set(Math.cos(angle) * distance, tableHeight + (1.3 + i % 4 * .31) * Math.sin(Math.PI * progress), Math.sin(angle) * distance);
      dummy.rotation.set(angle + progress * 7, progress * 3, i);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={pieces} args={[undefined, undefined, count]} frustumCulled={false}><boxGeometry args={[.08, .035, .012]} /><meshBasicMaterial /></instancedMesh>;
}

export default function GameFx3D({ cues, seats, viewer, labels, confetti, models }: {
  cues: SceneCue[]; seats: ReadonlyMap<number, SeatPosition>; viewer: number | null; labels: RefObject<HTMLDivElement>; confetti: number; models: SceneModels;
}) {
  return <>{cues.filter(cue => cue.playing).map(cue => {
    const from = anchorPosition(cue.from, seats, viewer);
    const to = anchorPosition(cueTarget(cue), seats, viewer);
    switch (cue.kind) {
      case 'card':
      case 'equip':
      case 'jail':
        return <FlyingCard key={cue.key} cue={cue} from={from} to={to} models={models} />;
      case 'shot': return <Shot key={cue.key} cue={cue} from={from} to={to} />;
      case 'win': return <Confetti key={cue.key} cue={cue} count={confetti} />;
      default: {
        const at = typeof cue.to === 'number' && (cue.kind === 'heal' || cue.kind === 'damage')
          ? anchorPosition(`health-${cue.to}`, seats, viewer) : to;
        return <Flash key={cue.key} cue={cue} at={at} labels={labels} />;
      }
    }
  })}</>;
}
