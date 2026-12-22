import { startDefaultRound } from '../../fixtures/games/number-queue/gameplay';
import { expect, test } from '@playwright/test';

test('the actual root loads the default addition game with no production Probe', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  await expect(page.locator('#app')).toHaveCount(1);
  await expect(page.locator('main')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Tap to start', exact: true })).toBeVisible();
  await expect(page.locator('.target-card strong')).toHaveText('10');
  await expect(page.locator('.target-equation')).toHaveText(/^_\s*\+\s*_\s*=\s*10$/);
  await startDefaultRound(page);
  await expect(page.getByText('MATH-POP tooling probe', { exact: true })).toHaveCount(0);
  await expect(page.getByText('probe-v1', { exact: true })).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
