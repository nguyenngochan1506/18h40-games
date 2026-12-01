import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { userSoundIds } from '../apps/web/src/games/bang/sound/soundCatalog.ts';
import { fxFiles, seatActorFiles } from '../apps/web/src/games/bang/scene/assetMap.ts';
import { demoGame } from '../apps/web/src/games/bang/demo/demo.ts';

const dist = fileURLToPath(new URL('../apps/web/dist/', import.meta.url));
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Match fixture data, not demo UI text that tree-shaking can remove separately.
const names = demoGame.seats.map((seat) => escape(seat.nickname)).join('|');
const quote = "[\"'`]";
const fixture = new RegExp(`(?:${quote}nickname${quote}|\\bnickname)\\s*:\\s*${quote}(?:${names})${quote}`);
let checked = 0;
const assetCatalogs = [];
for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
  const source = await readFile(join(entry.parentPath, entry.name), 'utf8');
  for (const [catalog] of source.matchAll(/\[["'`]\/bang\/[^"'`]+["'`](?:,["'`]\/bang\/[^"'`]+["'`])*\]/g)) {
    assetCatalogs.push(new Set([...catalog.matchAll(/["'`](\/bang\/[^"'`]+)["'`]/g)].map(([, url]) => url)));
  }
  assert.ok(!source.includes('data-demo-particles') && !source.includes('demo-particle-controls') && !source.includes('data-demo-drag') && !source.includes('demo-drag-controls') && !source.includes('data-demo-fx') && !source.includes('demo-fx-controls') && !source.includes('data-demo-motion') && !source.includes('demo-motion-controls') && !source.includes('data-demo-sound') && !source.includes('demo-sound-controls'), `Demo FX controls leaked into production: ${entry.name}`);
  assert.ok(!fixture.test(source), `Demo fixture leaked into production: ${entry.name}`);
  checked += 1;
}
assert.ok(checked > 0, 'Production JavaScript must exist before checking demo exclusion');
const manifest = JSON.parse(await readFile(join(dist, '.vite/manifest.json'), 'utf8'));
const particleChunk = manifest['src/games/bang/fx/ParticleRenderer.ts'];
assert.ok(particleChunk?.isDynamicEntry, 'Pixi particle renderer must be a lazy production chunk');
const entry = Object.values(manifest).find(chunk => chunk.isEntry);
const bangEntry = manifest['src/games/bang/index.ts'];
assert.ok(bangEntry?.isDynamicEntry, 'BANG must be a lazy production chunk');
const reachable = new Set();
function visit(key) { if (reachable.has(key)) return; reachable.add(key); for (const next of manifest[key]?.imports ?? []) visit(next); }
for (const [key, value] of Object.entries(manifest)) if (value.isEntry) visit(key);
assert.ok(!reachable.has('src/games/bang/index.ts') && !reachable.has('src/games/bang/fx/ParticleRenderer.ts'), 'Shell must not eagerly import BANG or Pixi');
const voiceKey = 'src/features/rooms/livekitVoice.ts';
assert.ok(manifest[voiceKey]?.isDynamicEntry && !reachable.has(voiceKey), 'The LiveKit adapter must load only after joining voice');
for (const game of ['uno', 'werewolf']) {
  const key = `src/games/${game}/client.ts`;
  assert.ok(manifest[key]?.isDynamicEntry, `${game} scaffold must be a lazy production chunk`);
  assert.ok(!reachable.has(key), `Shell must not eagerly import ${game}`);
}
console.log('Production lazy UNO/Werewolf scaffolds: PASS');
assert.ok(bangEntry.dynamicImports?.includes('src/games/bang/fx/ParticleRenderer.ts'), 'BANG chunk must lazily import the particle renderer');
const firstPersonKey = 'src/games/bang/firstPerson/Board3D.tsx';
visit('src/games/bang/index.ts');
assert.ok(manifest[firstPersonKey]?.isDynamicEntry && !reachable.has(firstPersonKey), 'The 2D game must not eagerly load the first-person board');
const dynamiteUrl = '/bang/models/dynamite.glb';
for (const key of reachable) {
  const file = manifest[key].file;
  if (!file.endsWith('.js')) continue;
  const code = await readFile(join(dist, file), 'utf8');
  assert.ok(!code.includes('THREE.WebGLRenderer'), `Three.js leaked into the 2D bundle: ${file}`);
  assert.ok(!code.includes(dynamiteUrl), `Dynamite model leaked into the 2D bundle: ${file}`);
}
assert.ok((await readFile(join(dist, manifest[firstPersonKey].file), 'utf8')).includes(dynamiteUrl), 'The first-person chunk must reference the Dynamite model');
assert.deepEqual(await readFile(join(dist, dynamiteUrl)), await readFile(new URL(`../assets${dynamiteUrl}`, import.meta.url)));
console.log('Production lazy first-person board: PASS');
assert.match(await readFile(join(dist, particleChunk.file), 'utf8'), /WebGL/, 'Lazy particle chunk must contain the Pixi WebGL renderer');
console.log(`Production lazy particle renderer: PASS (${particleChunk.file})`);
console.log(`Production demo exclusion: PASS (${checked} JavaScript files checked)`);

for (const url of seatActorFiles) {
  const source = await readFile(new URL(`../assets${url}`, import.meta.url));
  assert.deepEqual(await readFile(join(dist, url)), source, `Required seat portrait missing from build: ${url}`);
}
console.log(`Required seat portraits: PASS (${seatActorFiles.length} WebP files bundled)`);

for (const id of userSoundIds) {
  const url = `bang/sfx/${id}.mp3`;
  assert.deepEqual(await readFile(join(dist, url)), await readFile(new URL(`../assets/${url}`, import.meta.url)), `Required sound missing from build: ${id}`);
}
console.log(`Required user sounds: PASS (${userSoundIds.length} MP3 files bundled)`);

const soundUrls = userSoundIds.map(id => `/bang/sfx/${id}.mp3`);
assert.ok(assetCatalogs.some(catalog => soundUrls.every(url => catalog.has(url))), 'Production sound catalog must contain URL paths for all required MP3s');
const fxUrls = Object.values(fxFiles);
assert.ok(assetCatalogs.some(catalog => fxUrls.every(url => catalog.has(url))), 'Production scene catalog must contain URL paths for all FX sprites');
console.log(`Production asset catalogs: PASS (${soundUrls.length} MP3s and ${fxUrls.length} FX sprites)`);
