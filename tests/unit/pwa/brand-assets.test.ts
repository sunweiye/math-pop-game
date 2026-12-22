import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// These hashes cover the bundled images, independent of OS icon rendering.
const ICONS = [
  ['favicon.svg', 'd77ef8b17fac3deffb578d43e2f16867360cb13fe9e8ecb41f008952f9bf6ff9', 0],
  [
    'apple-touch-icon-180.png',
    'a068afb79661fa7bd6f15428499e7110ad18da378250677f51f6dc297a244f74',
    180,
  ],
  ['icon-192.png', 'ecd037851e3d354a0ae79e33ef3e3bf1c457fa1bd5efa848b8a436ce55e4858d', 192],
  ['icon-512.png', 'c3fad82c4c0a5b6803a06f96bcbd0a0959ec983d0f993f58ada09f2dfeb8a218', 512],
  ['maskable-192.png', 'df08526865966409ddef056b2669aa6878dff357f872ada1cbcdc95841ad9962', 192],
  ['maskable-512.png', 'aa17162ba30fd1396ca358b6f39ef90e56215a50f24fe940f03599086762d7d1', 512],
] as const;
function sha(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

test.each(ICONS)('public %s matches the reference brand asset bytes', (name, hash, size) => {
  const bytes = readFileSync(`public/icons/${name}`);
  expect(sha(bytes)).toBe(hash);
  if (size) {
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([size, size]);
  }
});

test('manifest identity and referenced icon purposes match the brand assets', () => {
  const config = readFileSync('vite.config.ts', 'utf8');
  const manifest = config.slice(config.indexOf('manifest: {'), config.indexOf('devOptions:'));
  for (const entry of [
    "id: '/'",
    "name: 'MATH-POP'",
    "short_name: 'MATH-POP'",
    "start_url: '/'",
    "scope: '/'",
    "display: 'standalone'",
    "background_color: '#e2f9cf'",
    "theme_color: '#e2f9cf'",
    "purpose: 'any'",
    "purpose: 'maskable'",
    "type: 'image/png'",
    'src: `/icons/icon-${size}.png`',
    'src: `/icons/maskable-${size}.png`',
  ]) {
    expect(manifest).toContain(entry);
  }
  const html = readFileSync('index.html', 'utf8');
  expect(html).toContain('href="/icons/favicon.svg"');
  expect(html).toContain('href="/icons/apple-touch-icon-180.png"');
});
