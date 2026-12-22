import { expect, test } from '@playwright/test';
import { startDefaultRound } from '../../../fixtures/games/number-queue/gameplay';

// These are browser-emulated input/preferences, not physical-device acceptance.
test.use({ hasTouch: true });

test('touch selects and cancels the same real ball exactly once', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await startDefaultRound(page, 'tap');
  const ball = page.locator('button[data-ball-id]').first();
  // Each touch must finish and expose its pressed state before the next touch toggles the same moving ball.
  for (const pressed of ['true', 'false']) {
    const box = await ball.boundingBox();
    expect(box).not.toBeNull();
    // The immediately preceding not.toBeNull() assertion checks this measured box before its coordinates are used for the next touch.
    await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await expect(ball).toHaveAttribute('aria-pressed', pressed);
  }
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
});

test('reduced motion removes selection decoration while necessary movement continues', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await startDefaultRound(page);
  const ball = page.locator('button[data-ball-id]').first();
  await ball.focus();
  await page.keyboard.press('Space');
  await expect(ball).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => ball.locator('.ball-inner').evaluate((node) => getComputedStyle(node).transform))
    .toBe('none');
  const before = await ball.boundingBox();
  expect(before).not.toBeNull();
  await expect
    .poll(async () => {
      const after = await ball.boundingBox();
      // The outer test checks the captured before box for null before installing this poll callback; each new after box is handled by the conditional expression.
      return after ? Math.hypot(after.x - before!.x, after.y - before!.y) : 0;
    })
    .toBeGreaterThan(1);
  await expect(page.locator('.target-card strong')).toHaveText('10');
});

test('short landscape scrolls to start and observed page resources stay same-origin', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/');
  await expect(
    page.getByText('Portrait works best. Scroll to see the whole game.', { exact: true }),
  ).toBeVisible();
  const frame = await page.locator('.game-frame').boundingBox();
  expect(frame).not.toBeNull();
  // The frame bounding box is checked for null immediately before reading its dimensions.
  expect(frame!.width).toBeCloseTo(320, 1);
  expect(frame!.height).toBeCloseTo((320 * 16) / 9, 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
  const start = page.getByRole('button', { name: 'Tap to start', exact: true });
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeInViewport();
  await startDefaultRound(page);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
  const origin = new URL(page.url()).origin;
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.filter((url) => new URL(url).origin !== origin)).toEqual([]);
});
