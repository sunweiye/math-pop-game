import type { VueWrapper } from '@vue/test-utils';
import { expect } from 'vitest';

/** Read the level-two heading that actually names the requested dialog. */
export function dialogTitle(root: VueWrapper | undefined, scope = '[role="dialog"]'): string {
  if (!root) {
    throw new Error('Expected the dialog host to be mounted');
  }
  const dialog = root.get(scope);
  expect(dialog.attributes('role')).toBe('dialog');
  const id = dialog.attributes('aria-labelledby');
  expect(id).toBeTruthy();
  expect(dialog.findAll('h1')).toHaveLength(0);
  expect(dialog.findAll('h2.dialog-title')).toHaveLength(1);
  const title = dialog.get(`[id="${id}"]`);
  expect(title.element.tagName).toBe('H2');
  expect(title.classes()).toContain('dialog-title');
  expect(title.attributes('role')).toBeUndefined();
  return title.text();
}
