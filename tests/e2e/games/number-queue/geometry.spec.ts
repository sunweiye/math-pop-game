import { expect, test } from '@playwright/test';
import { generateRuleTrack, pointAt, sampleTrack } from '@/games/number-queue/model/track';

// Isolated native SVG geometry contract. Actual application rendering/input is a separate test.
test('four canonical rules have native endpoints, safe entry spacing and one sampled arc map', async ({
  page,
}, info) => {
  const fixtures = [
    {
      target: 1,
      turns: 0,
      expectedLength: 212,
      end: { x: 312, y: 212 },
      batchSize: 2,
      expectedBounds: { x: 100, y: 212, width: 212, height: 0 },
    },
    {
      target: 4,
      turns: 1,
      expectedLength: 336 + 50 * Math.PI,
      end: { x: 64, y: 312 },
      batchSize: 6,
      expectedBounds: { x: 64, y: 212, width: 236, height: 100 },
    },
    {
      target: 6,
      turns: 2,
      expectedLength: 444 + 100 * Math.PI,
      end: { x: 264, y: 412 },
      batchSize: 6,
      expectedBounds: { x: 60, y: 212, width: 240, height: 200 },
    },
    {
      target: 10,
      turns: 3,
      expectedLength: 489 + 150 * Math.PI,
      end: { x: 191, y: 512 },
      batchSize: 6,
      expectedBounds: { x: 60, y: 212, width: 240, height: 300 },
    },
  ].map((row) => ({
    ...row,
    geometry: generateRuleTrack({ target: row.target, operation: 'add' }),
  }));
  await page.setContent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 640" width="360" height="640"></svg>',
  );
  const observations = await page.evaluate(
    (inputs) =>
      inputs.map(
        ({
          target,
          turns,
          expectedLength,
          end: expectedEnd,
          expectedBounds,
          batchSize,
          geometry,
        }) => {
          // setContent() creates the svg element before this evaluate callback; each input installs its native path into that same svg.
          const svg = document.querySelector('svg')!;
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', geometry.path);
          svg.replaceChildren(path);
          const length = path.getTotalLength();
          const samples = [];
          for (let s = 0; s < length; s += 1) {
            const { x, y } = path.getPointAtLength(s);
            samples.push({ s, x, y });
          }
          const end = path.getPointAtLength(length);
          samples.push({ s: length, x: end.x, y: end.y });
          const probes = [
            -1,
            0,
            28.5,
            55.25,
            56,
            83.75,
            120.5,
            234.75,
            280,
            400.5,
            length - 0.1,
            length,
            length + 1,
          ].map((s) => {
            const p = path.getPointAtLength(s);
            return { s, x: p.x, y: p.y };
          });
          let minChord = Infinity;
          for (let s = 0; s + 56 <= length; s += 1) {
            const a = path.getPointAtLength(s);
            const b = path.getPointAtLength(s + 56);
            minChord = Math.min(minChord, Math.hypot(a.x - b.x, a.y - b.y));
          }
          let minNonAdjacent = Infinity;
          const spaced = samples.filter((_, i) => i % 4 === 0);
          for (const a of spaced) {
            for (const b of spaced) {
              if (b.s - a.s >= 112) {
                minNonAdjacent = Math.min(minNonAdjacent, Math.hypot(a.x - b.x, a.y - b.y));
              }
            }
          }
          const initial = Array.from({ length: batchSize }, (_, i) => 32 + i * 56).map((s) => {
            const p = path.getPointAtLength(s);
            return { s, x: p.x, y: p.y };
          });
          const bounds = path.getBBox();
          return {
            target,
            turns,
            expectedLength,
            expectedEnd,
            expectedBounds,
            batchSize,
            geometry,
            length,
            samples,
            probes,
            initial,
            minChord,
            minNonAdjacent,
            bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
          };
        },
      ),
    fixtures,
  );

  for (const result of observations) {
    expect(Math.abs(result.length - result.expectedLength)).toBeLessThanOrEqual(0.2);
    expect(result.length).toBeGreaterThan(32 + (result.batchSize - 1) * 56);
    expect(result.initial).toHaveLength(result.batchSize);
    expect(result.geometry.path.match(/\bA\b/g) ?? []).toHaveLength(result.turns);
    expect(result.samples[0]).toEqual({ s: 0, x: 100, y: 212 });
    // Each sample list contains the explicit endpoint appended after unit-step sampling. The lengths loop starts at 1 and stops before lengths.length, so both adjacent indices exist.
    const endpoint = result.samples.at(-1)!;
    expect(
      Math.hypot(endpoint.x - result.expectedEnd.x, endpoint.y - result.expectedEnd.y),
    ).toBeLessThanOrEqual(0.2);
    expect(result.minChord).toBeGreaterThanOrEqual(52);
    expect(result.minNonAdjacent).toBeGreaterThanOrEqual(52);
    expect(result.bounds.x).toBeCloseTo(result.expectedBounds.x, 1);
    expect(result.bounds.width).toBeCloseTo(result.expectedBounds.width, 1);
    expect(result.bounds.y).toBe(result.expectedBounds.y);
    expect(result.bounds.height).toBeCloseTo(result.expectedBounds.height, 1);
    for (const ball of result.initial) {
      expect(ball.s).toBeLessThan(result.length);
      expect(ball.x - 26).toBeGreaterThanOrEqual(0);
      expect(ball.x + 26).toBeLessThanOrEqual(360);
      expect(ball.y - 26).toBeGreaterThanOrEqual(0);
      expect(ball.y + 26).toBeLessThanOrEqual(640);
    }
    // Bridge captured native measurements into the public synchronous sampler.
    // Every returned coordinate came from this browser's real SVG implementation.
    const native = new Map(result.samples.map((point) => [point.s, point]));
    const sampled = sampleTrack({
      getTotalLength: () => result.length,
      getPointAtLength: (s: number) => {
        // The captured native map contains every integer arc position and the exact endpoint, matching sampleTrack() requests. The synchronous bridge supplies only x/y, the only point members consumed by that sampler; it is not a complete native DOMPoint.
        const { x, y } = native.get(s)!;
        return { x, y } as DOMPoint;
      },
    });
    expect(sampled.length).toBe(result.length);
    for (const expected of result.probes) {
      const actual = pointAt(sampled, expected.s);
      expect(Math.hypot(actual.x - expected.x, actual.y - expected.y)).toBeLessThanOrEqual(1);
    }
  }
  expect(new Set(fixtures.map(({ geometry }) => geometry.path)).size).toBe(4);
  const lengths = observations.map(({ length }) => length);
  for (let i = 1; i < lengths.length; i += 1) {
    expect(lengths[i]!).toBeGreaterThan(lengths[i - 1]!);
  }
  await info.attach('isolated-native-canonical-geometry', {
    body: JSON.stringify(observations),
    contentType: 'application/json',
  });
});
