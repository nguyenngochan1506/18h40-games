import assert from 'node:assert/strict';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

function decodeBase64(value = '') {
  const bytes = Buffer.from(value, 'base64');
  assert(bytes.length && bytes.toString('base64') === value, 'Invalid base64 in Tauri signing data');
  return bytes;
}

const [bundleDir, outputDir] = process.argv.slice(2);
assert(bundleDir && outputDir, 'Provide the NSIS bundle directory and an empty output directory');
const { version } = JSON.parse(await readFile(new URL('../apps/web/src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const { GITHUB_REF_NAME: tag, GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository } = process.env;
assert(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) && tag === `desktop-v${version}`, 'Tag must match the Tauri version');
assert(repository && /^[\w.-]+\/[\w.-]+$/.test(repository), 'Missing or invalid GitHub repository');
const base = new URL(server);
assert.equal(base.protocol, 'https:');

const installers = (await readdir(bundleDir)).filter(name => name.endsWith(`_${version}_x64-setup.exe`));
assert.equal(installers.length, 1, 'Expected exactly one NSIS x64 installer for this version');
const installer = join(bundleDir, installers[0]);
const signature = (await readFile(`${installer}.sig`, 'utf8')).trim();

// Tauri wraps Minisign's text files in base64. Its signer writes prehashed Ed25519 signatures.
const [, keyLine] = decodeBase64(process.env.DESKTOP_UPDATER_PUBLIC_KEY?.trim()).toString('utf8').split(/\r?\n/);
const [, signatureLine, comment, proof] = decodeBase64(signature).toString('utf8').split(/\r?\n/);
const keyPacket = decodeBase64(keyLine);
const signaturePacket = decodeBase64(signatureLine);
assert(keyPacket.length === 42 && keyPacket.toString('ascii', 0, 2) === 'Ed', 'Invalid Minisign public key');
assert(signaturePacket.length === 74 && signaturePacket.toString('ascii', 0, 2) === 'ED', 'Expected a prehashed Minisign signature');
assert(keyPacket.subarray(2, 10).equals(signaturePacket.subarray(2, 10)), 'Updater signing key does not match the configured public key');
const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: keyPacket.subarray(10).toString('base64url') }, format: 'jwk' });
const digest = createHash('blake2b512');
for await (const chunk of createReadStream(installer)) digest.update(chunk);
const signedHash = signaturePacket.subarray(10);
assert(verify(null, digest.digest(), key, signedHash), 'Installer signature verification failed');
const prefix = 'trusted comment: ';
assert(comment?.startsWith(prefix), 'Missing Minisign trusted comment');
const trusted = comment.slice(prefix.length);
assert(verify(null, Buffer.concat([signedHash, Buffer.from(trusted)]), key, decodeBase64(proof)), 'Trusted comment signature verification failed');
assert.equal(trusted.split('\t').find(field => field.startsWith('version:')), `version:${version}`, 'Signed installer version differs from the tag');

const asset = `18h40-games-${version}-x64-setup.exe`;
const url = new URL(`/${repository}/releases/download/${tag}/${asset}`, base).href;
const manifest = { version, platforms: { 'windows-x86_64': { url, signature } } };
await mkdir(outputDir);
await copyFile(installer, join(outputDir, asset));
await writeFile(join(outputDir, `${asset}.sig`), signature);
await writeFile(join(outputDir, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Verified signed Windows x64 installer for ${tag}`);
