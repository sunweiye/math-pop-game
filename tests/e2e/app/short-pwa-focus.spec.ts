import { expect, test, type Locator, type Page } from '@playwright/test';
import { readBuildId } from '../../fixtures/shared/pwa-builds';

async function viewport(page: Page) {
  return page.evaluate(() => ({
    left: visualViewport?.offsetLeft ?? 0,
    top: visualViewport?.offsetTop ?? 0,
    width: visualViewport?.width ?? innerWidth,
    height: visualViewport?.height ?? innerHeight,
  }));
}

async function fullyInViewport(page: Page, locator: Locator) {
  const box = await locator.boundingBox();
  const view = await viewport(page);
  expect(box).not.toBeNull();
  // The measured box is checked for null in this helper before coordinate comparisons.
  expect(box!.x).toBeGreaterThanOrEqual(view.left - 1);
  expect(box!.y).toBeGreaterThanOrEqual(view.top - 1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(view.left + view.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(view.top + view.height + 1);
  await expect(locator).toBeInViewport({ ratio: 0.99 });
}

async function paragraphMetrics(copy: Locator) {
  return copy.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const line = Number.parseFloat(getComputedStyle(node).lineHeight);
    let top = visualViewport?.offsetTop ?? 0;
    let bottom = top + (visualViewport?.height ?? innerHeight);
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(parent).overflowY)) {
        const box = parent.getBoundingClientRect();
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
    }
    return {
      top: r.top,
      left: r.left,
      width: r.width,
      height: r.height,
      bottom: r.bottom,
      line,
      firstLineBottom: r.top + line,
      clipTop: top,
      clipBottom: bottom,
      font: Number.parseFloat(getComputedStyle(node).fontSize),
    };
  });
}

async function firstLineReadable(page: Page, copy: Locator, minFont = 16) {
  const result = await paragraphMetrics(copy);
  expect(result.font).toBeGreaterThanOrEqual(minFont);
  expect(result.top).toBeGreaterThanOrEqual(result.clipTop - 1);
  expect(result.firstLineBottom).toBeLessThanOrEqual(result.clipBottom + 1);
  await expect(copy).toBeVisible();
  expect((await viewport(page)).height).toBeGreaterThan(0);
  return result;
}

async function fullCopyReachable(page: Page, copy: Locator, title: Locator, safe: Locator) {
  let metrics = await paragraphMetrics(copy);
  if (metrics.bottom > metrics.clipBottom + 1) {
    const scroll = await copy.evaluateHandle((node) => {
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (
          ['auto', 'scroll'].includes(getComputedStyle(parent).overflowY) &&
          parent.scrollHeight > parent.clientHeight + 1
        ) {
          return parent;
        }
      }
      return null;
    });
    expect(
      scroll.asElement(),
      'natural copy must be internally scrollable when clipped',
    ).not.toBeNull();
    await page.mouse.move(
      metrics.left + Math.min(metrics.width / 2, 20),
      Math.max(metrics.top, metrics.clipTop) + metrics.line / 2,
    );
    await page.mouse.wheel(0, Math.max(200, metrics.height));
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    metrics = await paragraphMetrics(copy);
  }
  expect(metrics.bottom).toBeLessThanOrEqual(metrics.clipBottom + 1);
  expect(metrics.bottom - metrics.line).toBeGreaterThanOrEqual(metrics.clipTop - 1);
  await fullyInViewport(page, title);
  await fullyInViewport(page, safe);
}

