import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import tauriConfig from './src-tauri/tauri.conf.json' with { type: 'json' };

function httpsUrl(name) {
  const url = URL.parse(process.env[name]?.trim() ?? '');
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error(`${name} must be an HTTPS URL without credentials or a fragment`);
  }
  return url;
}

function httpsOrigin(name) {
  const url = httpsUrl(name);
  if (url.pathname !== '/' || url.search || url.hostname.includes('*')) {
    throw new Error(`${name} must be an HTTPS origin with a concrete hostname`);
  }
  return url;
}

const origin = httpsOrigin('DESKTOP_PUBLIC_ORIGIN');
const liveKitOrigin = process.env.DESKTOP_LIVEKIT_ORIGIN?.trim() ? httpsOrigin('DESKTOP_LIVEKIT_ORIGIN') : origin;
const endpoint = httpsUrl('DESKTOP_UPDATER_ENDPOINT');
const pubkey = process.env.DESKTOP_UPDATER_PUBLIC_KEY?.trim();
if (!pubkey || !process.env.TAURI_SIGNING_PRIVATE_KEY?.trim()) {
  throw new Error('DESKTOP_UPDATER_PUBLIC_KEY and TAURI_SIGNING_PRIVATE_KEY are required');
}
const platform = {
  win32: { bundle: 'nsis', target: 'x86_64-pc-windows-msvc' },
  linux: { bundle: 'appimage', target: 'x86_64-unknown-linux-gnu' },
}[process.platform];
if (!platform || process.arch !== 'x64') throw new Error('Build on Windows x64 or Linux x64');

const connectSources = new Set(tauriConfig.app.security.csp['connect-src']);
for (const { origin: https, host } of [origin, liveKitOrigin]) {
  connectSources.add(https);
  connectSources.add(`wss://${host}`);
}
const config = JSON.stringify({
  app: { security: { csp: { 'connect-src': [...connectSources] } } },
  plugins: { updater: { pubkey, endpoints: [endpoint.href] } },
});
const require = createRequire(import.meta.url);
const result = spawnSync(process.execPath, [
  require.resolve('@tauri-apps/cli/tauri.js'), 'build', '--config', config,
  '--target', platform.target, '--bundles', platform.bundle, '--', '--locked',
], {
  cwd: import.meta.dirname,
  env: { ...process.env, VITE_DESKTOP_ORIGIN: origin.origin },
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
