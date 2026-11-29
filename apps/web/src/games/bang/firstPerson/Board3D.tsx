import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, RefObject } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Html, useTexture } from '@react-three/drei';
import { BackSide, DoubleSide, SRGBColorSpace } from 'three';
import type { CardId, GameSeat, PublicPlayer, SpectatorView } from '../../../generated/protocol.ts';
import Board from '../Board';
import { cardFace } from '../cardCatalog';
import { orderedEquipment } from '../equipment';
import { roles } from '../i18n';
import { assetUrl, backFiles, cardArt, characterFiles } from '../scene/assetMap';
import { selectGameView } from '../state';
import { canRotatePointer, centeredLook, rotateLook, seatRadius, tableSeats } from './camera';
import './firstPerson.css';

const tableHeight = .92;
const degrees = Math.PI / 180;
const arrowLook = {
  ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 5], ArrowDown: [0, -5],
} as const;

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

function TableCamera({ seat, look }: { seat?: ReturnType<typeof tableSeats>[number]; look: typeof centeredLook }) {
  const { camera, invalidate } = useThree();
  useLayoutEffect(() => {
    if (seat) {
      camera.position.set(seat.x, 1.82, seat.z);
      camera.rotation.set(look.pitch * degrees, seat.angle - look.yaw * degrees, 0, 'YXZ');
    } else {
      camera.position.set(0, 8.7, 6.1);
      camera.lookAt(0, tableHeight, 0);
    }
    invalidate();
  }, [camera, invalidate, seat, look]);
  return null;
}

function PrintedFace({ file, width, height, faded = false }: { file: string; width: number; height: number; faded?: boolean }) {
  const texture = useTexture(assetUrl(file));
  return <mesh>
    <planeGeometry args={[width, height]} />
    <meshBasicMaterial map={texture} map-colorSpace={SRGBColorSpace} side={DoubleSide} color={faded ? '#83918f' : '#fff0da'} />
  </mesh>;
}