async function observation(page: Page) {
  return page.evaluate(() => {
    function rect(node: Element | null) {
      if (!node) {
        return null;
      }
      const r = node.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        docX: r.x + scrollX,
        docY: r.y + scrollY,
      };
    }
    return {
      build: document.querySelector('meta[name="math-pop-build"]')?.getAttribute('content'),
      scrollY,
      active: document.activeElement?.textContent?.trim(),
      frame: rect(document.querySelector('.game-frame')),
      hud: rect(document.querySelector('.hud')),
      dialog: rect(document.querySelector('[role="dialog"]')),
      title: rect(document.querySelector('[role="dialog"] .dialog-title')),
      buttons: [...document.querySelectorAll('[role="dialog"] button')].map((node) => ({
        text: node.textContent?.trim(),
        box: rect(node),
      })),
      game: {
        clearedBalls: document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'),
        target: document.querySelector('.target-card strong')?.textContent,
        progress: document.querySelector('progress')?.getAttribute('value'),
        balls: [...document.querySelectorAll('button[data-ball-id]')].map((node) => ({
          id: node.getAttribute('data-ball-id'),
          label: node.getAttribute('aria-label'),
          position: node.parentElement?.getAttribute('style'),
        })),
      },
    };
  });
}

function unchangedDocumentFrame(
  before: Awaited<ReturnType<typeof observation>>,
  after: Awaited<ReturnType<typeof observation>>,
) {
  for (const region of ['frame', 'hud'] as const) {
    for (const key of ['docX', 'docY', 'width', 'height'] as const) {
      // The literal region/key lists only narrow fixed keys. observation() can return null for missing nodes: the before/after frame and HUD values are an unguarded retained-layout contract of this scenario, not values proved non-null by this helper.
      expect(
        Math.abs(before[region]![key] - after[region]![key]),
        `${region}.${key}`,
      ).toBeLessThanOrEqual(1);
    }
  }
}

async function statusReachable(page: Page): Promise<void> {
  const trigger = page.locator('.app-shell > .game-stack > .app-header .app-status-button');
  await expect(trigger).toBeVisible();
  const point = await trigger.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return { top: scrollY, width: box.width, height: box.height, hit: node.contains(hit) };
  });
  expect(point.top).toBe(0);
  expect(Math.min(point.width, point.height)).toBeGreaterThanOrEqual(44);
  expect(point.hit).toBe(true);
  await fullyInViewport(page, trigger);
  const frame = await page.locator('.game-frame').boundingBox();
  if (!frame) {
    throw new Error('The board frame must be visible at ready');
  }
  for (const [selector, x, y, width, height] of [
    ['.app-header .wordmark', 12, 6, 136, 44],
    ['.app-header .app-status-button', 292, 6, 52, 50],
    ['.progress-card', 156, 126, 188, 36],
  ] as const) {
    const box = await page.locator(selector).boundingBox();
    if (!box) {
      throw new Error('Missing header element: ' + selector);
    }
    const scale = frame.width / 360;
    expect(Math.abs(box.x - frame.x - scale * x)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.y - frame.y - scale * y)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - scale * width)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - scale * height)).toBeLessThanOrEqual(1);
  }
}

