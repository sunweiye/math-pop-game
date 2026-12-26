import { expect, test, type Locator, type Page } from '@playwright/test';
import { seedOpening, startDefaultRound } from '../../../fixtures/games/number-queue/gameplay';

function balls(page: Page) {
  return page.locator('button[data-ball-id]');
}

async function clickMovingBall(ball: Locator, page: Page) {
  await ball.evaluate((element) =>
    element.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  const box = await ball.boundingBox();
  expect(box).not.toBeNull();
  // The helper checks its fresh bounding box for null before using coordinates.
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

// Collect live geometry throughout the effect, including its exact CSS keyframe extrema.
function observeEquationVisibility(element: Element) {
  // Empty collection has no unchecked elements; undefined is allowed by the declared optional union. This is fixture initialization, not validation of external data.
  const state = {
    complete: false,
    events: [] as string[],
    samples: [] as ReturnType<typeof sample>[],
  };
  window.__qaEquationVisibility = state;
  const box = (node: Element) => {
    const r = node.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  };
  function hasOverlap(a: ReturnType<typeof box>, b: ReturnType<typeof box>) {
    return (
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.1
    );
  }
  // The callback is installed on the actual target-equation element; its author target-card and game-frame ancestors remain mounted during this observation. The empty samples array only declares the sample buffer element type.
  const card = element.closest('.target-card')!;
  const frame = element.closest('.game-frame')!;
  // The live-region penalty notice shares this container but is visually hidden.
  const operands = () => [...element.querySelectorAll(':scope > :not(.nq-sr-only)')];
  const equation = () =>
    operands()
      .map((node) => node.textContent.trim())
      .join('');
  let began = 0;
  function sample(isKeyframeProbe = false) {
    const cardBox = box(card);
    const balls = [...frame.querySelectorAll('button[data-ball-id]')].map(box);
    const limits = [{ left: 0, right: innerWidth, top: 0, bottom: innerHeight }, cardBox];
    const ancestors = [];
    const unsupportedClips = [];
    let isVisible = true;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      const r = box(node);
      isVisible &&=
        style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0;
      const hasHorizontalClip =
        /hidden|clip|scroll|auto/.test(style.overflowX) ||
        /paint|strict|content/.test(style.contain);
      const hasVerticalClip =
        /hidden|clip|scroll|auto/.test(style.overflowY) ||
        /paint|strict|content/.test(style.contain);
      if (hasHorizontalClip || hasVerticalClip) {
        limits.push({
          left: hasHorizontalClip ? r.left : -Infinity,
          right: hasHorizontalClip ? r.right : Infinity,
          top: hasVerticalClip ? r.top : -Infinity,
          bottom: hasVerticalClip ? r.bottom : Infinity,
        });
      }
      if (style.clipPath !== 'none' || style.clip !== 'auto' || style.maskImage !== 'none') {
        unsupportedClips.push({
          tag: node.tagName,
          clipPath: style.clipPath,
          clip: style.clip,
          maskImage: style.maskImage,
        });
      }
      ancestors.push({
        tag: node.tagName,
        box: r,
        overflowX: style.overflowX,
        overflowY: style.overflowY,
        contain: style.contain,
        borderRadius: style.borderRadius,
      });
    }
    const style = getComputedStyle(card);
    // The target-card ancestor is an author HTML element; element is an Element, whose textContent is a string even when empty, rather than a Document node.
    const scaleX = (cardBox.right - cardBox.left) / (card as HTMLElement).offsetWidth;
    const scaleY = (cardBox.bottom - cardBox.top) / (card as HTMLElement).offsetHeight;
    const corners = [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius,
    ].map((radius) => {
      const parts = radius.split(' ').map(Number.parseFloat);
      // String.split(" ") always returns at least one entry, and the second coordinate falls back to that first entry; this is index availability, not a claim that arbitrary CSS text parses to finite numbers.
      return { x: parts[0]! * scaleX, y: (parts[1] ?? parts[0])! * scaleY };
    });
    function isInCard(x: number, y: number) {
      if (x < cardBox.left || x > cardBox.right || y < cardBox.top || y > cardBox.bottom) {
        return false;
      }
      return corners.every((radius, i) => {
        const cx = i === 0 || i === 3 ? cardBox.left + radius.x : cardBox.right - radius.x;
        const cy = i < 2 ? cardBox.top + radius.y : cardBox.bottom - radius.y;
        const isOutsideHorizontally = i === 0 || i === 3 ? x < cx : x > cx;
        const isOutsideVertically = i < 2 ? y < cy : y > cy;
        return (
          !isOutsideHorizontally ||
          !isOutsideVertically ||
          !radius.x ||
          !radius.y ||
          ((x - cx) / radius.x) ** 2 + ((y - cy) / radius.y) ** 2 <= 1
        );
      });
    }
    const items = operands().map((child) => {
      const range = document.createRange();
      range.selectNodeContents(child);
      const rects = [...range.getClientRects()].map(({ left, right, top, bottom }) => ({
        left,
        right,
        top,
        bottom,
      }));
      const css = getComputedStyle(child);
      // element.children contains Elements, so each child textContent is a string, including the empty string.
      // The four literal rectangle-corner rows each contain exactly x and y; these are not arbitrary-length coordinate arrays.
      return {
        text: child.textContent!.trim(),
        rects,
        font: css.font,
        color: css.color,
        visible:
          isVisible &&
          css.visibility === 'visible' &&
          Number(css.opacity) > 0 &&
          Number.parseFloat(css.fontSize) > 0,
        inside: rects.every(
          (r) =>
            limits.every(
              (l) =>
                r.left >= l.left && r.right <= l.right && r.top >= l.top && r.bottom <= l.bottom,
            ) &&
            [
              [r.left, r.top],
              [r.right, r.top],
              [r.left, r.bottom],
              [r.right, r.bottom],
            ].every(([x, y]) => isInCard(x!, y!)),
        ),
        overlaps: balls.filter((ball) => rects.some((r) => hasOverlap(r, ball))),
      };
    });
    const equationStyle = getComputedStyle(element);
    const matrix = new DOMMatrixReadOnly(
      equationStyle.transform === 'none' ? undefined : equationStyle.transform,
    );
    return {
      isKeyframeProbe,
      at: performance.now(),
      elapsed: performance.now() - began,
      feedbackId: element.getAttribute('data-feedback-id'),
      text: equation(),
      feedback: box(element),
      frame: box(frame),
      card: cardBox,
      items,
      ancestors,
      unsupportedClips,
      rawScrollWidth: element.scrollWidth,
      rawClientWidth: element.clientWidth,
      rawLocalOverflow: element.scrollWidth > element.clientWidth,
      transform: equationStyle.transform,
      localMatrix: [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f],
      grid: equationStyle.gridTemplateColumns,
      animations: element.getAnimations().map((a) => ({
        name: a instanceof CSSAnimation ? a.animationName : null,
        currentTime: a.currentTime,
        playState: a.playState,
        duration: a.effect?.getTiming().duration,
      })),
      cardOverlaps: balls.filter((ball) => hasOverlap(cardBox, ball)),
    };
  }
  for (const type of ['animationstart', 'animationend', 'animationcancel']) {
    element.addEventListener(type, (event) => {
      if (event instanceof AnimationEvent && event.animationName === 'equation-error') {
        state.events.push(type);
      }
    });
  }
  const capture = () => {
    const currentSample = sample();
    state.samples.push(currentSample);
    // A second clock read could cross 220 ms while the recorded sample is still below it.
    if (currentSample.elapsed < 220) {
      requestAnimationFrame(capture);
    } else {
      state.complete = true;
    }
  };
  const observer = new MutationObserver(() => {
    if (equation() !== '9+9≠10') {
      return;
    }
    began = performance.now();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // Vue applies the animation after nextTick. A busy renderer may miss an entire
      // direction between RAFs. Read each real computed matrix in the same task and
      // restore playback before paint, without advancing the simulation or app timers.
      const shake = element
        .getAnimations()
        .find(
          (animation) =>
            animation instanceof CSSAnimation && animation.animationName === 'equation-error',
        );
      if (!shake || typeof shake.currentTime !== 'number') {
        return;
      }
      const initialTime = shake.currentTime;
      for (const time of [45, 90, 135]) {
        shake.currentTime = time;
        state.samples.push(sample(true));
      }
      shake.currentTime = initialTime;
    }
    observer.disconnect();
    capture();
  });
  observer.observe(element, {
    childList: true,
    subtree: true,
    characterData: true,
    attributeFilter: ['data-error-active'],
  });
}

