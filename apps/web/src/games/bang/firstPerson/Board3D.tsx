import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentProps, ReactNode, RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, Hud } from '@react-three/drei';
import { BackSide, Color, MathUtils, PCFShadowMap, PerspectiveCamera, SRGBColorSpace, Vector3 } from 'three';
import type { Camera, Group, MeshBasicMaterial, MeshStandardMaterial, Object3D } from 'three';
import type { BangCameraLook, CardId, GameSeat, PublicPlayer, SpectatorView } from '../../../generated/protocol.ts';
import type { GameBoardProps } from '../../types';
import type { TablePresence } from '../../../shared/tablePresence';
import VoiceIcon from '../../../shared/VoiceIcon';
import type { MemberVoice } from '../../../shared/MemberList';
import Board from '../Board';
import { cardFace } from '../cardCatalog';
import { orderedEquipment } from '../equipment';
import { roles } from '../i18n';
import { backFiles, cardArt, characterFiles } from '../scene/assetMap';
import type { FxBatch } from '../fx/fx';
import { selectGameView } from '../state';
import { cameraSpeedRange, canRotatePointer, centeredLook, followTurnYaw, moveLook, movedCameraPosition, playerCameraPosition, playerFov, quantizeCameraLook, readCameraLook, readCameraSpeed, rotateLook, seatRadius, spectatorFov, standeeBaseHeight, standeeLabelHeight, standeeLook, tableRadius, tableSeats } from './camera';
import { listenForLeanWheel } from './cameraInput';
import { anchorPosition, cueProgress, equipmentRadius, pileOffset, tableHeight } from './sceneFx';
import type { SceneCue, SeatPosition } from './sceneFx';
import { useSceneFx } from './useSceneFx';
import GameFx3D from './GameFx3D';
import DynamiteModel from './DynamiteModel';
import CameraHand from './CameraHand';
import ChoiceCards3D from './ChoiceCards3D';
import type { SceneChoice } from './sceneChoices';
import PrintedFace, { CardShadow, cardSlabGeometry, FaceAnisotropy } from './PrintedFace';
import ProjectTargets, { bindSceneTarget } from './ProjectTargets';
import type { SceneModels } from './ProjectTargets';
import ProjectedTargetLayer from './ProjectedTargetLayer';
import { sceneQuality } from './sceneQuality';
import WallPhotos, { PhotoTargets, PhotoViewer } from './WallPhotos';
import { availablePhotoFiles } from '../scene/assetMap';
import './firstPerson.css';

const degrees = Math.PI / 180;
const standeeDepth = .10;
const cameraSpeedKey = '18h40.bang.camera-speed';
const spectatorCamera = { x: 0, y: 8.7, z: 6.1 };
const faceTint = new Color('#fff0da'), deadTint = new Color('#83918f'), hitTint = new Color('#ff3422');
const arrowLook = {
  ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 5], ArrowDown: [0, -5],
} as const;
const keyboardMove = { w: [.1, 0], s: [-.1, 0], a: [0, -.1], d: [0, .1] } as const;
// The room is a 4-sided cylinder, so each wall's centre sits at 8.3·cos45° ≈ 5.87 on the diagonals.
const sconces = [[-3.95, -3.95], [3.95, -3.95], [-3.95, 3.95], [3.95, 3.95]] as const;
const shadowSettings = { type: PCFShadowMap, autoUpdate: false, needsUpdate: true };
const noSubscription = () => () => {};
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every(id => b.has(id));
function selectSceneVoice(voice: MemberVoice | undefined) {
  let previous: { available?: boolean; ownMic: boolean; speakers: ReadonlySet<string>; micOn: ReadonlySet<string> } = { ownMic: false, speakers: new Set(), micOn: new Set() };
  return () => {
    const state = voice?.snapshot();
    const speakers = new Set(state?.speakers), micOn = new Set(state?.micOn), ownMic = state?.mic === 'on';
    if (previous.available !== state?.available || previous.ownMic !== ownMic || !sameSet(speakers, previous.speakers) || !sameSet(micOn, previous.micOn))
      previous = { available: state?.available, ownMic, speakers, micOn };
    return previous;
  };
}
type SeatStatus = 'offline' | 'speaking' | 'muted';
const dynamiteSource = 'https://sketchfab.com/3d-models/tnt-dynamite-bundle-stylized-low-poly-game-ready-422881bf69d04437acd3a86748e41a63';

