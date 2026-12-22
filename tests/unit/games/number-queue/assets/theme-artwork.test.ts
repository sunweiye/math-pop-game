import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import artwork from '../../../../fixtures/games/number-queue/theme-artwork.json';

test.each(Object.entries(artwork))(
  'the artwork for %s matches its reference bytes',
  (path, hash) => {
    const svg = readFileSync(`src/games/number-queue/assets/themes/${path}`);
    expect(createHash('sha256').update(svg).digest('hex')).toBe(hash);
  },
);
