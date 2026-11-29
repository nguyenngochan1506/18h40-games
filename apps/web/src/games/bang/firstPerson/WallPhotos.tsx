import { useLoader } from '@react-three/fiber';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { SRGBColorSpace, TextureLoader } from 'three';
import { useGamePortal } from '../GameScope';
import { availablePhotoFiles } from '../scene/assetMap';
import { bindSceneTarget } from './ProjectTargets';
import type { SceneModels } from './ProjectTargets';

// The room is a 4-sided cylinder of radius 8.3, so wall centres sit at 8.3·cos45° on the diagonals.
const wallDistance = 8.3 * Math.SQRT1_2 - .03;
const offsets = [-1.55, 1.55, -3.35, 3.35];
const maxWidth = 1.3, maxHeight = 1.1, border = .07;

/** Fills the four walls one slot at a time so a few photos spread around the room. */
export function wallPhotoSlots(count: number) {
  return Array.from({ length: Math.min(count, offsets.length * 4) }, (_, index) => {
    const angle = Math.PI / 4 + (index % 4) * Math.PI / 2;
    return { angle, offset: offsets[Math.floor(index / 4)]! };
  });
}

export const photoKey = (index: number) => `photo-${index}`;

export default function WallPhotos({ models, files = availablePhotoFiles }: { models: SceneModels; files?: readonly string[] }) {
  const textures = useLoader(TextureLoader, files as string[]);
  return <>{wallPhotoSlots(files.length).map(({ angle, offset }, index) => {
    const texture = textures[index]!;
    texture.colorSpace = SRGBColorSpace;
    const image = texture.image as { width: number; height: number };
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
    const width = image.width * scale, height = image.height * scale;
    return <group key={files[index]} rotation={[0, angle + Math.PI, 0]}>
      <group position={[offset, 2.45, -wallDistance]}>
        <mesh position={[0, 0, .02]}><boxGeometry args={[width + border * 2, height + border * 2, .04]} /><meshStandardMaterial color="#3b2416" roughness={.7} /></mesh>
        {/* Lit like the wall, with a warm print tint, so photos sit in the room instead of glowing like screens. */}
        <mesh ref={bindSceneTarget(models, photoKey(index), width, height)} position={[0, 0, .042]}>
          <planeGeometry args={[width, height]} />
          <meshStandardMaterial map={texture} color="#f0dcc0" roughness={.9} />
        </mesh>
      </group>
    </group>;
  })}</>;
}

export function PhotoTargets({ files = availablePhotoFiles, onOpen }: { files?: readonly string[]; onOpen: (file: string) => void }) {
  return <>{wallPhotoSlots(files.length).map((_, index) => <button key={files[index]} type="button" className="projected-target projected-photo"
    data-scene-target={photoKey(index)} data-scene-shape="" data-offscreen="" aria-label="Xem ảnh" onClick={() => onOpen(files[index]!)} />)}</>;
}

export function PhotoViewer({ file, onClose }: { file: string; onClose: () => void }) {
  const portal = useGamePortal();
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);
  return portal && createPortal(<div className="photo-viewer" role="dialog" aria-label="Ảnh" onClick={onClose}>
    <img src={file} alt="" />
  </div>, portal);
}