function SpeakingIcon() {
  return <span className="first-person-speaking" role="img" aria-label="Đang nói" title="Đang nói"><VoiceIcon name="audio" /></span>;
}
const seatStatusIcon = {
  speaking: <SpeakingIcon />,
  muted: <span className="first-person-speaking seat-status-muted" role="img" aria-label="Tắt mic" title="Tắt mic"><VoiceIcon name="muted" /></span>,
  offline: <span className="first-person-speaking seat-status-offline" role="img" aria-label="Mất kết nối" title="Mất kết nối"><VoiceIcon name="unplugged" /></span>,
};

function isJailed(player: PublicPlayer) {
  return player.alive && player.in_play.some(id => cardFace(id)?.kind === 'jail');
}

function JailCage({ viewer = false }: { viewer?: boolean }) {
  const halfWidth = viewer ? .80 : .72;
  const halfDepth = viewer ? .64 : .54;
  const bottom = viewer ? .45 : .51, top = viewer ? 3.04 : 2.31;
  const middle = (top + bottom) / 2;
  const barWidth = viewer ? .028 : .045;
  const metal = { color: '#54504b', roughness: .58, metalness: .4, emissive: '#302b27', emissiveIntensity: viewer ? .48 : 0 };
  return <group>
    {[-halfDepth, halfDepth].map(z => <group key={z} position={[0, 0, z]}>
      {[-1, -.64, -.31, .31, .64, 1].map(column => <mesh key={column} position={[column * halfWidth, middle, 0]}>
        <boxGeometry args={[barWidth, top - bottom, barWidth]} /><meshStandardMaterial {...metal} />
      </mesh>)}
      {[bottom, top].map(y => <mesh key={y} position={[0, y, 0]}>
        <boxGeometry args={[halfWidth * 2 + .04, .06, .06]} /><meshStandardMaterial {...metal} />
      </mesh>)}
    </group>)}
    {[-halfWidth, halfWidth].map(x => <group key={x} position={[x, 0, 0]}>
      {(viewer ? [-.34, .34] : [0]).map(row => <mesh key={row} position={[0, middle, row * halfDepth]}>
        <boxGeometry args={[barWidth, top - bottom, barWidth]} /><meshStandardMaterial {...metal} />
      </mesh>)}
      {[bottom, top].map(y => <mesh key={y} position={[0, y, 0]}>
        <boxGeometry args={[.06, .06, halfDepth * 2]} /><meshStandardMaterial {...metal} />
      </mesh>)}
    </group>)}
  </group>;
}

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