function TableCard({ id, x = 0, y = 0 }: { id: CardId | null; x?: number; y?: number }) {
  const face = id === null ? undefined : cardFace(id);
  const file = id !== null && face ? cardArt(id, face.kind) : backFiles.card;
  return <group position={[x, y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
    <Suspense fallback={null}><PrintedFace file={file} width={.39} height={.60} /></Suspense>
  </group>;
}

function TableSeat({ player, nickname, seat, own, turn, labels }: {
  player: PublicPlayer; nickname: string; seat: ReturnType<typeof tableSeats>[number]; own: boolean; turn: boolean; labels: RefObject<HTMLDivElement>;
}) {
  const equipment = orderedEquipment(player.in_play);
  const gap = Math.min(.44, 1.48 / Math.max(1, equipment.length - 1));
  return <group rotation={[0, seat.angle, 0]}>
    <group position={[0, 0, seatRadius]}>
      <mesh position={[0, .25, 0]}><boxGeometry args={[.72, .50, .66]} /><meshStandardMaterial color="#4c2b1d" /></mesh>
      <mesh position={[0, .75, .30]}><boxGeometry args={[.70, .56, .10]} /><meshStandardMaterial color="#683e28" /></mesh>
      {!own && <>
        <mesh position={[0, 1.40, 0]}><boxGeometry args={[1.08, 1.64, .05]} /><meshStandardMaterial color={turn ? '#e6b35b' : '#78482d'} /></mesh>
        <group position={[0, 1.40, -.03]} rotation={[0, Math.PI, 0]}>
          <Suspense fallback={null}><PrintedFace file={characterFiles[player.character]} width={1.00} height={1.55} faded={!player.alive} /></Suspense>
        </group>
        <Html center portal={labels} position={[0, 2.39, 0]} zIndexRange={[1, 0]} className="first-person-label">
          <strong>{nickname}</strong>
          <span>{Math.max(0, player.health)}/{player.max_health} máu{player.role ? ` · ${roles[player.role].name}` : ''}</span>
        </Html>
      </>}
    </group>
    <group position={[0, tableHeight + .01, 2.38]}>
      {equipment.map((id, index) => <TableCard key={id} id={id} x={(index - (equipment.length - 1) / 2) * gap} y={index * .001} />)}
    </group>
  </group>;
}

function SaloonTable({ table, seats, viewer, look, labels }: {
  table: SpectatorView; seats: GameSeat[]; viewer: number | null; look: typeof centeredLook; labels: RefObject<HTMLDivElement>;
}) {
  const positions = tableSeats(seats.length);
  const own = positions[seats.findIndex(seat => seat.player_id === viewer)];
  const [wood] = useState(woodGrain);
  return <>
    <TableCamera seat={own} look={look} />
    <color attach="background" args={['#271914']} />
    <fog attach="fog" args={['#271914', 10, 21]} />
    <ambientLight color="#ffe6bd" intensity={1.45} />
    <pointLight color="#ffd3a6" position={[0, 4, -1]} intensity={39} />
    <mesh position={[0, 3, 0]}>
      <cylinderGeometry args={[8.3, 8.3, 6, 4, 1, true]} />
      <meshStandardMaterial side={BackSide} color="#684838">
        <canvasTexture attach="map" args={[wood]} colorSpace={SRGBColorSpace} />
      </meshStandardMaterial>
    </mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[40, 40]} /><meshStandardMaterial color="#39251d" />
    </mesh>
    <mesh position={[0, .43, 0]}>
      <cylinderGeometry args={[.36, .61, .86, 12]} /><meshStandardMaterial color="#50301e" />
    </mesh>
    <mesh position={[0, tableHeight - .09, 0]}>
      <cylinderGeometry args={[3.08, 3.08, .18, 64]} />
      <meshStandardMaterial>
        <canvasTexture attach="map" args={[wood]} colorSpace={SRGBColorSpace} />
      </meshStandardMaterial>
    </mesh>
    <mesh position={[0, tableHeight, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[2.91, 3.01, 64]} /><meshStandardMaterial color="#382119" polygonOffset polygonOffsetFactor={-1} />
    </mesh>
    {seats.map((seat, index) => {
      const player = table.players.find(player => player.id === seat.player_id);
      return player && <TableSeat key={seat.player_id} player={player} nickname={seat.nickname} seat={positions[index]}
        own={seat.player_id === viewer} turn={!table.winner && table.turn.player === player.id} labels={labels} />;
    })}
    <group position={[0, tableHeight, 0]} rotation={[0, own?.angle ?? 0, 0]}>
      {table.draw_count > 0 && <>
        <mesh position={[-.33, .04, 0]}><boxGeometry args={[.39, .08, .60]} /><meshStandardMaterial color="#cba97b" /></mesh>
        <TableCard id={null} x={-.33} y={.081} />
      </>}
      {table.discard_count > 0 && <>
        <mesh position={[.33, .017, 0]}><boxGeometry args={[.39, .034, .60]} /><meshStandardMaterial color="#a7845d" /></mesh>
        <TableCard id={table.discard_top} x={.33} y={.035} />
      </>}
    </group>
  </>;
}

function FirstPersonScene({ table, seats, viewer, onContextLost }: {
  table: SpectatorView; seats: GameSeat[]; viewer: number | null; onContextLost: () => void;
}) {
  const [look, setLook] = useState(centeredLook);
  const surface = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null!);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const canLook = viewer !== null && seats.some(seat => seat.player_id === viewer);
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
        setLook(value => rotateLook(value, movement[0], movement[1]));
      }}
      onContextMenu={event => { if (event.button === 2) event.preventDefault(); }}
      onPointerDown={event => {
        if (!canLook || !canRotatePointer(event)) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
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
        setLook(value => rotateLook(value, (last.x - event.clientX) * .22, (event.clientY - last.y) * .22));
      }}
      // A second finger's implicit capture can end on this surface too; only the rotating pointer may stop the drag.
      onLostPointerCapture={event => { if (drag.current?.id === event.pointerId) drag.current = null; }}>
      <div className="first-person-canvas" aria-hidden="true">
        <div className="first-person-labels" ref={labels} />
        <Canvas frameloop="demand" dpr={[1, 1.5]} camera={{ fov: 54, near: .05, far: 28 }}>
          <SaloonTable table={table} seats={seats} viewer={viewer} look={look} labels={labels} />
        </Canvas>
      </div>
    </div>
    {canLook && <button type="button" className="action secondary first-person-reset" onClick={() => {
      setLook(centeredLook);
      surface.current?.focus({ preventScroll: true });
    }}>Nhìn về giữa bàn</button>}
  </div>;
}

export default function Board3D({ onContextLost, ...props }: ComponentProps<typeof Board> & { onContextLost: () => void }) {
  const { table, you } = selectGameView(props.game.view);
  const viewer = props.viewer === undefined ? you : props.viewer;
  return <Board {...props} firstPersonScene={<FirstPersonScene table={table} seats={props.game.seats} viewer={viewer} onContextLost={onContextLost} />} />;
}
