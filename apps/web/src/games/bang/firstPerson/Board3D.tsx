import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps, ReactNode, RefObject } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { BackSide, Color, PCFShadowMap, SRGBColorSpace } from 'three';
import type { Group, MeshBasicMaterial } from 'three';
import type { CardId, GameSeat, PublicPlayer, SpectatorView } from '../../../generated/protocol.ts';
import Board from '../Board';
import { cardFace } from '../cardCatalog';
import { orderedEquipment } from '../equipment';
import { roles } from '../i18n';
import { backFiles, cardArt, characterFiles } from '../scene/assetMap';
import type { FxBatch } from '../fx/fx';
import { selectGameView } from '../state';
import { canRotatePointer, centeredLook, followTurnYaw, rotateLook, seatRadius, tableSeats } from './camera';
import { cueProgress, equipmentRadius, eyeHeight, pileOffset, tableHeight } from './sceneFx';
import type { SceneCue, SeatPosition } from './sceneFx';
import { useSceneFx } from './useSceneFx';
import GameFx3D from './GameFx3D';
import PrintedFace from './PrintedFace';
import ProjectTargets, { bindSceneTarget } from './ProjectTargets';
import type { SceneModels } from './ProjectTargets';
import { projectedEquipmentAt } from './projection';
import { sceneQuality } from './sceneQuality';
import './firstPerson.css';

const degrees = Math.PI / 180;
const faceTint = new Color('#fff0da'), deadTint = new Color('#83918f'), hitTint = new Color('#ff3422');
const arrowLook = {
  ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 5], ArrowDown: [0, -5],
} as const;
const shadowSettings = { type: PCFShadowMap, autoUpdate: false, needsUpdate: true };

function woodGrain() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const colors = ['#8c5c3c', '#986545', '#8d5a3a', '#a16b48'];
  for (let x = 0; x < canvas.width; x += 2) {
    const plank = Math.floor(x / 32);
    ctx.fillStyle = colors[plank % colors.length];
    ctx.fillRect(x, 0, 2, canvas.height);
    ctx.fillStyle = `rgba(48, 24, 15, ${x % 32 === 0 ? .58 : .04 + .16 * Math.abs(Math.sin(x * 17))})`;
    ctx.fillRect(x, 0, 1, canvas.height);
  }
  return canvas;
}

function feltTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = '#405647';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 2) {
    ctx.fillStyle = y % 6 === 0 ? '#4d6253' : '#374b3e';
    for (let x = y % 4; x < 128; x += 4) ctx.fillRect(x, y, 2, 1);
  }
  return canvas;
}

type CameraControl = {
  look: typeof centeredLook;
  follow: { from: number; to: number; startedAt: number } | null;
  lastManual: number;
};

function TableCamera({ seat, control, explosion }: { seat?: SeatPosition; control: RefObject<CameraControl>; explosion?: SceneCue }) {
  useFrame(({ camera, invalidate }) => {
    if (!seat) {
      camera.position.set(0, 8.7, 6.1);
      camera.lookAt(0, tableHeight, 0);
      return;
    }
    const current = control.current;
    const now = performance.now();
    if (current.follow) {
      const { from, to, startedAt } = current.follow;
      const progress = Math.min(1, (now - startedAt) / 580);
      current.look = { ...current.look, yaw: from + (to - from) * (1 - (1 - progress) ** 3) };
      if (progress < 1) invalidate(); else current.follow = null;
    }
    const p = explosion ? cueProgress(explosion, now) : 1;
    const shake = Math.sin(p * 48) * (1 - p) * .033;
    camera.position.set(seat.x + Math.cos(seat.angle) * shake, eyeHeight + shake * .4, seat.z - Math.sin(seat.angle) * shake);
    camera.rotation.set(current.look.pitch * degrees, (seat.angle - current.look.yaw * degrees), 0, 'YXZ');
  }, -2);
  return null;
}

