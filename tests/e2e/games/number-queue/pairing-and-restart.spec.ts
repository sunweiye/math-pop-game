import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  CLOSURE_STEP_MS,
  entryStepMs,
  holdAfterBirth,
  holdRoundClock,
  seedOpening,
  startDefaultRound,
  waitForPlayableBalls,
} from '../../../fixtures/games/number-queue/gameplay';

function balls(page: Page) {
  return page.locator('button[data-ball-id]');
}

const OPENING = [1, 9, 2, 8, 3, 7] as const;

async function ready(page: Page, values: readonly number[] = OPENING) {
  await holdRoundClock(page);
  await seedOpening(page, values);
  await page.goto('/');
  await startDefaultRound(page, 'click', entryStepMs());
  await expect(balls(page)).toHaveCount(6);
  // balls(page) selects button[data-ball-id]; the real NumberBall contract supplies an aria-label on each result.
  expect(
    await balls(page).evaluateAll((nodes) =>
      nodes.map((node) => Number(node.getAttribute('aria-label')!.split(' ')[1])),
    ),
  ).toEqual(values);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
}

async function clickMoving(page: Page, ball: Locator) {
  await expect(ball).toBeEnabled();
  await ball.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const box = await ball.boundingBox();
  expect(box).not.toBeNull();
  // The moving button box is measured and checked for null immediately before this click.
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

async function pair(
  page: Page,
  a: number,
  b: number,
  remaining: number,
  advanceMs = CLOSURE_STEP_MS,
) {
  await clickMoving(page, page.getByRole('button', { name: `Number ${a}`, exact: true }).first());
  await clickMoving(page, page.getByRole('button', { name: `Number ${b}`, exact: true }).first());
  await page.clock.runFor(advanceMs);
  await waitForPlayableBalls(page, remaining);
  await expect(balls(page)).toHaveCount(remaining);
  if (remaining) {
    await expect(balls(page).first()).toBeEnabled();
  }
}

async function state(page: Page) {
  // The selector yields real ball buttons with aria-label, rendered directly inside their ball-position wrapper; this test reads that specific parent structure.
  return page.evaluate(() => ({
    clearedBalls: document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow'),
    target: document.querySelector('.target-card strong')?.textContent,
    progress: document.querySelector('progress')?.getAttribute('value'),
    path: document.querySelector('svg.track .track-edge')?.getAttribute('d'),
    balls: [...document.querySelectorAll<HTMLButtonElement>('button[data-ball-id]')].map(
      (node) => ({
        id: Number(node.dataset.ballId),
        value: Number(node.getAttribute('aria-label')!.replace('Number ', '')),
        unavailable: node.getAttribute('aria-disabled') === 'true',
        position: node.parentElement!.getAttribute('style'),
      }),
    ),
  }));
}

async function centers(page: Page) {
  return balls(page).evaluateAll((nodes) => {
    // centers() runs on the attached game track while the real game frame is visible. The author path is native SVG and its screen matrix is expected to exist; there is no local matrix-null check.
    const path = document.querySelector('svg.track .track-edge') as SVGGeometryElement;
    const inverse = path.getScreenCTM()!.inverse();
    return nodes.map((node) => {
      const box = node.getBoundingClientRect();
      const p = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(
        inverse,
      );
      // balls(page) is a button[data-ball-id] locator, so its evaluated nodes are native HTML buttons.
      return { x: p.x, y: p.y, disabled: (node as HTMLButtonElement).disabled };
    });
  });
}

test('real clicks reject a wrong sum, accept reverse addition and visibly close the same survivors', async ({
  page,
}, info) => {
  await ready(page, [4, 3, 6, 7, 1, 9]);
  // Sample the track edge, excluding the decorative material inside SVG defs.
  const pathSamples = await page
    .locator('svg.track .track-edge')
    .first()
    .evaluate((node) => {
      // The locator selects the first native path under svg.track, so the evaluated node supports SVG geometry methods.
      const path = node as SVGGeometryElement;
      const result = [];
      const length = path.getTotalLength();
      for (let s = 0; s <= length; s += 0.5) {
        const point = path.getPointAtLength(s);
        result.push({ s, x: point.x, y: point.y });
      }
      return result;
    });
  const initial = await state(page);
  await clickMoving(page, page.getByRole('button', { name: 'Number 4', exact: true }));
  await clickMoving(page, page.getByRole('button', { name: 'Number 3', exact: true }));
  const locked = await state(page);
  const original = initial.balls.map(({ id, value }) => ({ id, value }));
  expect(locked.balls.map(({ id, value }) => ({ id, value }))).toEqual(original);
  expect(locked.balls.every(({ unavailable }) => unavailable)).toBe(true);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  const equation = page.locator('.target-equation > :not(.nq-sr-only)');
  await expect(equation).toHaveText(['4', '+', '3', '≠', '10']);
  // A normal birth follows the input lock. Include the new ball in every closure check.
  await page.clock.resume();
  await waitForPlayableBalls(page, 7);
  await holdAfterBirth(page);
  const beforeClosure = await state(page);
  expect(beforeClosure.balls.map(({ id, value }) => ({ id, value }))).toEqual([
    { id: Math.max(...original.map(({ id }) => id)) + 1, value: 0 },
    ...original,
  ]);
  const removed = initial.balls
    .filter(({ value }) => value === 4 || value === 6)
    .map(({ id }) => id);
  await clickMoving(page, page.getByRole('button', { name: 'Number 6', exact: true }));
  await clickMoving(page, page.getByRole('button', { name: 'Number 4', exact: true }));
  await expect(balls(page)).toHaveCount(5);
  // Inspect the closing gap before the survivors snap back into regular spacing.
  const sampleMs = Math.floor(CLOSURE_STEP_MS / 3);
  await page.clock.runFor(sampleMs);
  const middleCenters = await centers(page);
  expect(middleCenters.every(({ disabled: isDisabled }) => isDisabled)).toBe(true);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
  const middle = await state(page);
  await page.clock.runFor(CLOSURE_STEP_MS - sampleMs);
  await expect(balls(page).first()).toBeEnabled();
  const closed = await state(page);
  expect(closed.balls.map(({ id, value }) => ({ id, value }))).toEqual(
    beforeClosure.balls
      .filter(({ id }) => !removed.includes(id))
      .map(({ id, value }) => ({ id, value })),
  );
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
  await expect(equation).toHaveText(['6', '+', '4', '=', '10']);
  await expect(page.locator('.target-equation')).not.toContainText('New pair');
  const closedCenters = await centers(page);
  function inferArcs(points: typeof closedCenters) {
    return points.map((center) =>
      pathSamples.reduce((best, point) =>
        Math.hypot(center.x - point.x, center.y - point.y) <
        Math.hypot(center.x - best.x, center.y - best.y)
          ? point
          : best,
      ),
    );
  }
  const middleArcs = inferArcs(middleCenters);
  const arcs = inferArcs(closedCenters);
  // slice(1) has one fewer item than middleArcs; its callback index therefore addresses an existing preceding element of middleArcs.
  expect(
    Math.max(...middleArcs.slice(1).map((point, i) => point.s - middleArcs[i]!.s)),
  ).toBeGreaterThan(60);
  // arcs is produced by mapping these same closedCenters in order, so each center callback has a corresponding arc.
  closedCenters.forEach((center, i) =>
    expect(Math.hypot(center.x - arcs[i]!.x, center.y - arcs[i]!.y)).toBeLessThanOrEqual(1),
  );
  // The callback iterates arcs.slice(1), so arcs[i] is the existing preceding arc.
  arcs
    .slice(1)
    .forEach((point, i) => expect(Math.abs(point.s - arcs[i]!.s - 56)).toBeLessThanOrEqual(1));
  await info.attach('actual-clicks-closure-native-arcs', {
    body: JSON.stringify({
      initial,
      locked,
      beforeClosure,
      middle,
      closed,
      middleCenters,
      middleArcs,
      closedCenters,
      arcs,
    }),
    contentType: 'application/json',
  });
});

test('keyboard restart opens setup directly and starts a fresh same-track round', async ({
  page,
}, info) => {
  await page.goto('/');
  await startDefaultRound(page);
  await expect(balls(page).first()).toBeEnabled();
  // A birth prepends a button. Keep both identities from the same frame through the clicks.
  const opening = await balls(page).evaluateAll((buttons) =>
    buttons.map((button) => ({
      id: button.getAttribute('data-ball-id'),
      value: Number(button.querySelector('.ball-number')?.textContent),
    })),
  );
  const first = opening.find((a) => opening.some((b) => b.id !== a.id && a.value + b.value === 10));
  expect(first).toBeDefined();
  const second = opening.find((b) => b.id !== first!.id && first!.value + b.value === 10);
  expect(second).toBeDefined();
  await clickMoving(page, page.locator(`button[data-ball-id="${first!.id}"]`));
  await clickMoving(page, page.locator(`button[data-ball-id="${second!.id}"]`));
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const paused = await state(page);
  await page.getByRole('button', { name: 'Restart game', exact: true }).focus();
  await page.keyboard.press('Enter');
  const theme = page.locator('input[name="round-theme"]:checked');
  await expect(theme).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.setup-actions .secondary')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(theme).toBeFocused();
  await page.locator('.setup-actions .green').click();
  await waitForPlayableBalls(page, 6);
  await expect(balls(page).first()).toBeEnabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const restarted = await state(page);
  expect(restarted.clearedBalls).toBe('0');
  expect(restarted.target).toBe('10');
  expect(restarted.path).toBe(paused.path);
  expect(restarted.balls).toHaveLength(6);
  expect(
    restarted.balls.every(({ id }) => id > Math.max(...paused.balls.map(({ id }) => id))),
  ).toBe(true);
  await expect(page.locator('.pause-button')).toBeEnabled();
  await info.attach('actual-restart-states', {
    body: JSON.stringify({ paused, restarted }),
    contentType: 'application/json',
  });
  await info.attach('actual-restart-playing', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});

test('clearing six keeps cleared progress and immediately refills six before distance births', async ({
  page,
}, info) => {
  await ready(page);
  await pair(page, 1, 9, 4);
  await pair(page, 2, 8, 2);
  await pair(page, 3, 7, 6, entryStepMs());
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '6');
  await expect(page.locator('.target-card strong')).toHaveText('10');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Tap to start', exact: true })).toHaveCount(0);
  const batch = await state(page);
  expect(batch.balls).toHaveLength(6);
  expect(batch.balls.every(({ id }) => id >= 6)).toBe(true);
  expect(batch.progress).toBeUndefined();
  // Observe both normal distance births in real time.
  await page.clock.resume();
  await expect(balls(page)).toHaveCount(7, { timeout: 8000 });
  const spawned = await state(page);
  expect(spawned.clearedBalls).toBe('6');
  expect(spawned.target).toBe('10');
  const first = page.locator(`button[data-ball-id="${spawned.balls[0]!.id}"]`);
  await expect(first).toBeInViewport();
  await expect(balls(page)).toHaveCount(8, { timeout: 8000 });
  await expect(first).toHaveAttribute('aria-label', `Number ${spawned.balls[0]!.value}`);
  await expect(first).toBeInViewport();
  const second = await state(page);
  expect(second.clearedBalls).toBe('6');
  expect(second.target).toBe('10');
  await expect(page.locator('main')).not.toContainText('New pair');
  await info.attach('actual-atomic-six-normal-spawn', {
    body: JSON.stringify({ batch, spawned, second }),
    contentType: 'application/json',
  });
});

test('a real single survivor stays visible and keeps its ID/value through motion, pause and next spawn', async ({
  page,
}, info) => {
  await ready(page);
  await page.clock.resume();
  await expect(balls(page)).toHaveCount(7, { timeout: 7500 });
  // Keep the eighth ball out of the three closures and the single-survivor measurement.
  await holdAfterBirth(page);
  // The chosen pairs decide which of the seven real buttons survives. Track their original
  // nodes before any removal so a transient replacement between endpoint assertions fails.
  const recorder = await page.evaluateHandle(() => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('button[data-ball-id]')];
    const records = buttons.map((button) => ({
      button,
      id: Number(button.dataset.ballId),
      label: button.getAttribute('aria-label'),
      text: button.textContent,
      samples: new Array<boolean>(),
    }));
    let frame = 0;
    function observe() {
      for (const { button, id, label, text, samples } of records) {
        const rect = button.getBoundingClientRect();
        samples.push(
          button.isConnected &&
            Number(button.dataset.ballId) === id &&
            button.getAttribute('aria-label') === label &&
            button.textContent === text &&
            button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
            rect.width > 0 &&
            rect.height > 0 &&
            rect.right > 0 &&
            rect.bottom > 0 &&
            rect.left < innerWidth &&
            rect.top < innerHeight,
        );
      }
      frame = requestAnimationFrame(observe);
    }
    observe();
    return (id: number) => {
      cancelAnimationFrame(frame);
      return records.find((record) => record.id === id)?.samples ?? [];
    };
  });
  await pair(page, 1, 9, 5);
  await pair(page, 2, 8, 3);
  await pair(page, 3, 7, 1);
  const single = await state(page);
  expect(single.balls).toHaveLength(1);
  const survivor = single.balls[0]!;
  const node = page.locator(`button[data-ball-id="${survivor.id}"]`);
  await expect(node).toBeVisible();
  await expect(node).toBeInViewport();
  const before = await node.boundingBox();
  await page.clock.runFor(300);
  const moved = await node.boundingBox();
  expect(before).not.toBeNull();
  expect(moved).not.toBeNull();
  expect(Math.hypot(moved!.x - before!.x, moved!.y - before!.y)).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const paused = await state(page);
  await page.clock.resume();
  await page.waitForTimeout(350);
  expect(await state(page)).toEqual(paused);
  await page.getByRole('button', { name: 'Keep playing', exact: true }).click();
  await expect(balls(page)).toHaveCount(2, { timeout: 7500 });
  await expect(node).toBeVisible();
  await expect(node).toBeInViewport();
  await expect(node).toHaveAttribute('aria-label', `Number ${survivor.value}`);
  const nextSpawn = await state(page);
  const frames = await recorder.evaluate((finish, id) => finish(id), survivor.id);
  await recorder.dispose();
  await info.attach('survivor-frames', {
    body: JSON.stringify({ id: survivor.id, value: survivor.value, frames }),
    contentType: 'application/json',
  });
  expect(frames.length).toBeGreaterThan(1);
  expect(frames).not.toContain(false);
  expect(nextSpawn.clearedBalls).toBe('6');
  expect(nextSpawn.target).toBe('10');
  await expect(page.locator('main')).not.toContainText('New pair');
  await info.attach('actual-single-survivor', {
    body: JSON.stringify({ single, paused, nextSpawn }),
    contentType: 'application/json',
  });
  await info.attach('actual-single-next-spawn', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});

for (const moveFocus of [false, true]) {
  const outcome = moveFocus ? 'respects a deliberate focus change' : 'keeps play on a ball';
  test(`keyboard pair closure ${outcome}`, async ({ page }) => {
    await ready(page, [4, 3, 6, 7, 1, 9]);
    const pause = page.getByRole('button', { name: 'Pause', exact: true });
    const first = page.getByRole('button', { name: 'Number 4', exact: true });
    const second = page.getByRole('button', { name: 'Number 6', exact: true });
    await first.focus();
    await page.keyboard.press('Space');
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await second.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
    await expect(balls(page).first()).toBeDisabled();
    expect(await pause.evaluate((node) => node === document.activeElement)).toBe(false);
    if (moveFocus) {
      await pause.focus();
    }
    await page.clock.runFor(CLOSURE_STEP_MS);
    await expect(balls(page).first()).toBeEnabled();
    if (moveFocus) {
      await expect(pause).toBeFocused();
      return;
    }
    const next = balls(page).first();
    await expect(next).toBeFocused();
    await page.keyboard.press('Space');
    await expect(next).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}
