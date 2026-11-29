import { particlePolicy } from '../fx/fx.ts';

export function sceneQuality({ cores, memory, saveData }: { cores?: number; memory?: number; saveData?: boolean }) {
  const { ambient } = particlePolicy({ width: 900, reduced: false, webgl: true, cores, memory, saveData });
  return { shadows: ambient, maxDpr: ambient ? 1.5 : 1, confetti: ambient ? 18 : 8 };
}
