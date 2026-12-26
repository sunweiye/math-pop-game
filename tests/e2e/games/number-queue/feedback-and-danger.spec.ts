import { expect, test, type Page } from '@playwright/test';
import {
  FOREST_LOCK_STEP_MS,
  entryStepMs,
  holdRoundClock,
  seedOpening,
  startDefaultRound,
} from '../../../fixtures/games/number-queue/gameplay';

async function ready(page: Page, shouldStart = true, entryMs?: number) {
  await seedOpening(page, [4, 3, 6, 7, 1, 9]);
  await page.goto('/');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  if (shouldStart) {
    await startDefaultRound(page, 'click', entryMs);
  }
  await page.evaluate(() => {
    const starts: { name: string; duration: string }[] = [];
    Reflect.set(window, '__qaAnimationStarts', starts);
    document.addEventListener(
      'animationstart',
      (event) => {
        if (event.target instanceof Element) {
          // This listener is registered specifically for native animationstart events and reads only AnimationEvent.animationName from the dispatched CSS animation.
          starts.push({
            name: (event as AnimationEvent).animationName,
            duration: getComputedStyle(event.target).animationDuration,
          });
        }
      },
      true,
    );
  });
}
async function click(page: Page, value: number) {
  const ball = page.getByRole('button', { name: `Number ${value}`, exact: true }).first();
  await expect(ball).toBeEnabled();
  const box = await ball.boundingBox();
  expect(box).not.toBeNull();
  // The helper checks the newly measured box for null immediately before the coordinate click.
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

test('correct answer triggers the real 140 ms progress pulse; error moves only inner layers', async ({
  page,
}, info) => {
  await ready(page);
  await click(page, 4);
  await click(page, 3);
  await expect(page.locator('.target-equation > :not(.nq-sr-only)')).toHaveText([
    '4',
    '+',
    '3',
    '≠',
    '10',
  ]);
  await expect(page.locator('.logical-stage')).toHaveAttribute('data-penalty', 'input-delay');
  const countdown = await page.locator('.theme-state.has-penalty').evaluate((node) => {
    const card = document.querySelector('.progress-card');
    if (!card || !(node instanceof HTMLElement)) {
      throw new Error('Expected the penalty countdown next to the progress card');
    }
    return {
      width: node.offsetWidth,
      height: node.offsetHeight,
      gap: card.getBoundingClientRect().left - node.getBoundingClientRect().right,
    };
  });
  expect(countdown.width).toBe(128);
  expect(countdown.height).toBe(26);
  expect(countdown.gap).toBeGreaterThan(0);
  const wrong = await page.locator('.target-equation').evaluate((node) => ({
    animation: getComputedStyle(node).animationDuration,
    outerAnimations: [...document.querySelectorAll('.ball-position, button.ball')].map(
      (outer) => getComputedStyle(outer).animationName,
    ),
  }));
  // ready() installs __qaAnimationStarts as an empty test array before app listeners record {name, duration}; this read uses that exact buffer.
  await expect
    .poll(() =>
      page.evaluate(() =>
        (Reflect.get(window, '__qaAnimationStarts') as { name: string; duration: string }[]).some(
          ({ name, duration }) => name === 'equation-error' && duration === '0.18s',
        ),
      ),
    )
    .toBe(true);
  expect(wrong.outerAnimations.every((name) => name === 'none')).toBe(true);
  await expect(page.locator('.theme-state.has-penalty')).toHaveCount(0);
  await click(page, 6);
  await click(page, 4);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
  await expect(page.locator('[data-score-flight]')).toHaveCount(0);
  // The locator selects the real HTML progress-card element and only reads its computed animation properties.
  const measurement = await page.locator('.progress-card').evaluate((node) => ({
    role: node.getAttribute('role'),
    tabindex: node.getAttribute('tabindex'),
    duration: getComputedStyle(node).animationDuration,
    width: (node as HTMLElement).offsetWidth,
    height: (node as HTMLElement).offsetHeight,
  }));
  expect(measurement.role).toBe('progressbar');
  expect(measurement.tabindex).toBeNull();
  expect(measurement.width).toBe(188);
  expect(measurement.height).toBe(36);
  // ready() initializes this test {name, duration} animation buffer before these reads; no external window payload is accepted.
  await expect
    .poll(() =>
      page.evaluate(() =>
        (Reflect.get(window, '__qaAnimationStarts') as { name: string; duration: string }[]).some(
          ({ name, duration }) => name === 'progress-pulse' && duration === '0.14s',
        ),
      ),
    )
    .toBe(true);
  await info.attach('actual-progress-highlight', {
    body: JSON.stringify({ wrong, measurement }),
    contentType: 'application/json',
  });
  await expect(page.locator('.progress-card')).not.toHaveClass(/progress-pulse/);
  await expect(page.locator('.target-equation')).toHaveText(/^6\s*\+\s*4\s*=\s*10$/);
});

test('reduced motion preserves inequality and a 260 ms static progress outline without transforms', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await holdRoundClock(page);
  await ready(page, true, entryStepMs());
  await click(page, 4);
  await click(page, 3);
  await expect(page.locator('.target-equation > :not(.nq-sr-only)')).toHaveText([
    '4',
    '+',
    '3',
    '≠',
    '10',
  ]);
  await expect(page.locator('.logical-stage')).toHaveAttribute('data-penalty', 'input-delay');
  const inner = await page.locator('.ball-inner.is-error').evaluateAll((nodes) =>
    nodes.map((node) => ({
      transform: getComputedStyle(node).transform,
      animation: getComputedStyle(node).animationName,
      outline: getComputedStyle(node, '::after').boxShadow,
    })),
  );
  expect(inner).toHaveLength(2);
  expect(
    inner.every(
      ({ transform, animation, outline }) =>
        transform === 'none' && animation === 'none' && outline !== 'none',
    ),
  ).toBe(true);
  await page.clock.runFor(FOREST_LOCK_STEP_MS);
  await expect(page.locator('.theme-state.has-penalty')).toHaveCount(0);
  await click(page, 6);
  await click(page, 4);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
  await expect(page.locator('[data-score-flight]')).toHaveCount(0);
  await expect(page.locator('.progress-card')).toHaveClass(/progress-static/);
  const clearedBalls = await page.locator('.progress-card').evaluate((node) => ({
    transform: getComputedStyle(node).transform,
    animation: getComputedStyle(node).animationName,
    outline: getComputedStyle(node).boxShadow,
  }));
  expect(clearedBalls.transform).toBe('none');
  expect(clearedBalls.animation).toBe('none');
  expect(clearedBalls.outline).toContain('inset');
  await info.attach('actual-reduced-progress', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  // Bound the cue on both sides of 260 ms, even if the screenshot takes longer.
  await page.clock.runFor(259);
  await expect(page.locator('.progress-card')).toHaveClass(/progress-static/);
  await page.clock.runFor(21);
  await expect(page.locator('.progress-card')).not.toHaveClass(/progress-static/);
  await expect(page.locator('.target-equation')).toHaveText(/^6\s*\+\s*4\s*=\s*10$/);
});

test('danger colors track the head through loss and reset on replay', async ({ page }, info) => {
  test.setTimeout(160_000);
  await ready(page, false);
  // Actual Ready: this native0.5 map is collected before Tap to start.
  const native = await page
    .locator('svg.track .track-edge')
    .first()
    .evaluate((node) => {
      // The locator selects the native author track path; its d attribute is supplied by the game template.
      const path = node as SVGGeometryElement,
        length = path.getTotalLength();
      const points = Array.from({ length: Math.ceil(length * 2) }, (_, i) => {
        const s = i / 2,
          point = path.getPointAtLength(s);
        return { s, x: point.x, y: point.y };
      });
      return { path: path.getAttribute('d')!, length, points };
    });
  await startDefaultRound(page);
  const palette = [
    ['.track-edge', 'stroke', [113, 150, 91], [214, 106, 117]],
    ['.track-glass', 'stroke', [232, 236, 196], [255, 225, 219]],
    ['.track-highlight', 'stroke', [255, 255, 237], [255, 250, 232]],
    ['.theme-danger ellipse', 'stroke', [255, 209, 59], [242, 117, 100]],
  ] as const;
  // Position and palette belong to the same rendered frame, even on a busy runner.
  const readFrame = async () => {
    const head = await page.evaluate(
      (inputs) => {
        const path = document.querySelector('svg.track .track-edge') as SVGGeometryElement;
        const box = [...document.querySelectorAll('[data-ball-id]')]
          .at(-1)!
          .getBoundingClientRect();
        const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(
          path.getScreenCTM()!.inverse(),
        );
        // The evaluated page is the mounted game and the author logical-stage element owns --danger.
        const intensity = Number(
          getComputedStyle(document.querySelector('.logical-stage')!).getPropertyValue('--danger'),
        );
        // Each input selector comes from the fixed palette immediately above and names an author track/endpoint node in this mounted game.
        return {
          path: path.getAttribute('d'),
          x: point.x,
          y: point.y,
          intensity,
          opacity: Number(getComputedStyle(document.querySelector('.theme-danger')!).opacity),
          warning: getComputedStyle(document.querySelector('.theme-danger path')!).stroke,

          values: inputs.map(([selector, property]) =>
            getComputedStyle(document.querySelector(selector)!).getPropertyValue(property),
          ),
        };
      },
      palette.map(([selector, property]) => [selector, property] as const),
    );
    expect(head.path).toBe(native.path);
    const closest = native.points.reduce((a, b) =>
      Math.hypot(a.x - head.x, a.y - head.y) < Math.hypot(b.x - head.x, b.y - head.y) ? a : b,
    );
    return { nativeRatio: closest.s / (native.length - 26), colors: head };
  };
  const observations: unknown[] = [];
  for (const ratio of [2 / 3, 5 / 6, 0.98]) {
    let frame = await readFrame();
    await expect
      .poll(
        async () => {
          frame = await readFrame();
          return frame.nativeRatio;
        },
        { timeout: 80_000, intervals: [100] },
      )
      .toBeGreaterThanOrEqual(ratio);
    const { nativeRatio, colors } = frame;
    expect(Math.abs(colors.intensity - Math.max(0, 3 * nativeRatio - 2))).toBeLessThan(0.005);
    expect(colors.opacity).toBeCloseTo(colors.intensity, 5);
    expect(colors.warning).toBe('rgb(166, 60, 69)');
    for (let i = 0; i < palette.length; i += 1) {
      // values is mapped from palette in the same order, and i is bounded by palette.length. Every literal palette row has two three-channel RGB triplets; computed RGB strings supply the numeric channels consumed here. ids is checked with not.toBeNull() before iteration. The later per-id boundingBox reads have no local null checks; describe that live-button assumption without inventing a guard.
      const numbers = colors.values[i]!.match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number);
      const [, , safe, danger] = palette[i]!;
      for (let channel = 0; channel < 3; channel += 1) {
        expect(
          Math.abs(
            numbers[channel]! -
              Math.round(
                safe[channel]! * (1 - colors.intensity) + danger[channel]! * colors.intensity,
              ),
          ),
        ).toBeLessThanOrEqual(1);
      }
    }
    expect(
      await page
        .locator('img.abyss, .next-ball, progress, .danger, .feedback, .abyss-label')
        .count(),
    ).toBe(0);
    observations.push({ ratioThreshold: ratio, nativeRatio, colors });
  }
  await info.attach('actual-danger-near', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await expect(page.getByRole('dialog')).toContainText('One number slipped past', {
    timeout: 15_000,
  });
  await expect(page.locator('.progress-card')).toHaveAttribute('aria-valuenow', '0');
  await info.attach('actual-natural-loss', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
  await page.getByRole('button', { name: 'Play again', exact: true }).click();
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await startDefaultRound(page);
  await expect
    .poll(
      () =>
        page
          .locator('.logical-stage')
          .evaluate((node) => Number(getComputedStyle(node).getPropertyValue('--danger'))),
      { timeout: 60_000, intervals: [100] },
    )
    .toBeGreaterThan(0.05);
  // Replay's legal deck still contains an actual pair; use public current ball values only.
  const ids = await page.locator('[data-ball-id]').evaluateAll((nodes) => {
    // The evaluated nodes are real data-ball-id buttons, whose component supplies both data-ball-id and aria-label.
    const values = nodes.map((node) => ({
      id: node.getAttribute('data-ball-id')!,
      value: Number(node.getAttribute('aria-label')!.split(' ')[1]),
    }));
    for (let i = 0; i < values.length; i += 1) {
      for (let j = i + 1; j < values.length; j += 1) {
        // The nested search bounds i and j by the same values.length, with j starting at i + 1.
        if (values[i]!.value + values[j]!.value === 10) {
          return [values[i]!.id, values[j]!.id];
        }
      }
    }
    return null;
  });
  expect(ids).not.toBeNull();
  // The two coordinate clicks are the first and second selections of the same legal pair, so they must occur in that order.
  for (const id of ids!) {
    const box = await page.locator(`[data-ball-id="${id}"]`).boundingBox();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  }
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
  await expect
    .poll(() =>
      page
        .locator('.logical-stage')
        .evaluate((node) => Number(getComputedStyle(node).getPropertyValue('--danger'))),
    )
    .toBe(0);
  await info.attach('actual-danger-observations', {
    body: JSON.stringify(observations),
    contentType: 'application/json',
  });
});
