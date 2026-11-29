import { useThree } from '@react-three/fiber';
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { DoubleSide, LinearMipmapLinearFilter, SRGBColorSpace, TextureLoader } from 'three';
import type { MeshBasicMaterial, Texture } from 'three';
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

  return <mesh>
    <planeGeometry args={[width, height]} />
    <meshBasicMaterial ref={face} map={texture} side={DoubleSide}
      color={texture ? '#fff0da' : '#a87545'} transparent={!!material} />
  </mesh>;
}
