import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import { DoubleSide, SRGBColorSpace, TextureLoader } from 'three';
import type { MeshBasicMaterial, Texture } from 'three';
import { assetUrl } from '../scene/assetMap';

const loader = new TextureLoader();
const faces = new Map<string, { texture: Texture; ready: boolean; listeners: Set<() => void> }>();

function subscribeFace(file: string, notify: () => void) {
  let entry = faces.get(file);
  if (!entry) {
    const texture = loader.load(assetUrl(file), loaded => {
      const current = faces.get(file);
      if (!current || current.texture !== loaded) return;
      current.ready = true;
      current.listeners.forEach(listener => listener());
    }, undefined, () => { /* Keep the plain face when the image is unavailable. */ });
    texture.colorSpace = SRGBColorSpace;
    entry = { texture, ready: false, listeners: new Set() };
    faces.set(file, entry);
  }
  const { texture, listeners } = entry;
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (listeners.size) return;
    faces.delete(file);
    texture.dispose();
  };
}

export default function PrintedFace({ file, width, height, material }: {
  file: string; width: number; height: number; material?: RefObject<MeshBasicMaterial | null>;
}) {
  const subscribe = useCallback((notify: () => void) => subscribeFace(file, notify), [file]);
  const texture = useSyncExternalStore(subscribe, () => {
    const entry = faces.get(file);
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