function TableCamera({ seat, seatCount, origin, control, explosion, reduced }: {
  seat?: SeatPosition; seatCount: number; origin: typeof spectatorCamera; control: RefObject<CameraControl>; explosion?: SceneCue; reduced: boolean;
}) {
  const offset = useRef({ dx: 0, dz: 0 });
  const { width, height } = useThree(state => state.size);
  const fov = useMemo(() => seat ? playerFov(width / Math.max(1, height), seatCount) : spectatorFov, [seat, width, height, seatCount]);
  useFrame(({ camera, invalidate }, delta) => {
    if (camera instanceof PerspectiveCamera && camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    if (!seat) {
      camera.position.set(origin.x, origin.y, origin.z);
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
    const { dx, dz } = current.look;
    offset.current.dx = reduced ? dx : easePose(offset.current.dx, dx, delta);
    offset.current.dz = reduced ? dz : easePose(offset.current.dz, dz, delta);
    if (offset.current.dx !== dx || offset.current.dz !== dz) invalidate();
    const position = movedCameraPosition(origin, seat.angle, offset.current);
    const p = explosion ? cueProgress(explosion, now) : 1;
    const shake = Math.sin(p * 48) * (1 - p) * .033;
    camera.position.set(position.x + Math.cos(seat.angle) * shake, position.y + shake * .4, position.z - Math.sin(seat.angle) * shake);
    camera.rotation.set(current.look.pitch * degrees, (seat.angle - current.look.yaw * degrees), 0, 'YXZ');
  }, -2);
  return null;
}

function TableCard({ id, x = 0, y = 0, register }: { id: CardId | null; x?: number; y?: number; register?: (object: Group | null) => void }) {
  const face = id === null ? undefined : cardFace(id);
  const file = id !== null && face ? cardArt(id, face.kind) : backFiles.card;
  return <group ref={register} position={[x, y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
    <CardShadow width={.39} height={.60} />
    <PrintedFace file={file} width={.39} height={.60} />
  </group>;
}

function easePose(current: number, target: number, delta: number) {
  return Math.abs(current - target) < .002 ? target : MathUtils.damp(current, target, 12, Math.min(delta, 1 / 30));
}

function TableSeat({ player, nickname, seat, seatCount, own, turn, status, labels, cues, models, tablePresence, handChoice, choiceDone }: {
  player: PublicPlayer; nickname: string; seat: SeatPosition; seatCount: number; own: boolean; turn: boolean; status?: SeatStatus; labels: RefObject<HTMLDivElement>; cues: SceneCue[]; models: SceneModels; tablePresence?: TablePresence;
  handChoice?: SceneChoice; choiceDone: boolean;
}) {
  const equipment = orderedEquipment(player.in_play);
  const jailed = isJailed(player);
  const gap = Math.min(.44, 1.48 / Math.max(1, equipment.length - 1));
  const pose = useRef<Group>(null), standee = useRef<Group>(null), face = useRef<MeshBasicMaterial>(null), reverse = useRef<MeshBasicMaterial>(null), frame = useRef<MeshStandardMaterial>(null);
  const shown = useRef(centeredLook);
  const label = useRef<HTMLDivElement>(null);
  const labelPoint = useMemo(() => new Vector3(), []);
  const positionLabel = (object: Object3D, camera: Camera, size: { width: number; height: number }) => {
    const point = labelPoint.setFromMatrixPosition(object.matrixWorld).project(camera);
    const x = (1 + point.x) * size.width / 2, y = (1 - point.y) * size.height / 2;
    if (y >= 74 || !standee.current || !labels.current || !label.current) return [x, y];
    standee.current.localToWorld(point.set(0, .82, 0)).project(camera);
    if (Math.abs(point.x) > 1.1 || Math.abs(point.y) > 1.1 || point.z < -1 || point.z > 1) return [x, y];
    const heading = labels.current.closest('.board-scene')?.querySelector('.board-heading');
    const top = heading ? heading.getBoundingClientRect().bottom - labels.current.getBoundingClientRect().top : 20;
    return [x, Math.max(y, top + 4 + label.current.offsetHeight / 2)];
  };
  const damage = cues.find(cue => cue.kind === 'damage' && cue.to === player.id && cue.playing);
  const eliminated = cues.find(cue => cue.kind === 'eliminate' && cue.to === player.id);
  const offline = status === 'offline';
  const invalidateSeat = useThree(state => state.invalidate);
  useEffect(() => invalidateSeat(), [offline, invalidateSeat]);
  useFrame(({ invalidate }, delta) => {
    if (!standee.current || !pose.current) return;
    const now = performance.now();
    const fall = eliminated ? eliminated.playing ? cueProgress(eliminated, now) : 0 : player.alive ? 0 : 1;
    const hit = damage ? cueProgress(damage, now) : 1;
    standee.current.position.x = Math.sin(hit * 45) * (1 - hit) * (jailed ? .025 : .085);
    const look = player.alive ? readCameraLook(tablePresence?.get(player.id)) ?? centeredLook : centeredLook;
    shown.current = {
      yaw: easePose(shown.current.yaw, look.yaw, delta),
      pitch: easePose(shown.current.pitch, look.pitch, delta),
      dx: easePose(shown.current.dx, look.dx, delta),
      dz: easePose(shown.current.dz, look.dz, delta),
    };
    const { x, y, z, yaw, pitch } = standeeLook(shown.current, seatCount);
    pose.current.position.set(x, y, z);
    standee.current.rotation.x = fall * fall * 1.24 + pitch * (1 - fall);
    standee.current.rotation.y = yaw;
    if (shown.current.yaw !== look.yaw || shown.current.pitch !== look.pitch || shown.current.dx !== look.dx || shown.current.dz !== look.dz) invalidate();
    for (const material of [face.current, reverse.current]) {
      if (!material) continue;
      material.opacity = 1 - fall * .58;
      material.color.copy(faceTint).lerp(deadTint, Math.max(fall, offline ? .6 : 0)).lerp(hitTint, 1 - hit);
    }
    if (frame.current) frame.current.opacity = 1 - fall * .64;
  }, -1);
  const registerSeat = bindSceneTarget(models, `seat-${player.id}`, own ? .66 : 1.08, own ? .28 : 1.64, own ? 0 : standeeDepth);
  return <group rotation={[0, seat.angle, 0]}>
    <group position={[0, 0, seatRadius]}>
      {turn && player.alive && <mesh position={[0, .012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[.64, .73, 32]} /><meshBasicMaterial color="#e2ad54" transparent opacity={.75} depthWrite={false} />
      </mesh>}
      <mesh castShadow position={[0, .25, 0]}><boxGeometry args={[.72, .50, .66]} /><meshStandardMaterial color="#4c2b1d" /></mesh>
      <mesh castShadow position={[0, .75, .30]}><boxGeometry args={[.70, .56, .10]} /><meshStandardMaterial color="#683e28" roughness={.79} /></mesh>
      {!own && <group ref={pose}>
        <group ref={standee} position={[0, standeeBaseHeight, 0]} rotation={[0, 0, 0, 'YXZ']}>
          <mesh ref={registerSeat} position={[0, .82, 0]} receiveShadow geometry={cardSlabGeometry(1.08, 1.64, standeeDepth)}><meshStandardMaterial ref={frame} transparent roughness={.85} color={turn ? '#b7864b' : '#674329'} /></mesh>
          <group position={[0, .82, -(standeeDepth / 2 + .003)]} rotation={[0, Math.PI, 0]}>
            <PrintedFace file={characterFiles[player.character]} width={1.00} height={1.55} material={face} />
          </group>
          <group position={[0, .82, standeeDepth / 2 + .003]}>
            <PrintedFace file={characterFiles[player.character]} width={1.00} height={1.55} material={reverse} />
          </group>
        </group>
        <Html ref={label} center portal={labels} calculatePosition={positionLabel} position={[0, player.alive || eliminated ? standeeLabelHeight : 1.52, 0]} zIndexRange={[1, 0]} className="first-person-label">
          {status && seatStatusIcon[status]}
          <div className="first-person-seat-name"><strong>{nickname}</strong>{choiceDone && <b className="seat-choice-check" aria-label="Đã chọn">✓</b>}</div>
          <div className="first-person-seat-stats">
            <span className="bullet-icons" role="img" aria-label={`${Math.max(0, player.health)} trên ${player.max_health} máu`}>
              {Array.from({ length: player.max_health }, (_, index) => <i key={index} className={index < player.health ? '' : 'spent'} />)}
            </span>
            <span className="hand-count" aria-label={`${player.hand_count} lá trên tay`}><i aria-hidden="true" />{player.hand_count}</span>
          </div>
          {player.role && <span>{roles[player.role].name}</span>}
          {offline && <span className="seat-offline-note">Mất kết nối</span>}
        </Html>
      </group>}
      {!own && jailed && <JailCage />}
    </group>
    {handChoice && <group position={[0, tableHeight + .018, equipmentRadius - .64]}>
      <mesh position={[0, .012, 0]} rotation={[-Math.PI / 2, 0, 0]} geometry={cardSlabGeometry(.39, .60, .032)}><meshBasicMaterial color={handChoice.picked ? '#ffce73' : '#aa7647'} /></mesh>
      <TableCard id={null} y={.031} register={bindSceneTarget(models, `choice-${handChoice.key}`, .39, .60)} />
    </group>}
    {own && <group ref={registerSeat} position={[0, 1.25, 2.22]} />}
    <group position={[0, tableHeight + .01, equipmentRadius]}>
      {equipment.map((id, index) => {
        const x = (index - (equipment.length - 1) / 2) * gap;
        const moving = cues.some(cue => cue.fuse && cue.card === id && cue.to === `equipment-${player.id}`);
        return <group key={id}>
          <TableCard id={id} x={x} y={index * .001} register={bindSceneTarget(models, `card-${player.id}-${id}`, .39, .60)} />
          {cardFace(id)?.kind === 'dynamite' && !moving && <group position={[x, 0, -.34]} rotation={[0, Math.PI / 2, 0]}>
            <DynamiteModel castShadow />
          </group>}
        </group>;
      })}
    </group>
  </group>;
}

function SaloonTable({ table, seats, positions, viewer, control, labels, cues, models, quality, statuses, tablePresence, jailed, reduced, choices, seatChecks, targetLayer }: {
  table: SpectatorView; seats: GameSeat[]; positions: ReadonlyMap<number, SeatPosition>; viewer: number | null;
  control: RefObject<CameraControl>; labels: RefObject<HTMLDivElement>; cues: SceneCue[];
  models: SceneModels; quality: ReturnType<typeof sceneQuality>; statuses: ReadonlyMap<string, SeatStatus>; tablePresence?: TablePresence; jailed: boolean; reduced: boolean; choices: SceneChoice[]; seatChecks: ReadonlySet<number>; targetLayer: RefObject<HTMLDivElement | null>;
}) {
  const own = viewer === null ? undefined : positions.get(viewer);
  const cameraOrigin = own ? playerCameraPosition(own, seats.length) : spectatorCamera;
  const explosion = cues.find(cue => cue.kind === 'explosion' && cue.to === viewer && cue.playing);
  const check = cues.find(cue => cue.kind === 'check' && cue.playing);
  const slotSeat = choices.find(choice => choice.handSlot !== undefined)?.atSeat;
  const slotPosition = slotSeat === undefined ? undefined : positions.get(slotSeat);
  const slotRadius = equipmentRadius - .64;
  const central = choices.filter(choice => choice.atSeat === undefined || choice.handSlot !== undefined);
  const cards = central.length ? central : (check?.cards ?? []).map((id, index) => ({
    key: `check-${check?.key}-${index}`, card: id ?? null, label: 'Lá lật kiểm tra', picked: check?.selected === index,
  }));
  const hasPool = cards.length > 0;
  const [wood] = useState(woodGrain);
  const [felt] = useState(feltTexture);
  return <>
    <TableCamera seat={own} seatCount={seats.length} origin={cameraOrigin} control={control} explosion={explosion} reduced={reduced} />
    {own && jailed && <group rotation={[0, own.angle, 0]}>
      <group position={[0, 0, Math.hypot(cameraOrigin.x, cameraOrigin.z)]}><JailCage viewer /></group>
    </group>}
    <color attach="background" args={['#271914']} />
    <fog attach="fog" args={['#271914', 12, 24]} />
    {/* Weak fill so the lamp pool reads; card faces are unlit and stay legible. */}
    <ambientLight color="#ffe6bd" intensity={.5} />
    <hemisphereLight args={['#ffd7a3', '#2a1710', 1.05]} />
    <spotLight color="#ffd3a6" position={[0, 3.4, -.42]} intensity={52} angle={.98} penumbra={.6}
      castShadow={quality.shadows} shadow-mapSize={quality.shadowMap} shadow-normalBias={.025} shadow-radius={3} />
    {sconces.map(([x, z]) => <group key={`${x}:${z}`} position={[x, 2.5, z]} rotation={[0, Math.atan2(-x, -z), 0]}>
      <pointLight color="#ffb070" position={[0, .1, .9]} intensity={7} distance={9} decay={1.6} />
      <mesh position={[0, -.16, 0]}><boxGeometry args={[.08, .32, .06]} /><meshStandardMaterial color="#3a2418" /></mesh>
      <mesh position={[0, .04, .1]}><sphereGeometry args={[.09, 12, 8]} /><meshBasicMaterial color="#ffd49a" /></mesh>
    </group>)}
    <group position={[0, 3.66, -.42]} visible={!!own}>
      <mesh position={[0, .84, 0]}><cylinderGeometry args={[.018, .018, 1.64, 8]} /><meshStandardMaterial color="#2d2019" /></mesh>
      <mesh position={[0, .13, 0]}><cylinderGeometry args={[.16, .26, .12, 12]} /><meshStandardMaterial color="#715031" roughness={.58} /></mesh>
      <mesh><cylinderGeometry args={[.11, .14, .26, 12]} /><meshBasicMaterial color="#ffd9a0" toneMapped={false} /></mesh>
      <mesh position={[0, -.14, 0]}><cylinderGeometry args={[.17, .13, .075, 12]} /><meshStandardMaterial color="#715031" /></mesh>
    </group>
    <mesh position={[0, 3, 0]}>
      <cylinderGeometry args={[8.3, 8.3, 6, 4, 1, true]} />
      <meshStandardMaterial side={BackSide} color="#684838">
        <canvasTexture attach="map" args={[wood]} colorSpace={SRGBColorSpace} />
      </meshStandardMaterial>
    </mesh>
    {availablePhotoFiles.length > 0 && <Suspense fallback={null}><WallPhotos models={models} /></Suspense>}
    <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[40, 40]} /><meshStandardMaterial color="#39251d" />
    </mesh>
    <mesh position={[0, .43, 0]}>
      <cylinderGeometry args={[.36, .61, .86, 12]} /><meshStandardMaterial color="#50301e" />
    </mesh>
    <mesh castShadow receiveShadow position={[0, tableHeight - .09, 0]}>
      <cylinderGeometry args={[tableRadius, tableRadius, .18, 64]} />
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
      return player && position && <TableSeat key={seat.player_id} player={player} nickname={seat.nickname} seat={position} seatCount={seats.length}
        own={seat.player_id === viewer} status={statuses.get(seat.member_id)} turn={!table.winner && table.turn.player === player.id} labels={labels} cues={cues} models={models} tablePresence={tablePresence}
        handChoice={choices.find(choice => choice.atSeat === player.id && choice.handSlot === undefined)} choiceDone={seatChecks.has(player.id)} />;
    })}
    <group position={[0, tableHeight, 0]} rotation={[0, own?.angle ?? 0, 0]}>
      <group position={[pileOffset, .045, 0]} rotation={[-Math.PI / 2, 0, 0]} ref={bindSceneTarget(models, 'discard-drop', .54, .71)} />
      {table.draw_count > 0 && <>
        <mesh castShadow position={[-pileOffset, .04, 0]} rotation={[-Math.PI / 2, 0, 0]} geometry={cardSlabGeometry(.39, .60, .08)}><meshStandardMaterial color="#cba97b" roughness={.9} /></mesh>
        <TableCard id={null} x={-pileOffset} y={.081} />
      </>}
      {table.discard_count > 0 && <>
        <mesh castShadow position={[pileOffset, .017, 0]} rotation={[-Math.PI / 2, 0, 0]} geometry={cardSlabGeometry(.39, .60, .034)}><meshStandardMaterial color="#a7845d" roughness={.9} /></mesh>
        <TableCard id={table.discard_top} x={pileOffset} y={.035} register={bindSceneTarget(models, 'discard', .39, .60)} />
      </>}
      {!hasPool && <>
        <Html center portal={labels} position={[-pileOffset - .46, .14, 0]} className="first-person-label first-person-pile">
          <span data-animation-region="draw">Bộ rút · {table.draw_count} lá</span>
        </Html>
        <Html center portal={labels} position={[pileOffset + .46, .14, 0]} className="first-person-label first-person-pile">
          <span data-animation-region="discard">Chồng bỏ · {table.discard_count} lá</span>
          {table.discard_count > 0 && table.discard_top === null && <span>Lá đỉnh giữ kín</span>}
        </Html>
      </>}
    </group>
    <ChoiceCards3D items={cards} models={models} layer={targetLayer} labels={labels}
      front={central.some(choice => choice.quickSeat !== undefined)}
      location={slotPosition && [Math.sin(slotPosition.angle) * slotRadius, .98, Math.cos(slotPosition.angle) * slotRadius]}
      draw={anchorPosition('draw', positions, viewer)} reduced={reduced} />
    <GameFx3D cues={cues} seats={positions} viewer={viewer} labels={labels} confetti={quality.confetti} models={models} />
  </>;
}

function FirstPersonScene({ table, seats, viewer, you, hand, batch, setupBatch, effectsEnabled, targets, onContextLost, rotationSpeed, statuses, tablePresence, publishTablePresence, choices, seatChecks }: {
  table: SpectatorView; seats: GameSeat[]; viewer: number | null; you: number | null; batch: FxBatch | null;
  hand: CardId[]; choices: SceneChoice[]; seatChecks: ReadonlySet<number>; setupBatch: FxBatch | null; effectsEnabled: boolean; targets: ReactNode; onContextLost: () => void; rotationSpeed: number; statuses: ReadonlyMap<string, SeatStatus>; tablePresence?: TablePresence; publishTablePresence?: GameBoardProps['publishTablePresence'];
}) {
  const control = useRef<CameraControl>({ look: centeredLook, follow: null, lastManual: -Infinity });
  const invalidateScene = useRef<(() => void) | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null!);
  const targetLayer = useRef<HTMLDivElement>(null);
  const [models] = useState<SceneModels>(() => new Map());
  const [rendererReady, setRendererReady] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const closePhoto = useCallback(() => setPhoto(null), []);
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
  const jailed = table.players.some(player => player.id === viewer && isJailed(player));
  const { allowMotion, cues } = useSceneFx(batch, { players: table.players, seats, you, waiting: table.waiting }, effectsEnabled, { batch: rendererReady ? setupBatch : null, hand });
  const turn = table.winner ? null : table.turn.player;
  const finished = !!table.winner;
  useEffect(() => tablePresence?.subscribe(() => invalidateScene.current?.()), [tablePresence]);
  useEffect(() => {
    if (!canLook || !rendererReady || finished || !publishTablePresence) return;
    let previous: BangCameraLook | undefined;
    let timer: number;
    const publish = () => {
      const look = quantizeCameraLook(control.current.look);
      if (look.yaw !== previous?.yaw || look.pitch !== previous.pitch || look.dx !== previous.dx || look.dz !== previous.dz) {
        if (publishTablePresence({ game: 'bang', payload: look })) previous = look;
      }
      timer = window.setTimeout(publish, 200);
    };
    publish();
    return () => {
      window.clearTimeout(timer);
      if (previous) publishTablePresence({ game: 'bang', payload: null });
    };
  }, [canLook, rendererReady, finished, publishTablePresence]);
  const previousTurn = useRef(turn);
  useLayoutEffect(() => { invalidateScene.current?.(); }, [targets]);
  useLayoutEffect(() => {
    if (!targetLayer.current || viewer === null || viewer !== you) return;
    const observer = new MutationObserver(() => invalidateScene.current?.());
    observer.observe(targetLayer.current, { subtree: true, attributes: true, attributeFilter: ['data-scene-hover', 'class'] });
    return () => observer.disconnect();
  }, [viewer, you]);
  useLayoutEffect(() => {
    const camera = control.current;
    if (!allowMotion) camera.follow = null;
    if (previousTurn.current === turn) return;
    previousTurn.current = turn;
    const now = performance.now();
    const yaw = followTurnYaw(own, turn === null ? undefined : positions.get(turn), camera.look.yaw,
      { allowed: allowMotion && !drag.current, now, lastManual: camera.lastManual, seatCount: seats.length, dx: camera.look.dx, dz: camera.look.dz });
    camera.follow = yaw === null || yaw === camera.look.yaw ? null : { from: camera.look.yaw, to: yaw, startedAt: now };
    if (camera.follow) invalidateScene.current?.();
  }, [turn, own, positions, allowMotion, seats.length]);

  const manualLook = useCallback((look: typeof centeredLook) => {
    control.current = { look, follow: null, lastManual: performance.now() };
    invalidateScene.current?.();
  }, []);
  const move = useCallback((forward: number, right = 0) => {
    const look = control.current.look;
    const scale = 6.2 * rotationSpeed;
    const next = moveLook(look, forward * scale, right * scale, seats.length);
    if (next.dx !== look.dx || next.dz !== look.dz) manualLook(next);
  }, [manualLook, rotationSpeed, seats.length]);
  useEffect(() => {
    const viewport = surface.current;
    if (canLook && viewport) return listenForLeanWheel(viewport, move);
  }, [canLook, move]);
  useEffect(() => {
    const element = surface.current;
    element?.addEventListener('webglcontextlost', onContextLost, true);
    return () => element?.removeEventListener('webglcontextlost', onContextLost, true);
  }, [onContextLost]);

  return <div className="first-person-scene" data-motion-off={!allowMotion || undefined}>
    <div className="first-person-viewport" ref={surface} role={canLook ? 'group' : undefined} tabIndex={canLook ? 0 : undefined}
      aria-label={canLook ? 'Góc nhìn thứ nhất. Giữ chuột phải hoặc dùng phím mũi tên để xoay. Dùng con lăn hoặc W/S để tiến lùi, A/D để trượt ngang.' : undefined}
      aria-keyshortcuts={canLook ? 'ArrowLeft ArrowRight ArrowUp ArrowDown W A S D' : undefined}
      onKeyDown={event => {
        if (!canLook || event.altKey || event.ctrlKey || event.metaKey) return;
        const translation = keyboardMove[event.key.toLowerCase() as keyof typeof keyboardMove];
        if (translation) {
          event.preventDefault();
          move(translation[0], translation[1]);
          return;
        }
        const movement = arrowLook[event.key as keyof typeof arrowLook];
        if (!movement) return;
        event.preventDefault();
        manualLook(rotateLook(control.current.look, movement[0] * rotationSpeed, movement[1] * rotationSpeed));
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
        const scale = .22 * rotationSpeed;
        manualLook(rotateLook(control.current.look, (last.x - event.clientX) * scale, (event.clientY - last.y) * scale));
      }}
      // A second finger's implicit capture can end on this surface too; only the rotating pointer may stop the drag.
      onLostPointerCapture={event => { if (drag.current?.id === event.pointerId) drag.current = null; }}>
      <div className="first-person-canvas" aria-hidden="true">
        <div className="first-person-labels" ref={labels} />
        <Canvas frameloop="demand" dpr={[1, quality.maxDpr]} shadows={quality.shadows ? shadowSettings : false}
          camera={{ fov: spectatorFov, near: .05, far: 28 }} onCreated={({ invalidate, scene }) => {
            invalidateScene.current = invalidate;
            // Wait for the first draw so a cold renderer does not consume the deal's flight time.
            const afterRender = scene.onAfterRender;
            scene.onAfterRender = (...args) => {
              afterRender.apply(scene, args);
              scene.onAfterRender = afterRender;
              setRendererReady(true);
            };
          }}>
          <FaceAnisotropy.Provider value={quality.maxAnisotropy}>
            <SaloonTable table={table} seats={seats} positions={positions} viewer={viewer} control={control} labels={labels} cues={cues} models={models} quality={quality} statuses={statuses} tablePresence={tablePresence} jailed={jailed} reduced={!allowMotion} choices={choices} seatChecks={seatChecks} targetLayer={targetLayer} />
            {own && viewer === you && <Hud>
              <CameraHand origin={playerCameraPosition(own, seats.length)} hand={hand} cues={cues} models={models} layer={targetLayer} reduced={!allowMotion} jailed={jailed} />
            </Hud>}
          </FaceAnisotropy.Provider>
          <ProjectTargets layer={targetLayer} models={models} />
        </Canvas>
      </div>
      <ProjectedTargetLayer ref={targetLayer}>{targets}<PhotoTargets onOpen={setPhoto} /></ProjectedTargetLayer>
    </div>
    {photo && <PhotoViewer file={photo} onClose={closePhoto} />}
    {canLook && <button type="button" className="action secondary first-person-reset" onClick={() => {
      manualLook(centeredLook);
      surface.current?.focus({ preventScroll: true });
    }}>Nhìn về giữa bàn</button>}
  </div>;
}

