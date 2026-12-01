import type { GameSettings } from '../../../generated/protocol.ts';

export function selectBoardMode(settings: GameSettings, supportsWebGL: () => boolean) {
  if (settings.game !== 'bang' || settings.payload.first_person !== true) return '2d';
  return supportsWebGL() ? '3d' : 'fallback';
}

export function supportsWebGL() {
  try {
    const context = document.createElement('canvas').getContext('webgl2');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!context;
  } catch {
    return false;
  }
}
