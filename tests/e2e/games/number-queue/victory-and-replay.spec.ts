import { startDefaultRound } from '../../../fixtures/games/number-queue/gameplay';
import { expect, test, type Page } from '@playwright/test';

/** Native SVG geometry sampled in logical path units. */
interface NativeMap {
  /** SVG path data used for this native geometry sample. */
  path: string;
  /** Logical path length in SVG units. */
  length: number;
  /** Ordered native samples along the path. */
  points: {
    /** Distance from the path start in logical SVG units. */
    s: number;
    /** Horizontal coordinate in the logical SVG viewBox. */
    x: number;
    /** Vertical coordinate in the logical SVG viewBox. */
    y: number;
  }[];
}

async function readBoard(page: Page, native: NativeMap) {
  const board = await page.evaluate(() => {
    // readBoard() reads the attached author track and progressbar in one page evaluation. The track is native SVG; its non-null screen matrix and the mounted progressbar are scenario DOM preconditions, not generic query guarantees.
    const path = document.querySelector('svg.track .track-edge') as SVGGeometryElement;
    const inverse = path.getScreenCTM()!.inverse();
    const balls = [...document.querySelectorAll<HTMLButtonElement>('button[data-ball-id]')].map(
      (node) => {
        const box = node.getBoundingClientRect();
        const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(
          inverse,
        );
        // The query explicitly selects HTML ball buttons; each real NumberBall has a localized aria-label.
        return {
          id: Number(node.dataset.ballId),
          value: Number(node.getAttribute('aria-label')!.split(' ')[1]),
          x: point.x,
          y: point.y,
          disabled: node.disabled,
        };
      },
    );
    const dialog = document.querySelector('[role="dialog"]');
    const titleId = dialog?.getAttribute('aria-labelledby');
    return {
      balls,
      path: path.getAttribute('d'),
      clearedBalls: Number(
        document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow'),
      ),
      left:
        Number(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuemax')) -
        Number(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')),
      stock:
        Number(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuemax')) -
        Number(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')) -
        balls.length,
      dialog: dialog?.querySelector(`[id="${titleId}"]`)?.textContent ?? null,
    };
  });
  expect(board.path).toBe(native.path);
  return {
    ...board,
    length: native.length,
    balls: board.balls
      .map((ball) => {
        const nearest = native.points.reduce((a, b) =>
          Math.hypot(a.x - ball.x, a.y - ball.y) < Math.hypot(b.x - ball.x, b.y - ball.y) ? a : b,
        );
        return { ...ball, s: nearest.s };
      })
      .sort((a, b) => b.s - a.s),
  };
}

async function clickBall(page: Page, id: number) {
  const node = page.locator(`button[data-ball-id="${id}"]`);
  await expect(node).toBeEnabled();
  const box = await node.boundingBox();
  expect(box).not.toBeNull();
  // The newly measured ball box has a not.toBeNull() assertion immediately before its coordinate click.
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

test('a normal-speed front-first strategy clears all 50 balls, wins once and safely replays', async ({
  page,
}, info) => {
  test.setTimeout(600000);
  // A deterministic random stream, with the real production clock and state.
  await page.addInitScript(() => {
    let state = 9;
    Math.random = () => (state = (1664525 * state + 1013904223) >>> 0) / 0x100000000;
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Tap to start', exact: true })).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await expect(page.locator('.target-equation')).toHaveText(/^_\s*\+\s*_\s*=\s*10$/);
  // Ready: one real native sample map; no game clock has started.
  const native = await page
    .locator('svg.track .track-edge')
    .first()
    .evaluate((node) => {
      // This locator selects the author-supplied native track path, whose template always supplies d.
      const path = node as SVGGeometryElement,
        length = path.getTotalLength();
      const points = [];
      for (let s = 0; s <= length; s += 0.5) {
        const point = path.getPointAtLength(s);
        points.push({ s, x: point.x, y: point.y });
      }
      return { path: path.getAttribute('d')!, length, points };
    });
  const initial = await readBoard(page, native);
  expect(initial.length).toBeGreaterThanOrEqual(960);
  expect(Math.abs(initial.length - (489 + 150 * Math.PI))).toBeLessThanOrEqual(0.2);
  expect(initial.balls).toHaveLength(0);
  await startDefaultRound(page);
  const started = Date.now();
  let pending: { ids: number[]; at: number; first: boolean } | null = null;
  const seen = new Map<number, number>();
  const states = [];
  let maxLive = 0;
  let maxFront = 0;
  let previousCleared = -1;
  let hasSeenEmptyStock = false;
  // Each observation and timed click depends on the previous pending selection and live board state; preserve this normal-time play sequence.
  for (;;) {
    const board = await readBoard(page, native);
    maxLive = Math.max(maxLive, board.balls.length);
    maxFront = Math.max(maxFront, ...board.balls.map((ball) => ball.s));
    expect(board.left).toBe(50 - board.clearedBalls);
    expect(board.left - board.balls.length).toBeGreaterThanOrEqual(0);
    for (const ball of board.balls) {
      if (seen.has(ball.id)) {
        expect(ball.value).toBe(seen.get(ball.id));
      }
      seen.set(ball.id, ball.value);
    }
    if (board.clearedBalls !== previousCleared || board.stock === 0) {
      states.push({ atMs: Date.now() - started, ...board });
      previousCleared = board.clearedBalls;
    }
    if (board.stock === 0) {
      hasSeenEmptyStock = true;
      await expect(page.locator('progress')).toHaveCount(0);
    }
    if (board.dialog) {
      expect(board.dialog).toBe('All cleared!');
      break;
    }
    if (!pending && board.balls.every((ball) => !ball.disabled)) {
      for (const a of board.balls) {
        const b = board.balls.find((ball) => ball.id !== a.id && ball.value + a.value === 10);
        if (b) {
          pending = { ids: [a.id, b.id], at: Date.now(), first: false };
          break;
        }
      }
    }
    if (pending && !pending.first && Date.now() >= pending.at + 1500) {
      // pending is created only with ids: [a.id, b.id] after a legal partner is found. Both guarded pending branches therefore read a two-item pair.
      await clickBall(page, pending.ids[0]!);
      pending.first = true;
    }
    if (pending && Date.now() >= pending.at + 3000) {
      await clickBall(page, pending.ids[1]!);
      pending = null;
    }
    expect(Date.now() - started).toBeLessThan(500000);
    await page.waitForTimeout(80);
  }
  expect(seen.size).toBe(50);
  expect(maxLive).toBeLessThanOrEqual(8);
  expect(maxFront).toBeLessThanOrEqual(455 + 1);
  expect(hasSeenEmptyStock).toBe(true);
  // The result makes the underlying HUD inert until the player chooses replay.
  const progress = page.locator('[role="progressbar"]');
  await expect(progress).toHaveAttribute('aria-valuenow', '50');
  await expect(progress).toHaveAttribute('aria-valuemax', '50');
  await expect(progress).toHaveAttribute('aria-valuetext', '50 of 50 balls');
  await expect(page.locator('button[data-ball-id]')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toContainText('You collected all 50 numbers.');
  const replay = page.getByRole('button', { name: 'Play again', exact: true });
  await expect(replay).toBeFocused();
  const won = await readBoard(page, native);
  await page.waitForTimeout(350);
  expect(await readBoard(page, native)).toEqual(won);
  await info.attach('normal-time-victory-states', {
    body: JSON.stringify({
      initial,
      states,
      maxLive,
      maxFront,
      seen: [...seen],
      wallMs: Date.now() - started,
    }),
    contentType: 'application/json',
  });
  await info.attach('actual-production-win', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await replay.click();
  await expect(page.getByRole('button', { name: 'Tap to start', exact: true })).toBeFocused();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await startDefaultRound(page);
  const fresh = await readBoard(page, native);
  expect(fresh.balls).toHaveLength(6);
  expect(fresh.balls.every((ball) => !seen.has(ball.id))).toBe(true);
});
