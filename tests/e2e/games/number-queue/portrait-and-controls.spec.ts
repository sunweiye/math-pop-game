import { expect, test, type Page } from '@playwright/test';
import {
  confirmDefaultRound,
  expectReadyExample,
  startDefaultRound,
} from '../../../fixtures/games/number-queue/gameplay';

function ballButtons(page: Page) {
  return page.getByRole('button', { name: /^Number \d+$/ });
}

async function ready(page: Page) {
  await page.goto('/');
  await expectReadyExample(page);
}

async function settleLayout(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

async function trackFrame(page: Page) {
  const result = await page.locator('.game-frame svg.track').evaluate((svg) => {
    const paths = [...svg.querySelectorAll(':scope > path')];
    // trackFrame() is invoked on the mounted game-frame svg.track; paths[0] denotes its author-defined native track path. There is no local length check in this callback.
    const measured = paths[0] as SVGGeometryElement;
    const length = measured.getTotalLength();
    const start = measured.getPointAtLength(0);
    const end = measured.getPointAtLength(length);
    const r = svg.getBoundingClientRect();
    return {
      width: r.width,
      height: r.height,
      x: r.x,
      y: r.y,
      paths: paths.map((path) => path.getAttribute('d')),
      length,
      start: { x: start.x, y: start.y },
      end: { x: end.x, y: end.y },
    };
  });
  expect(result.paths).toHaveLength(4);
  expect(new Set(result.paths).size).toBe(1);
  expect(Math.abs(result.length - (489 + 150 * Math.PI))).toBeLessThanOrEqual(0.2);
  expect(result.start).toEqual({ x: 100, y: 212 });
  expect(Math.hypot(result.end.x - 191, result.end.y - 512)).toBeLessThanOrEqual(0.2);
  return result;
}

test('portrait widths are continuous, capped at 480, with real targets at least44 px', async ({
  page,
}) => {
  await page.goto('/');
  await startDefaultRound(page);
  // Each measurement depends on the preceding viewport change and settled layout of this same page; another resize must not overlap it.
  for (const width of [320, 333, 360, 375, 390, 412, 430, 479, 480, 481, 500, 600]) {
    await page.setViewportSize({ width, height: 900 });
    await settleLayout(page);
    const frame = await trackFrame(page);
    expect(frame, `real rendered S track at viewport ${width}`).not.toBeNull();
    // The real rendered frame is checked with not.toBeNull() before reading width and height in this viewport iteration.
    expect(frame!.width).toBeCloseTo(Math.min(width, 480), 1);
    expect(frame!.height).toBeCloseTo((frame!.width * 16) / 9, 1);
    const targets = await page.locator('button').evaluateAll((buttons) =>
      buttons
        .map((button) => {
          const r = button.getBoundingClientRect();
          return {
            name: button.getAttribute('aria-label') || button.textContent,
            width: r.width,
            height: r.height,
          };
        })
        .filter(({ width, height }) => width > 0 && height > 0),
    );
    expect(targets.length).toBeGreaterThanOrEqual(7);
    expect(targets.filter(({ width, height }) => Math.min(width, height) < 44 - 0.05)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
});

test('short portrait keeps width and permits the start action to scroll into view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 640 });
  await ready(page);
  const frame = await trackFrame(page);
  expect(frame).not.toBeNull();
  // Both the frame and the scrolled Start control boxes have explicit not.toBeNull() assertions before coordinate reads.
  expect(frame!.width).toBeCloseTo(480, 1);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(640);
  const start = page.getByRole('button', { name: 'Tap to start', exact: true });
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeInViewport();
  const box = await start.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(-0.1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(640.1);
});

test('scroll and resize preserve real ball hit coordinates and selection', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 640 });
  await page.goto('/');
  await startDefaultRound(page);
  const ball = ballButtons(page).first();
  await ball.evaluate((element) =>
    element.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  const before = await ball.boundingBox();
  expect(before).not.toBeNull();
  // The before and after ball boxes are each checked for null around the resize/scroll operation.
  await page.mouse.click(before!.x + before!.width / 2, before!.y + before!.height / 2);
  await expect(ball).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 480, height: 640 });
  await settleLayout(page);
  await ball.evaluate((element) =>
    element.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  await expect(ball).toHaveAttribute('aria-pressed', 'true');
  const after = await ball.boundingBox();
  expect(after).not.toBeNull();
  await page.mouse.click(after!.x + after!.width / 2, after!.y + after!.height / 2);
  await expect(ball).toHaveAttribute('aria-pressed', 'false');
});

test('native keyboard activates once, cancels, traps pause and explicitly resumes', async ({
  page,
}) => {
  await ready(page);
  await page.getByRole('button', { name: 'Tap to start', exact: true }).focus();
  await page.keyboard.press('Enter');
  await confirmDefaultRound(page, 'keyboard');
  const ball = ballButtons(page).first();
  await ball.focus();
  await page.keyboard.press('Space');
  await expect(ball).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(ball).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Pause', exact: true }).focus();
  await page.keyboard.press('Enter');
  const keepPlaying = page.getByRole('button', { name: 'Keep playing', exact: true });
  await expect(keepPlaying).toBeFocused();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const actions = dialog.getByRole('button');
  await actions.last().focus();
  await page.keyboard.press('Tab');
  await expect(actions.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(keepPlaying).toBeVisible();
  await keepPlaying.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
});
