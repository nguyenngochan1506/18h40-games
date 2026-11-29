import { useThree } from '@react-three/fiber';
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { CanvasTexture, DoubleSide, ExtrudeGeometry, LinearMipmapLinearFilter, SRGBColorSpace, Shape, ShapeGeometry, TextureLoader } from 'three';
import type { BufferGeometry, MeshBasicMaterial, Texture } from 'three';
import { assetUrl } from '../scene/assetMap';

export const FaceAnisotropy = createContext(8);

const loader = new TextureLoader();
const faces = new Map<string, { texture: Texture; ready: boolean; listeners: Set<() => void> }>();

function subscribeFace(file: string, anisotropy: number, key: string, notify: () => void) {
  let entry = faces.get(key);
  if (!entry) {
    const texture = loader.load(assetUrl(file), loaded => {
      const current = faces.get(key);
      if (!current || current.texture !== loaded) return;
      current.ready = true;
      current.listeners.forEach(listener => listener());
    }, undefined, () => { /* Keep the plain face when the image is unavailable. */ });
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = anisotropy;
    texture.generateMipmaps = true;
    texture.minFilter = LinearMipmapLinearFilter;
    entry = { texture, ready: false, listeners: new Set() };
    faces.set(key, entry);
  }
  const { texture, listeners } = entry;
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (listeners.size) return;
    faces.delete(key);
    texture.dispose();
  };
}

// Printed cards have rounded corners; the art files are opaque rectangles.
const cornerRate = .055;
const shapes = new Map<string, BufferGeometry>();
function cardShape(width: number, height: number) {
  const r = Math.min(width, height) * cornerRate, x = width / 2, y = height / 2;
  const shape = new Shape().moveTo(-x + r, -y).lineTo(x - r, -y).quadraticCurveTo(x, -y, x, -y + r).lineTo(x, y - r)
    .quadraticCurveTo(x, y, x - r, y).lineTo(-x + r, y).quadraticCurveTo(-x, y, -x, y - r).lineTo(-x, -y + r).quadraticCurveTo(-x, -y, -x + r, -y);
  return shape;
}
function cached(key: string, build: () => BufferGeometry) {
  let geometry = shapes.get(key);
  if (!geometry) shapes.set(key, geometry = build());
  return geometry;
}

/** A flat rounded card with UVs spanning the whole face. */
export function cardFaceGeometry(width: number, height: number) {
  return cached(`face:${width}:${height}`, () => {
    const geometry = new ShapeGeometry(cardShape(width, height), 4);
    const uv = geometry.attributes.uv!, position = geometry.attributes.position!;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, position.getX(i) / width + .5, position.getY(i) / height + .5);
    return geometry;
  });
}

/** A rounded card slab centred on its depth, facing +z. */
export function cardSlabGeometry(width: number, height: number, depth: number) {
  return cached(`slab:${width}:${height}:${depth}`, () =>
    new ExtrudeGeometry(cardShape(width, height), { depth, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, -depth / 2));
}

let shadowTexture: Texture | undefined;
/** A soft contact shadow under a card lying on the table; cheaper than a shadow pass. */
export function CardShadow({ width, height }: { width: number; height: number }) {
  shadowTexture ??= (() => {
    const canvas = document.createElement('canvas');
    canvas.width = 96; canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.shadowColor = '#000'; ctx.shadowBlur = 14; ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.roundRect(22, 22, 52, 84, 5); ctx.fill();
    }
    return new CanvasTexture(canvas);
  })();
  // The canvas pads the card by 22/52 of its width; scale the quad to match.
  return <mesh position={[.012, -.018, -.0005]} renderOrder={-1}>
    <planeGeometry args={[width * 96 / 52, height * 128 / 84]} />
    <meshBasicMaterial map={shadowTexture} transparent opacity={.55} depthWrite={false} toneMapped={false} />
  </mesh>;
}

export default function PrintedFace({ file, width, height, material }: {
  file: string; width: number; height: number; material?: RefObject<MeshBasicMaterial | null>;
}) {
  const limit = useContext(FaceAnisotropy);
  const anisotropy = useThree(state => Math.min(limit, state.gl.capabilities.getMaxAnisotropy()));
  const key = `${anisotropy}:${file}`;
  const subscribe = useCallback((notify: () => void) => subscribeFace(file, anisotropy, key, notify), [file, anisotropy, key]);
  const texture = useSyncExternalStore(subscribe, () => {
    const entry = faces.get(key);
    return entry?.ready ? entry.texture : null;
  }, () => null);
  const localMaterial = useRef<MeshBasicMaterial>(null);
  const face = material ?? localMaterial;
  useLayoutEffect(() => {
    if (face.current) face.current.needsUpdate = true;
  }, [face, texture]);

  return <mesh geometry={cardFaceGeometry(width, height)}>
    <meshBasicMaterial ref={face} map={texture} side={DoubleSide}
      color={texture ? '#fff0da' : '#a87545'} transparent={!!material} />
  </mesh>;
}
