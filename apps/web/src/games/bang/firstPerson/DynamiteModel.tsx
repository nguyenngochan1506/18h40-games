import { useGLTF } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { Component, Suspense, useLayoutEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { Box3, Color, Mesh, Vector3 } from 'three';

class ModelBoundary extends Component<{ fallback: ReactNode; children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

type ModelProps = { castShadow?: boolean; rotation?: [number, number, number] };

export default function DynamiteModel({ fallback = null, ...props }: ModelProps & { fallback?: ReactNode }) {
  return <ModelBoundary fallback={fallback}>
    <Suspense fallback={fallback}><LoadedDynamite {...props} /></Suspense>
  </ModelBoundary>;
}

function LoadedDynamite({ castShadow = false, rotation }: ModelProps) {
  const { scene } = useGLTF('/bang/models/dynamite.glb', false, false, loader => {
    const name = 'KHR_materials_pbrSpecularGlossiness';
    // The supplied GLB stores its paint colors only in the legacy material extension.
    loader.register(parser => ({
      name,
      extendMaterialParams(index, params) {
        const material = parser.json.materials[index].extensions?.[name];
        if (material) {
          params.color = new Color().fromArray(material.diffuseFactor);
          params.roughness = 1 - material.glossinessFactor;
          params.metalness = 0;
        }
        return Promise.resolve();
      },
    }));
  });
  const model = useMemo(() => {
    const object = scene.clone(true);
    const bounds = new Box3().setFromObject(object);
    const center = bounds.getCenter(new Vector3());
    const size = bounds.getSize(new Vector3());
    object.position.sub(new Vector3(center.x, bounds.min.y, center.z));
    object.traverse(child => {
      if (child instanceof Mesh) {
        child.castShadow = castShadow;
        child.receiveShadow = true;
      }
    });
    return { object, scale: .52 / Math.max(size.x, size.y, size.z) };
  }, [scene, castShadow]);
  const { gl, invalidate } = useThree();
  useLayoutEffect(() => {
    if (!castShadow || !gl.shadowMap.enabled) return;
    const refresh = () => { gl.shadowMap.needsUpdate = true; invalidate(); };
    refresh();
    return refresh;
  }, [castShadow, gl, invalidate]);
  return <group scale={model.scale} rotation={rotation}><primitive object={model.object} /></group>;
}
