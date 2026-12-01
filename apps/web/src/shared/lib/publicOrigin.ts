import { isTauri } from '@tauri-apps/api/core';

export function publicOrigin(): string {
  const desktopOrigin = import.meta.env.VITE_DESKTOP_ORIGIN;
  return isTauri() && desktopOrigin ? desktopOrigin : window.location.origin;
}