declare global {
  /** Browser observation storage used only by the equation-visibility probe. */
  interface Window {
    /** Result storage for the browser equation-visibility observer. */
    __qaEquationVisibility: {
      /** Whether the observer has finished collecting its samples. */
      complete: boolean;
      /** Native lifecycle events of the equation animation in dispatch order. */
      events: string[];
      /** Browser observations collected in timestamp order. */
      samples: EquationSample[];
    };
  }
}
/** One browser observation of equation visibility, bounds and animations. */
interface EquationSample {
  /** Whether this observation reads an explicit keyframe instead of live playback. */
  isKeyframeProbe: boolean;
  /** Browser observation timestamp in milliseconds. */
  at: number;
  /** Elapsed milliseconds from the observation sequence start. */
  elapsed: number;
  /** Rendered feedback identifier, or null when no identifier is present. */
  feedbackId: string | null;
  /** Observed rendered text. */
  text: string;
  /** Feedback presentation bounds in browser viewport pixels. */
  feedback: {
    /** Left edge in browser viewport pixels. */
    left: number;
    /** Right edge in browser viewport pixels. */
    right: number;
    /** Top edge in browser viewport pixels. */
    top: number;
    /** Bottom edge in browser viewport pixels. */
    bottom: number;
  };
  /** Game frame bounds in browser viewport pixels. */
  frame: {
    /** Left edge in browser viewport pixels. */
    left: number;
    /** Right edge in browser viewport pixels. */
    right: number;
    /** Top edge in browser viewport pixels. */
    top: number;
    /** Bottom edge in browser viewport pixels. */
    bottom: number;
  };
  /** Individual rendered text items inspected by the observer. */
  items: {
    /** Observed rendered text. */
    text: string;
    /** Browser rectangle records retained for the visibility checks. */
    rects: unknown[];
    /** Whether the observer found this item visibly rendered. */
    visible: boolean;
    /** Whether the item bounds lie within the expected frame. */
    inside: boolean;
    /** Overlap records retained by the observer. */
    overlaps: unknown[];
  }[];
  /** Clipping cases that the observer could not classify. */
  unsupportedClips: unknown[];
  /** Numeric components of the observed local transform matrix. */
  localMatrix: number[];
  /** Browser animation states captured with the sample. */
  animations: {
    /** Browser animation name, or null when no name is exposed. */
    name: string | null;
    /** Browser-reported animation time, or null before a timeline value is available. */
    currentTime: number | CSSNumberish | null;
    /** Native duration in milliseconds, or a CSS timing value for non-time-based animations. */
    duration: number | string | CSSNumericValue | undefined;
    /** Browser-reported animation playback state. */
    playState: string;
  }[];
  /** Card overlap records retained by the observer. */
  cardOverlaps: unknown[];
}