for (const [width, height] of [
  [320, 450],
  [320, 568],
  [375, 667],
  [375, 812],
  [480, 500],
  [480, 640],
  [844, 390],
]) {
  test(`short PWA focus ${width}x${height}: readable entry/return and safe Restart without moving the stage`, async ({
    page,
  }, info) => {
    const expectedBuild = process.env.QA_APP_BUILD ?? readBuildId('dist');
    // Each declared viewport row has exactly width and height. fullyInViewport(safe) has checked that control before this later measurement, but safeBox itself has no immediate null assertion; do not describe the earlier measurement as a guard on this new result.
    await page.setViewportSize({ width: width!, height: height! });
    await page.goto('/');
    await expect(page.locator('meta[name="math-pop-build"]')).toHaveAttribute(
      'content',
      expectedBuild,
    );
    const start = page.getByRole('button', { name: 'Tap to start', exact: true });
    await expect(start).toBeFocused();
    await statusReachable(page);
    const brand = page.getByRole('heading', { level: 1, name: 'MATH-POP', exact: true });
    await expect(brand).toBeVisible();
    const ready = await observation(page);
    const trigger = page.locator('.app-status-button');
    for (const action of ['Escape', 'Back']) {
      await trigger.click();
      const status = page.locator('.app-status-dialog');
      await expect(status).toBeVisible();
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(brand).toHaveCount(0);
      await expect(status).toHaveAccessibleName('App status');
      await expect(
        status.getByRole('heading', { level: 2, name: 'App status', exact: true }),
      ).toBeVisible();
      await expect(
        page.locator('.app-header[inert][aria-hidden="true"] .app-status-button'),
      ).toBeDisabled();
      await expect(status.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
      await status.locator('[data-install]').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toHaveCount(1);
      const safe = dialog.getByRole('button', { name: 'Back', exact: true });
      await expect(safe).toBeFocused();
      const opened = await observation(page);
      await info.attach(`opened-${action}-rects`, {
        body: JSON.stringify(opened),
        contentType: 'application/json',
      });
      await info.attach(`opened-${action}-viewport`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      const title = dialog.getByRole('heading', { level: 2 });
      await expect(dialog).toHaveAccessibleName(await title.innerText());
      await fullyInViewport(page, title);
      expect(
        await title.evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize)),
      ).toBeGreaterThanOrEqual(22);
      const copy = dialog
        .locator('p')
        .filter({ hasText: /Look for Install app|Add the game to your home|Open Share/ });
      await firstLineReadable(page, copy);
      await fullyInViewport(page, safe);
      await fullCopyReachable(page, copy, title, safe);
      unchangedDocumentFrame(ready, await observation(page));
      const safeBox = await safe.boundingBox();
      expect(Math.min(safeBox!.width, safeBox!.height)).toBeGreaterThanOrEqual(44);
      expect(await page.locator('.game-world').evaluate((node) => node.hasAttribute('inert'))).toBe(
        true,
      );
      await expect(page.locator('.pwa-utilities')).toHaveCount(0);
      await expect(trigger).toBeDisabled();
      const actions = dialog.locator('button:not(:disabled)');
      await actions.last().focus();
      await page.keyboard.press('Tab');
      await expect(actions.first()).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(actions.last()).toBeFocused();
      if (action === 'Escape') {
        await page.keyboard.press('Escape');
      } else {
        await safe.click();
      }
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expect(status.locator('[data-install]')).toBeFocused();
      await expect(trigger).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect(brand).toBeVisible();
      await statusReachable(page);
      const returned = await observation(page);
      expect(returned.game).toEqual(ready.game);
      unchangedDocumentFrame(ready, opened);
      unchangedDocumentFrame(ready, returned);
      await info.attach(`returned-${action}-viewport`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    }
    await start.press('Enter');
    await page.locator('.setup-actions .green').click();
    await expect(page.locator('button[data-ball-id]').first()).toBeEnabled();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const paused = await observation(page);
    const pauseDialog = page.getByRole('dialog');
    await expect(pauseDialog).toContainText('Take a little break');
    await expect(pauseDialog.getByRole('button')).toHaveCount(3);
    await expect(trigger).toBeDisabled();
    await expect(page.locator('[data-install], [data-update]')).toHaveCount(0);
    await fullyInViewport(page, page.getByRole('button', { name: 'Keep playing', exact: true }));
    await fullyInViewport(
      page,
      page.getByRole('heading', { level: 2, name: 'Take a little break', exact: true }),
    );
    const restart = page.getByRole('button', { name: 'Restart game', exact: true });
    await restart.click();
    const setup = page.locator('.round-setup-dialog');
    await expect(setup).toBeVisible();
    const theme = setup.locator('input[name="round-theme"]:checked');
    await expect(theme).toBeFocused();
    await fullyInViewport(page, theme);
    await page.keyboard.press('Escape');
    await expect(start).toBeFocused();
    await statusReachable(page);
    await start.scrollIntoViewIfNeeded();
    await fullyInViewport(page, start);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    await expect(page.locator('button[data-ball-id]')).toHaveCount(0);
    await expect(page.locator('.ball-number')).toHaveCount(6);
    unchangedDocumentFrame(paused, await observation(page));
  });
}