function TableCard({ id, x = 0, y = 0, register }: { id: CardId | null; x?: number; y?: number; register?: (object: Group | null) => void }) {
  const face = id === null ? undefined : cardFace(id);
  const file = id !== null && face ? cardArt(id, face.kind) : backFiles.card;
  return <group ref={register} position={[x, y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
    <PrintedFace file={file} width={.39} height={.60} />
  </group>;
}

function TableSeat({ player, nickname, seat, own, turn, labels, cues, models }: {
  player: PublicPlayer; nickname: string; seat: SeatPosition; own: boolean; turn: boolean; labels: RefObject<HTMLDivElement>; cues: SceneCue[]; models: SceneModels;
}) {
  const equipment = orderedEquipment(player.in_play);
  const gap = Math.min(.44, 1.48 / Math.max(1, equipment.length - 1));
  const standee = useRef<Group>(null), face = useRef<MeshBasicMaterial>(null), frame = useRef<MeshBasicMaterial>(null);
  const damage = cues.find(cue => cue.kind === 'damage' && cue.to === player.id && cue.playing);
  const eliminated = cues.find(cue => cue.kind === 'eliminate' && cue.to === player.id);
  useFrame(() => {
    if (!standee.current) return;
    const now = performance.now();
    const fall = eliminated ? eliminated.playing ? cueProgress(eliminated, now) : 0 : player.alive ? 0 : 1;
    const hit = damage ? cueProgress(damage, now) : 1;
    standee.current.position.x = Math.sin(hit * 45) * (1 - hit) * .085;
    standee.current.rotation.x = fall * fall * 1.24;
    if (face.current) {
      face.current.opacity = 1 - fall * .58;
      face.current.color.copy(faceTint).lerp(deadTint, fall).lerp(hitTint, 1 - hit);
    }
    if (frame.current) frame.current.opacity = 1 - fall * .64;
  }, -1);
  const registerSeat = bindSceneTarget(models, `seat-${player.id}`, own ? .66 : 1.08, own ? .28 : 1.64);
  return <group rotation={[0, seat.angle, 0]}>
    <group position={[0, 0, seatRadius]}>
      {turn && player.alive && <mesh position={[0, .012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[.64, .73, 32]} /><meshBasicMaterial color="#e2ad54" transparent opacity={.75} depthWrite={false} />
      </mesh>}
      <mesh castShadow position={[0, .25, 0]}><boxGeometry args={[.72, .50, .66]} /><meshStandardMaterial color="#4c2b1d" /></mesh>
      <mesh castShadow position={[0, .75, .30]}><boxGeometry args={[.70, .56, .10]} /><meshStandardMaterial color="#683e28" roughness={.79} /></mesh>
      {!own && <>
        <group ref={standee} position={[0, .58, 0]}>
          <mesh ref={registerSeat} position={[0, .82, 0]}><boxGeometry args={[1.08, 1.64, .05]} /><meshBasicMaterial ref={frame} transparent color={turn ? '#b7864b' : '#674329'} /></mesh>
          <group position={[0, .82, -.03]} rotation={[0, Math.PI, 0]}>
            <PrintedFace file={characterFiles[player.character]} width={1.00} height={1.55} material={face} />
          </group>
        </group>
        <Html center portal={labels} position={[0, player.alive || eliminated ? 2.39 : 1.52, 0]} zIndexRange={[1, 0]} className="first-person-label">
          <strong>{nickname}</strong>
          <span>{Math.max(0, player.health)}/{player.max_health} máu{player.role ? ` · ${roles[player.role].name}` : ''}</span>
        </Html>
      </>}
    </group>
    {own && <group ref={registerSeat} position={[0, 1.25, 2.22]} />}
    <group position={[0, tableHeight + .01, equipmentRadius]}>
      {equipment.map((id, index) => <TableCard key={id} id={id} x={(index - (equipment.length - 1) / 2) * gap}
        y={index * .001} register={bindSceneTarget(models, `card-${player.id}-${id}`, .39, .60)} />)}
    </group>
  </group>;
}

function SaloonTable({ table, seats, positions, viewer, control, labels, cues, models, quality }: {
  table: SpectatorView; seats: GameSeat[]; positions: ReadonlyMap<number, SeatPosition>; viewer: number | null;
  control: RefObject<CameraControl>; labels: RefObject<HTMLDivElement>; cues: SceneCue[];
  models: SceneModels; quality: ReturnType<typeof sceneQuality>;
}) {
  const own = viewer === null ? undefined : positions.get(viewer);
  const explosion = cues.find(cue => cue.kind === 'explosion' && cue.to === viewer && cue.playing);
  const [wood] = useState(woodGrain);
  const [felt] = useState(feltTexture);
  return <>
    <TableCamera seat={own} control={control} explosion={explosion} />
    <color attach="background" args={['#271914']} />
    <fog attach="fog" args={['#271914', 10, 21]} />
    <ambientLight color="#ffe6bd" intensity={1.45} />
    <spotLight color="#ffd3a6" position={[0, 3.4, -.42]} intensity={38} angle={.98} penumbra={.52}
      castShadow={quality.shadows} shadow-mapSize={[512, 512]} shadow-normalBias={.025} shadow-radius={2} />
    <group position={[0, 3.66, -.42]}>
      <mesh position={[0, .84, 0]}><cylinderGeometry args={[.018, .018, 1.64, 8]} /><meshStandardMaterial color="#2d2019" /></mesh>
      <mesh position={[0, .13, 0]}><cylinderGeometry args={[.16, .26, .12, 12]} /><meshStandardMaterial color="#715031" roughness={.58} /></mesh>
      <mesh><cylinderGeometry args={[.11, .14, .26, 12]} /><meshBasicMaterial color="#ffc476" /></mesh>
      <mesh position={[0, -.14, 0]}><cylinderGeometry args={[.17, .13, .075, 12]} /><meshStandardMaterial color="#715031" /></mesh>
    </group>
    <mesh position={[0, 3, 0]}>
      <cylinderGeometry args={[8.3, 8.3, 6, 4, 1, true]} />
      <meshStandardMaterial side={BackSide} color="#684838">
        <canvasTexture attach="map" args={[wood]} colorSpace={SRGBColorSpace} />
      </meshStandardMaterial>
    </mesh>
    <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[40, 40]} /><meshStandardMaterial color="#39251d" />
    </mesh>
    <mesh position={[0, .43, 0]}>
      <cylinderGeometry args={[.36, .61, .86, 12]} /><meshStandardMaterial color="#50301e" />
    </mesh>
    <mesh castShadow receiveShadow position={[0, tableHeight - .09, 0]}>
      <cylinderGeometry args={[3.08, 3.08, .18, 64]} />
      <meshStandardMaterial roughness={.68}>
        <canvasTexture attach="map" args={[wood]} colorSpace={SRGBColorSpace} />
      </meshStandardMaterial>
    </mesh>
    <mesh ref={bindSceneTarget(models, 'table', 3.3, 3.3)} receiveShadow
      position={[0, tableHeight + .004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <circleGeometry args={[2.74, 64]} />
      <meshStandardMaterial roughness={.97}><canvasTexture attach="map" args={[felt]} colorSpace={SRGBColorSpace} /></meshStandardMaterial>
    </mesh>
    <mesh position={[0, tableHeight, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[2.91, 3.01, 64]} /><meshStandardMaterial color="#382119" polygonOffset polygonOffsetFactor={-1} />
    </mesh>
    {seats.map(seat => {
      const player = table.players.find(player => player.id === seat.player_id);
      const position = positions.get(seat.player_id);
      return player && position && <TableSeat key={seat.player_id} player={player} nickname={seat.nickname} seat={position}
        own={seat.player_id === viewer} turn={!table.winner && table.turn.player === player.id} labels={labels} cues={cues} models={models} />;
    })}
    <group position={[0, tableHeight, 0]} rotation={[0, own?.angle ?? 0, 0]}>
      {table.draw_count > 0 && <>
        <mesh position={[-pileOffset, .04, 0]}><boxGeometry args={[.39, .08, .60]} /><meshStandardMaterial color="#cba97b" /></mesh>
        <TableCard id={null} x={-pileOffset} y={.081} />
      </>}
      {table.discard_count > 0 && <>
        <mesh position={[pileOffset, .017, 0]}><boxGeometry args={[.39, .034, .60]} /><meshStandardMaterial color="#a7845d" /></mesh>
        <TableCard id={table.discard_top} x={pileOffset} y={.035} />
      </>}
    </group>
    <GameFx3D cues={cues} seats={positions} viewer={viewer} labels={labels} confetti={quality.confetti} />
  </>;
}

function FirstPersonScene({ table, seats, viewer, you, hand, batch, setupBatch, effectsEnabled, targets, onContextLost }: {
  table: SpectatorView; seats: GameSeat[]; viewer: number | null; you: number | null; batch: FxBatch | null;
  hand: CardId[]; setupBatch: FxBatch | null; effectsEnabled: boolean; targets: ReactNode; onContextLost: () => void;
}) {
  const control = useRef<CameraControl>({ look: centeredLook, follow: null, lastManual: -Infinity });
  const invalidateScene = useRef<(() => void) | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null!);
  const targetLayer = useRef<HTMLDivElement>(null);
  const [models] = useState<SceneModels>(() => new Map());
  const [rendererReady, setRendererReady] = useState(false);
  const [quality] = useState(() => {
    const device = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    return sceneQuality({ cores: device.hardwareConcurrency, memory: device.deviceMemory, saveData: device.connection?.saveData });
  });
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const positions = useMemo(() => {
    const layout = tableSeats(seats.length);
    return new Map(seats.map((seat, index) => [seat.player_id, layout[index]]));
  }, [seats]);
  const own = viewer === null ? undefined : positions.get(viewer);
  const canLook = !!own;
  const { allowMotion, cues } = useSceneFx(batch, { players: table.players, seats, you, waiting: table.waiting }, effectsEnabled, { batch: rendererReady ? setupBatch : null, hand });
  const turn = table.winner ? null : table.turn.player;
  const previousTurn = useRef(turn);
  useLayoutEffect(() => { invalidateScene.current?.(); }, [targets]);
  useLayoutEffect(() => {
    const camera = control.current;
    if (!allowMotion) camera.follow = null;
    if (previousTurn.current === turn) return;
    previousTurn.current = turn;
    const now = performance.now();
    const yaw = followTurnYaw(own, turn === null ? undefined : positions.get(turn), camera.look.yaw,
      { allowed: allowMotion && !drag.current, now, lastManual: camera.lastManual });
    camera.follow = yaw === null || yaw === camera.look.yaw ? null : { from: camera.look.yaw, to: yaw, startedAt: now };
    if (camera.follow) invalidateScene.current?.();
  }, [turn, own, positions, allowMotion]);

  const manualLook = (look: typeof centeredLook) => {
    control.current = { look, follow: null, lastManual: performance.now() };
    invalidateScene.current?.();
  };
  useEffect(() => {
    const element = surface.current;
    element?.addEventListener('webglcontextlost', onContextLost, true);
    return () => element?.removeEventListener('webglcontextlost', onContextLost, true);
  }, [onContextLost]);

  return <div className="first-person-scene">
    <div className="first-person-viewport" ref={surface} role={canLook ? 'group' : undefined} tabIndex={canLook ? 0 : undefined}
      aria-label={canLook ? 'Góc nhìn thứ nhất. Giữ chuột phải và kéo, kéo bằng cảm ứng hoặc dùng phím mũi tên để xoay.' : undefined}
      aria-keyshortcuts={canLook ? 'ArrowLeft ArrowRight ArrowUp ArrowDown' : undefined}
      onKeyDown={event => {
        const movement = arrowLook[event.key as keyof typeof arrowLook];
        if (!canLook || !movement || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        manualLook(rotateLook(control.current.look, movement[0], movement[1]));
      }}
      onContextMenu={event => { if (event.button === 2) event.preventDefault(); }}
      onPointerDown={event => {
        if (!canLook || !canRotatePointer(event)) return;
        if (event.pointerType !== 'mouse' && (event.target as Element).closest('button')) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        manualLook(control.current.look);
      }}
      onPointerMove={event => {
        const last = drag.current;
        if (!last || last.id !== event.pointerId) return;
        if (event.pointerType === 'mouse' && !(event.buttons & 2)) {
          drag.current = null;
          event.currentTarget.releasePointerCapture(event.pointerId);
          return;
        }
        drag.current = { id: last.id, x: event.clientX, y: event.clientY };
        manualLook(rotateLook(control.current.look, (last.x - event.clientX) * .22, (event.clientY - last.y) * .22));
      }}
      // A second finger's implicit capture can end on this surface too; only the rotating pointer may stop the drag.
      onLostPointerCapture={event => { if (drag.current?.id === event.pointerId) drag.current = null; }}>
      <div className="first-person-canvas" aria-hidden="true">
        <div className="first-person-labels" ref={labels} />
        <Canvas frameloop="demand" dpr={[1, quality.maxDpr]} shadows={quality.shadows ? shadowSettings : false}
          camera={{ fov: 54, near: .05, far: 28 }} onCreated={({ invalidate, scene }) => {
            invalidateScene.current = invalidate;
            // Wait for the first draw so a cold renderer does not consume the deal's flight time.
            const afterRender = scene.onAfterRender;
            scene.onAfterRender = (...args) => {
              afterRender.apply(scene, args);
              scene.onAfterRender = afterRender;
              setRendererReady(true);
            };
          }}>
          <SaloonTable table={table} seats={seats} positions={positions} viewer={viewer} control={control} labels={labels} cues={cues} models={models} quality={quality} />
          <ProjectTargets layer={targetLayer} models={models} />
        </Canvas>
      </div>
      <div className="first-person-targets" ref={targetLayer} role="group" aria-label="Người chơi và trang bị trên bàn"
        onClickCapture={event => {
          const button = (event.target as Element).closest('.projected-equipment');
          if (!button || !event.detail) return;
          const nearest = projectedEquipmentAt(event.currentTarget, { x: event.clientX, y: event.clientY });
          if (nearest === button) return;
          event.stopPropagation();
          nearest?.focus({ preventScroll: true });
          nearest?.click();
        }}>{targets}</div>
    </div>
    {canLook && <button type="button" className="action secondary first-person-reset" onClick={() => {
      manualLook(centeredLook);
      surface.current?.focus({ preventScroll: true });
    }}>Nhìn về giữa bàn</button>}
  </div>;
}

export default function Board3D({ onContextLost, ...props }: ComponentProps<typeof Board> & { onContextLost: () => void }) {
  const { table, you, hand } = selectGameView(props.game.view);
  const viewer = props.viewer === undefined ? you : props.viewer;
  return <Board {...props} firstPersonScene={(effectsEnabled, targets) => <FirstPersonScene table={table} seats={props.game.seats}
    viewer={viewer} you={you} hand={hand} batch={props.fxBatch ?? null} setupBatch={props.soundBatch ?? null}
    effectsEnabled={effectsEnabled} targets={targets} onContextLost={onContextLost} />} />;
}