for (const width of [320, 375]) {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`actual addition error stays clear of balls at ${width}px (${reducedMotion})`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion });
      // Control only the browser's random input before module initialization, not the model or clock.
      const values = [9, 9, 1, 2, 3, 7];
      await seedOpening(page, values);
      await page.goto('/');
      await startDefaultRound(page);
      const before = await balls(page).evaluateAll((nodes) =>
        nodes.map((node) => ({
          id: node.getAttribute('data-ball-id'),
          label: node.getAttribute('aria-label'),
        })),
      );
      expect(before).toHaveLength(6);
      expect(before.map(({ label }) => label)).toEqual(values.map((value) => `Number ${value}`));
      // A birth prepends a button. Target the two original nines even across a slow click.
      const [first, second] = before;
      if (!first?.id || !second?.id) {
        throw new Error('Missing opening pair IDs');
      }
      await clickMovingBall(page.locator(`button[data-ball-id="${first.id}"]`), page);
      const feedback = page.locator('.target-equation');
      await feedback.evaluate(observeEquationVisibility);
      await clickMovingBall(page.locator(`button[data-ball-id="${second.id}"]`), page);
      await expect(balls(page)).toHaveCount(6);
      expect(
        await balls(page).evaluateAll((nodes) =>
          nodes.map((node) => ({
            id: node.getAttribute('data-ball-id'),
            label: node.getAttribute('aria-label'),
          })),
        ),
      ).toEqual(before);
      await expect(feedback.locator(':scope > :not(.nq-sr-only)')).toHaveText([
        '9',
        '+',
        '9',
        '≠',
        '10',
      ]);
      await expect(feedback.locator('.nq-sr-only')).toHaveText(
        'The chick is thinking. Wait a moment.',
      );
      await expect(feedback).not.toContainText('New pair');
      await page.waitForFunction(() => window.__qaEquationVisibility.complete);
      const geometry = await page.evaluate(() => window.__qaEquationVisibility);
      await info.attach('feedback-geometry', {
        body: JSON.stringify(geometry),
        contentType: 'application/json',
      });
      await info.attach('feedback-runtime', {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
      expect(geometry.samples.length).toBeGreaterThan(2);
      // geometry.samples.length is asserted greater than two before the last sample is read.
      expect(geometry.samples.at(-1)!.elapsed).toBeGreaterThanOrEqual(220);
      for (const sample of geometry.samples) {
        expect(sample.text).toBe('9+9≠10');
        expect(sample.feedback.left).toBeGreaterThanOrEqual(sample.frame.left);
        expect(sample.feedback.right).toBeLessThanOrEqual(sample.frame.right);
        expect(sample.items.map(({ text }) => text)).toEqual(['9', '+', '9', '≠', '10']);
        expect(sample.unsupportedClips).toEqual([]);
        for (const item of sample.items) {
          expect(item.rects.length).toBeGreaterThan(0);
          expect(item.visible).toBe(true);
          expect(item.inside).toBe(true);
          expect(item.overlaps).toEqual([]);
        }
        expect(sample.cardOverlaps).toEqual([]);
      }
      const active = geometry.samples.filter(({ animations }) =>
        animations.some(
          ({ name, currentTime }) =>
            name === 'equation-error' &&
            typeof currentTime === 'number' &&
            currentTime > 0 &&
            currentTime < 180,
        ),
      );
      if (reducedMotion === 'no-preference') {
        expect(geometry.events[0]).toBe('animationstart');
        // The JS deadline can remove the class before the final CSS frame.
        expect(geometry.events.slice(1)).toEqual([
          expect.stringMatching(/^animation(end|cancel)$/),
        ]);
        // An animation stuck on its first frame must fail even if seeking worked.
        const playback = active.filter((sample) => !sample.isKeyframeProbe);
        expect(playback.length).toBeGreaterThan(0);
        for (const sample of playback) {
          expect(sample.animations).toContainEqual(
            expect.objectContaining({
              name: 'equation-error',
              duration: 180,
              playState: 'running',
            }),
          );
        }
        const extrema = geometry.samples.filter((sample) => sample.isKeyframeProbe);
        expect(extrema.map(({ localMatrix }) => localMatrix[4])).toEqual([-2, 2, -1]);
        const times = active.flatMap(({ animations }) =>
          animations
            .filter(({ name }) => name === 'equation-error')
            .map(({ currentTime }) => currentTime)
            .filter((t): t is number => typeof t === 'number'),
        );
        expect(times.some((t) => t > 0 && t < 90)).toBe(true);
        expect(times.some((t) => t >= 90 && t < 180)).toBe(true);
        // sample() constructs localMatrix from [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f]; index 4 is always its translation-x entry.
        expect(active.some(({ localMatrix }) => localMatrix[4]! < 0)).toBe(true);
        // The sampled localMatrix is always the six explicit DOMMatrix fields; index 4 exists independently of animation state.
        expect(active.some(({ localMatrix }) => localMatrix[4]! > 0)).toBe(true);
        const settled = geometry.samples.filter(
          ({ elapsed, animations }) => elapsed >= 220 && animations.length === 0,
        );
        expect(settled.length).toBeGreaterThan(0);
        for (const sample of settled) {
          expect(sample.localMatrix).toEqual([1, 0, 0, 1, 0, 0]);
        }
      } else {
        expect(geometry.events).toEqual([]);
        for (const sample of geometry.samples) {
          expect(sample.animations).toEqual([]);
          expect(sample.localMatrix).toEqual([1, 0, 0, 1, 0, 0]);
        }
      }
    });
  }
}

