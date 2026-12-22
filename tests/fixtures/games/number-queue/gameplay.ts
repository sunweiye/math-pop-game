import { expect, type Locator, type Page } from '@playwright/test';

type Input = 'click' | 'tap' | 'keyboard';

async function activate(button: Locator, input: Input): Promise<void> {
  if (input === 'keyboard') {
    await button.focus();
    await button.press('Enter');
  } else if (input === 'tap') {
    await button.tap();
  } else {
    await button.click();
  }
}

/** Supply legal random draws for a balanced fifty-ball addition round, without changing game state. */
export async function seedOpening(page: Page, values: readonly number[]): Promise<void> {
  const deck = [0, 10, 1, 9, 2, 8, 3, 7, 4, 6, 5, 5];
  const draws: number[] = [];
  while (deck.length < 50) {
    draws.push(0.25);
    deck.push(1, 9);
  }
  const rest = [...deck];
  for (const value of values) {
    const index = rest.indexOf(value);
    expect(index).toBeGreaterThanOrEqual(0);
    rest.splice(index, 1);
  }
  // Choose each shuffle index so the requested values precede the remaining balanced stock.
  const desired = [...values, ...rest];
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = deck.findIndex((value) => value === desired[i]);
    expect(j).toBeGreaterThanOrEqual(0);
    expect(j).toBeLessThanOrEqual(i);
    draws.push((j + 0.5) / (i + 1));
    // The descending shuffle visits only in-range source indices.
    deck[j] = deck[i]!;
  }
  await page.addInitScript((tape) => {
    let index = 0;
    Math.random = () => tape[index++] ?? 0;
  }, draws);
}

export async function expectReadyExample(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Tap to start', exact: true })).toBeVisible();
  await expect(
    page.locator('.ball-position[aria-hidden="true"] span.ball .ball-number'),
  ).toHaveText(['0', '10', '1', '9', '2', '8']);
  await expect(page.locator('[data-ball-id]')).toHaveCount(0);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
}

/** Observe the first playable frame instead of losing real spawn time to locator backoff. */
export async function waitForPlayableBalls(page: Page, count: number): Promise<void> {
  await page.waitForFunction(
    (expected) => {
      const balls = document.querySelectorAll<HTMLButtonElement>('button[data-ball-id]');
      return (
        balls.length === expected &&
        [...balls].every((ball) => !ball.disabled && ball.getAttribute('aria-disabled') !== 'true')
      );
    },
    count,
    { timeout: 5000 },
  );
}

export async function confirmDefaultRound(page: Page, input: Input = 'click'): Promise<void> {
  const setup = page.getByRole('dialog', { name: 'Choose your game' });
  await expect(setup.locator('input[name="round-theme"]:checked')).toHaveValue('forest');
  await expect(setup.locator('input[name="round-operation"]:checked')).toHaveValue('add');
  await expect(setup.locator('input[name="round-target"]:checked')).toHaveValue('10');
  await expect(page.locator('[data-ball-id]')).toHaveCount(0);
  await activate(setup.getByRole('button', { name: 'Start game', exact: true }), input);
  await waitForPlayableBalls(page, 6);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Number \d+$/ })).toHaveCount(6);
  await expect(page.locator('button[data-ball-id]:enabled')).toHaveCount(6);
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '50');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
}

export async function startDefaultRound(page: Page, input: Input = 'click'): Promise<void> {
  await expectReadyExample(page);
  await activate(page.getByRole('button', { name: 'Tap to start', exact: true }), input);
  await confirmDefaultRound(page, input);
}
