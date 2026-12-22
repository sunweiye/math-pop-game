import { expect, test, type Page } from '@playwright/test';
import {
  startDefaultRound,
  waitForPlayableBalls,
} from '../../../fixtures/games/number-queue/gameplay';

async function board(page: Page) {
  // board() is called after the real running board is shown; GameHud renders the progressbar that this callback queries.
  // The selector yields the real NumberBall buttons, whose template supplies aria-label and a ball-position parent.
  return page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const titleId = dialog?.getAttribute('aria-labelledby');
    return {
      clearedBalls: Number(
        document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow'),
      ),
      left:
        Number(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuemax')) -
        Number(document.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')),
      balls: [...document.querySelectorAll<HTMLButtonElement>('[data-ball-id]')].map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
          width: rect.width,
          height: rect.height,
          id: Number(node.dataset.ballId),
          value: Number(node.getAttribute('aria-label')!.split(' ')[1]),
          position: node.parentElement!.getAttribute('style'),
          disabled: node.disabled || node.getAttribute('aria-disabled') === 'true',
        };
      }),
      dialog: dialog?.querySelector(`[id="${titleId}"]`)?.textContent ?? null,
    };
  });
}

for (const tailSize of [2, 4]) {
  test(`the default round reaches a final batch of ${tailSize} without time or state injection`, async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    // Lawful constant extreme input leaves pairs in every batch, including any reset.
    await page.addInitScript(() => {
      Math.random = () => 0.9999999999999999;
    });
    await page.goto('/');
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    await startDefaultRound(page);
    const snapshots = [],
      seen = new Map<number, number>(),
      removed = new Set<number>();
    if (tailSize === 4) {
      // Four actual forward-distance births: initial6+4=10, stock44-4=40=6k+4.
      // Observe each successive birth count on the same moving board before advancing to the next expected count.
      for (const count of [7, 8, 9, 10]) {
        await expect(page.locator('[data-ball-id]')).toHaveCount(count, { timeout: 10_000 });
      }
      const ten = await board(page);
      expect(ten.clearedBalls).toBe(0);
      expect(ten.left - ten.balls.length).toBe(40);
      snapshots.push({ phase: 'four-actual-normal-births', state: ten });
    }
    // Each removal changes stock, ids and the next batch; record and validate its settled result before choosing the next live pair.
    for (let pairs = 0; pairs < 25; pairs += 1) {
      const before = await board(page),
        stock = before.left - before.balls.length;
      snapshots.push({ phase: 'before-pair', state: before });
      expect(before.dialog).toBeNull();
      expect(before.left).toBe(50 - before.clearedBalls);
      for (const ball of before.balls) {
        if (seen.has(ball.id)) {
          expect(ball.value).toBe(seen.get(ball.id));
        }
        expect(removed.has(ball.id)).toBe(false);
        seen.set(ball.id, ball.value);
      }
      if (stock === 0 && before.balls.length === tailSize) {
        expect(before.clearedBalls).toBe(50 - tailSize);
        expect(before.balls.every(({ disabled: isDisabled }) => !isDisabled)).toBe(true);
        expect(seen.size).toBe(50);
        expect(removed.size).toBe(50 - tailSize);
        const remaining = [...before.balls];
        while (remaining.length) {
          // remaining.shift() is inside while (remaining.length). first is asserted defined after a search that also proves a distinct complementary partner; each click rectangle is checked before use.
          const a = remaining.shift()!,
            index = remaining.findIndex((b) => a.value + b.value === 10);
          expect(index).toBeGreaterThanOrEqual(0);
          remaining.splice(index, 1);
        }
        await info.attach(`actual-tail${tailSize}-states`, {
          body: JSON.stringify(snapshots),
          contentType: 'application/json',
        });
        await info.attach(`actual-tail${tailSize}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
        return;
      }
      const first = before.balls.find((a) =>
        before.balls.some((b) => a.id !== b.id && a.value + b.value === 10),
      );
      expect(first).toBeDefined();
      // The containing case checks first with toBeDefined() before invoking this partner-search callback.
      const second = before.balls.find((b) => b.id !== first!.id && b.value + first!.value === 10)!;
      const ids = [first!.id, second.id];
      // Capture both centers and their enabled states on the same frame before real mouse input.
      for (const ball of [first!, second]) {
        expect(ball.disabled).toBe(false);
        expect(ball.width).toBeGreaterThan(0);
        expect(ball.height).toBeGreaterThan(0);
        await page.mouse.click(ball.x, ball.y);
      }
      await expect(page.getByRole('progressbar')).toHaveAttribute(
        'aria-valuenow',
        String(before.clearedBalls + 2),
      );
      const expectedCount =
        before.balls.length === 2 && stock > 0 ? Math.min(6, stock) : before.balls.length - 2;
      await waitForPlayableBalls(page, expectedCount);
      await expect(page.locator('[data-ball-id]')).toHaveCount(expectedCount);
      await expect(page.locator('[data-ball-id]').first()).toBeEnabled();
      const after = await board(page);
      const disappeared = before.balls
        .filter((a) => !after.balls.some((b) => a.id === b.id))
        .map(({ id }) => id);
      expect(disappeared.sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
      ids.forEach((id) => removed.add(id));
      if (before.balls.length === 2 && stock > 0) {
        expect(after.left - after.balls.length).toBe(stock - expectedCount);
        expect(after.balls.every(({ id }) => !seen.has(id))).toBe(true);
        snapshots.push({ phase: `atomic-batch${expectedCount}`, state: after });
      }
    }
    throw new Error(`Actual public50 clearing failed to reach tail${tailSize}`);
  });
}
