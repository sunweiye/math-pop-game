import { describe, expect, test } from 'vitest';
import * as config from '@/games/number-queue/model/config';
import { generateRuleTrack } from '@/games/number-queue/model/track';
import { ROUTES } from '../../../../fixtures/games/number-queue/rule-track-model';
const variants = [1, 4, 6, 10].map((target, turns) => ({
  rule: { target, operation: 'add' as const },
  turns,
}));

// Independent analytic measurement of the contract's M/H/semicircle SVG subset.
// This is not native SVG measurement or a browser/device verdict.
function analyticLength(path: string) {
  // This oracle accepts only the four reference M/H/A fixtures; each A supplies seven numeric operands, and the following assertions check the expected semicircle.
  const tokens = path.match(/[MHA]|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/gi)!;
  let i = 0;
  let x = 0;
  let y = 0;
  let total = 0;
  let arcs = 0;
  while (i < tokens.length) {
    const command = tokens[i++]!;
    if (command === 'M') {
      x = Number(tokens[i++]);
      y = Number(tokens[i++]);
    } else if (command === 'H') {
      const next = Number(tokens[i++]);
      total += Math.abs(next - x);
      x = next;
    } else {
      expect(command).toBe('A');
      const [rx, ry, rotation, large, sweep, nx, ny] = tokens.slice(i, i + 7).map(Number);
      i += 7;
      expect([rx, ry, rotation, large]).toEqual([50, 50, 0, 0]);
      expect([0, 1]).toContain(sweep);
      expect(Math.abs(nx! - x)).toBeLessThan(1e-9);
      expect(Math.abs(ny! - y)).toBe(100);
      total += 50 * Math.PI;
      x = nx!;
      y = ny!;
      arcs += 1;
    }
  }
  return { total, arcs, end: { x, y } };
}

describe('canonical analytic SVG geometry, not native measurement', () => {
  test.each(variants)(
    'canonical variant$turns retains its actual semicircles, length and endpoints',
    ({ rule, turns }) => {
      // The four declared variants use the matching 0 through 3 indexes in the fixed route table.
      const geometry = generateRuleTrack(rule),
        expected = ROUTES[turns]!;
      expect.soft(geometry.start).toEqual(expected.start);
      expect.soft(geometry.end).toEqual(expected.end);
      const measured = analyticLength(geometry.path);
      expect.soft(measured.arcs).toBe(turns);
      expect.soft(Math.abs(measured.total - expected.length)).toBeLessThanOrEqual(1e-6);
      expect(measured.end).toEqual(geometry.end);
    },
  );
  test('default-rule longest canonical route keeps1.5 logical ratio,56 spacing and300ms closure', () => {
    const measured = analyticLength(generateRuleTrack({ target: 10, operation: 'add' }).path);
    expect.soft(Math.abs(measured.total / (326 + 100 * Math.PI) - 1.5)).toBeLessThan(1e-9);
    expect(config.BALL_SPACING).toBe(56);
    expect(config.CLOSURE_MS).toBe(300);
  });
});
