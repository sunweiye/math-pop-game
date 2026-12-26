import { expect, test } from '@playwright/test';
import { entryStepMs, holdRoundClock } from '../../../fixtures/games/number-queue/gameplay';

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`Ball ink on a ${colorScheme} palette`, () => {
    test.use({
      viewport: { width: 375, height: 667 },
      deviceScaleFactor: 1,
      locale: 'en-US',
      colorScheme,
      forcedColors: 'active',
    });

    test('entering balls repaint their numbers when keyboard selection becomes available', async ({
      page,
      browserName,
    }, testInfo) => {
      await page.addInitScript(() => {
        Math.random = () => 0.9999999999999999;
      });
      await holdRoundClock(page);
      await page.goto('/');
      const forced = await page.evaluate(() => matchMedia('(forced-colors: active)').matches);
      expect(forced).toBe(true);
      await page.locator('.start-button').press('Enter');
      await page.getByRole('button', { name: 'Start game', exact: true }).press('Enter');
      // Sample actual disabled and enabled paint without moving the digits during capture.
      const midEntryMs = Math.floor(entryStepMs() / 2);
      await page.clock.runFor(midEntryMs);
      const balls = page.locator('button[data-ball-id]');
      const entering = page.locator('button[data-ball-id]:disabled').first();
      const disabledInk = await entering.evaluate((ball) => {
        const number = ball.querySelector('.ball-number');
        if (!number) {
          throw new Error('Missing number during entry');
        }
        const ink = getComputedStyle(number).color;
        return { ink, buttonInk: getComputedStyle(ball).color };
      });
      if (browserName === 'chromium') {
        expect(disabledInk.ink).toBe(disabledInk.buttonInk);
      }
      await page.clock.runFor(entryStepMs() - midEntryMs);
      await expect(page.locator('button[data-ball-id]:enabled')).toHaveCount(6);

      // Read the painted pixels before focus or selection can invalidate stale glyphs.
      const digits = await balls.locator('.ball-number').evaluateAll((nodes) =>
        nodes.map((node) => {
          // The ball locator scopes each number to a native button.
          const button = node.closest('button')!;
          const { left, top, width, height } = node.getBoundingClientRect();
          return {
            id: button.dataset.ballId,
            ink: getComputedStyle(node).color,
            buttonInk: getComputedStyle(button).color,
            x: Math.round(left + width / 2),
            y: Math.round(top + height / 2),
          };
        }),
      );
      expect(digits).toHaveLength(6);
      if (!digits[0] || !digits[1]) {
        throw new Error('Missing reference or target number');
      }
      const screenshot = await page.screenshot();
      await testInfo.attach('enabled balls', { body: screenshot, contentType: 'image/png' });

      const samples = await page.evaluate(
        async ({ image, digits }) => {
          const bitmap = new Image();
          bitmap.src = image;
          await bitmap.decode();
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const context = canvas.getContext('2d');
          if (!context) {
            throw new Error('Cannot read the screenshot');
          }
          context.drawImage(bitmap, 0, 0);
          return digits.map(({ x, y }) => {
            // Sample only the number face, excluding the borders and piece artwork.
            const { data } = context.getImageData(x - 13, y - 12, 26, 24);
            const colors: string[] = [];
            for (let i = 0; i < data.length; i += 4) {
              colors.push(`rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`);
            }
            return colors;
          });
        },
        { image: 'data:image/png;base64,' + screenshot.toString('base64'), digits },
      );

      for (const [index, digit] of digits.entries()) {
        const colors = samples[index];
        if (!colors) {
          throw new Error(`Missing pixel samples for ball ${digit.id}`);
        }
        const label = `Ball ${digit.id}`;
        expect(digit.ink).toBe(digits[0].ink);
        // Only Chromium emulates distinct enabled and disabled button inks here.
        if (browserName === 'chromium') {
          expect(digit.ink).toBe(digit.buttonInk);
          expect(digit.ink).not.toBe(disabledInk.ink);
          expect.soft(colors.includes(disabledInk.ink), label + ' has disabled ink').toBe(false);
        }
        expect
          .soft(colors.filter((color) => color === digit.ink).length, label + ' enabled ink pixels')
          .toBeGreaterThan(20);
      }
      const target = page.locator(`button[data-ball-id="${digits[1].id}"]`);
      await target.press('Enter');
      await expect(target).toHaveAttribute('aria-pressed', 'true');
    });
  });
}