test('pause preserves frame and HUD geometry while app status stays inaccessible', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await startDefaultRound(page);
  const frame = page.locator('.game-frame');
  const hud = page.locator('.hud');
  const before = { frame: await frame.boundingBox(), hud: await hud.boundingBox() };
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Keep playing', exact: true })).toBeFocused();
  const paused = { frame: await frame.boundingBox(), hud: await hud.boundingBox() };
  await expect(page.locator('.pwa-utilities, [data-install], [data-update]')).toHaveCount(0);
  await expect(page.locator('.game-world[inert]')).toHaveCount(1);
  await expect(
    page.locator('.app-header[inert][aria-hidden="true"] .app-status-button'),
  ).toBeDisabled();
  await expect(page.getByRole('dialog').getByRole('button')).toHaveCount(3);
  await page.getByRole('button', { name: 'Keep playing', exact: true }).click();
  const resumed = { frame: await frame.boundingBox(), hud: await hud.boundingBox() };
  await info.attach('pause-geometry', {
    body: JSON.stringify({ before, paused, resumed }),
    contentType: 'application/json',
  });
  for (const target of ['frame', 'hud'] as const) {
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      // The region/key literals narrow fixed property names. observation() may return null for absent frame/HUD nodes; this test expects those same nodes to remain mounted through pause/resume but has no local non-null guards for the measured snapshots.
      expect(Math.abs(paused[target]![key] - before[target]![key])).toBeLessThanOrEqual(0.5);
      expect(Math.abs(resumed[target]![key] - before[target]![key])).toBeLessThanOrEqual(0.5);
    }
  }
});