export default function Board3D({ onContextLost, tablePresence, publishTablePresence, ...props }: ComponentProps<typeof Board> & { onContextLost: () => void } & Pick<GameBoardProps, 'tablePresence' | 'publishTablePresence'>) {
  const { table, you, hand } = selectGameView(props.game.view);
  const viewer = props.viewer === undefined ? you : props.viewer;
  const getVoice = useMemo(() => selectSceneVoice(props.voice), [props.voice]);
  const voice = useSyncExternalStore(props.voice?.subscribe ?? noSubscription, getVoice);
  const ownMember = props.game.seats.find(seat => seat.player_id === viewer)?.member_id;
  // Priority: offline > speaking > muted; mic state only when the room has voice.
  const statuses = useMemo(() => {
    const voiceOn = !!props.voice && voice.available !== false;
    return new Map(props.game.seats.flatMap(({ member_id: id }): [string, SeatStatus][] => {
      const member = props.room.members.find(member => member.id === id);
      if (!member?.online) return [[id, 'offline']];
      if (!voiceOn) return [];
      if (voice.speakers.has(id)) return [[id, 'speaking']];
      return (id === ownMember ? voice.ownMic : voice.micOn.has(id)) ? [] : [[id, 'muted']];
    }));
  }, [props.game.seats, props.room.members, props.voice, voice, ownMember]);
  const unavailableVoice = props.voice ? 'Thoại chưa bật trong phòng' : 'Thoại chỉ có trong phòng thật';
  const roomTools = props.roomTools && voice.available !== false ? props.roomTools
    : <button type="button" className="round-control first-person-voice-off" disabled aria-label={unavailableVoice} title={unavailableVoice}>
      <VoiceIcon name="headphones" />
    </button>;
  const speedId = useId();
  const [rotationSpeed, setRotationSpeed] = useState(() => {
    try { return readCameraSpeed(window.localStorage.getItem(cameraSpeedKey)); }
    catch { return cameraSpeedRange.initial; }
  });
  const cameraSettings = viewer === null ? null : <div className="camera-speed">
    <label htmlFor={speedId}>Tốc độ xoay camera</label>
    <output htmlFor={speedId}>{rotationSpeed.toLocaleString('vi-VN')}×</output>
    <input id={speedId} type="range" min={cameraSpeedRange.min} max={cameraSpeedRange.max} step={cameraSpeedRange.step} value={rotationSpeed}
      onChange={event => {
        const speed = readCameraSpeed(event.currentTarget.value);
        setRotationSpeed(speed);
        try { window.localStorage.setItem(cameraSpeedKey, String(speed)); } catch { /* Keep the current setting when storage is blocked. */ }
      }} />
  </div>;
  return <Board {...props} roomTools={roomTools} cameraSettings={cameraSettings}
    speakingIndicator={ownMember !== undefined && statuses.get(ownMember) === 'speaking' && <SpeakingIcon />}
    sceneCredits={<p className="first-person-credit"><a href={dynamiteSource} target="_blank" rel="noopener noreferrer">Mô hình Dynamite: Valykor (CC BY 4.0)</a></p>}
    firstPersonScene={(effectsEnabled, targets, choices, seatChecks) => <FirstPersonScene choices={choices} seatChecks={seatChecks} table={table} seats={props.game.seats}
    viewer={viewer} you={you} hand={hand} batch={props.fxBatch ?? null} setupBatch={props.soundBatch ?? null}
    effectsEnabled={effectsEnabled} targets={targets} onContextLost={onContextLost} rotationSpeed={rotationSpeed} statuses={statuses} tablePresence={tablePresence} publishTablePresence={publishTablePresence} />} />;
}
