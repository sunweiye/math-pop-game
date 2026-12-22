import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, expect, test } from 'vitest';
import { h, type Component } from 'vue';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { parse } from 'vue/compiler-sfc';
import ts from 'typescript';

/** Exposed element of the actual UiModal explicitly mounted in these two cases. */
interface ModalExpose {
  /** Mounted dialog section, or null once the component has unmounted. */
  element: HTMLElement | null;
}

const modules = import.meta.glob<{ default: Component }>('@/components/ui/*.vue');
let wrapper: VueWrapper | undefined;

// Missing production components are explicit maintenance-contract assertions,
// rather than unresolved imports or a substituted implementation.
async function ui(name: string) {
  const loader = modules[`/src/components/ui/${name}.vue`];
  expect(loader, `missing component ${name} must exist`).toBeTypeOf('function');
  // The production component loader is explicitly checked to be a function before invocation.
  return (await loader!()).default;
}
function source(path: string) {
  expect(existsSync(path), `required module ${path}`).toBe(true);
  return readFileSync(path, 'utf8');
}
function script(path: string) {
  const text = source(path);
  if (!path.endsWith('.vue')) {
    return text;
  }
  const { descriptor } = parse(text);
  return descriptor.scriptSetup?.content ?? descriptor.script?.content ?? '';
}
function imports(path: string) {
  const ast = ts.createSourceFile(path + '.ts', script(path), ts.ScriptTarget.Latest, true);
  // These parsed production ImportDeclaration module specifiers are string-literal module paths; only .text is inspected, not an arbitrary AST expression shape.
  return ast.statements
    .filter(ts.isImportDeclaration)
    .map((node) => (node.moduleSpecifier as ts.StringLiteral).text);
}
function calls(path: string, name: string) {
  const ast = ts.createSourceFile(path + '.ts', script(path), ts.ScriptTarget.Latest, true);
  let count = 0;
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === name
    ) {
      count += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return count;
}
function files(directory: string): string[] {
  expect(existsSync(directory), `game component directory ${directory}`).toBe(true);
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      return files(path);
    }
    if (/\.(vue|ts)$/.test(path)) {
      return [path];
    }
    return [];
  });
}
function content() {
  return h('div', [
    h('h2', { id: 'neutral-title' }, 'Account overview'),
    h('button', { 'data-first': '' }, 'Earlier'),
    h('button', { disabled: true }, 'Unavailable'),
    h('button', { 'data-last': '' }, 'Later'),
  ]);
}
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = '';
});

test('App owns the PWA host and delegates the board and game clock', () => {
  const app = 'src/app/App.vue';
  expect(imports(app)).toEqual(
    expect.arrayContaining([
      '@/games/number-queue/NumberQueueGame.vue',
      '@/services/pwa',
      '@/components/pwa/AppStatusButton.vue',
      '@/components/pwa/PwaDialogs.vue',
    ]),
  );
  expect(
    imports(app)
      .filter((path) => path !== '@/assets/logo.svg?no-inline')
      .some((path) =>
        /games\/number-queue\/composables\/useGame|games\/number-queue\/model\/track|assets\//.test(
          path,
        ),
      ),
  ).toBe(false);
  // This source helper reads the real App.vue SFC, which declares its template block; this test inspects that committed block rather than arbitrary SFC input.
  const template = parse(source(app)).descriptor.template!.content;
  expect(template).not.toMatch(/<svg\b|data-ball-id|role="dialog"/);
});

test('games neither supply a shell slot nor own the application wordmark', () => {
  for (const file of files('src/games')) {
    expect(source(file), file).not.toMatch(/shell-actions|wordmark|logo\.svg/);
  }
  expect(source('src/app/App.vue')).not.toContain('shell-actions');
});

test('the shell supplies a single PWA controller without forwarding dialog commands', () => {
  const template = parse(source('src/app/App.vue')).descriptor.template?.content;
  const dialog = template?.match(/<PwaDialogs\b([^>]*)>/)?.[1];
  expect(dialog).toBeDefined();
  expect(dialog).toContain(':pwa="pwa"');
  expect(dialog).not.toMatch(/@|v-on|:state=/);
  expect(calls('src/components/pwa/PwaDialogs.vue', 'defineEmits')).toBe(0);
});

test('the game and host each own one hook invocation', () => {
  const entry = 'src/games/number-queue/NumberQueueGame.vue';
  const production = files('src');
  for (const [hook, owner] of [
    ['useGame', entry],
    ['usePwa', 'src/app/App.vue'],
  ] as const) {
    expect(production.filter((path) => calls(path, hook) > 0)).toEqual([owner]);
    expect(calls(owner, hook)).toBe(1);
  }
  expect(existsSync('src/games/number-queue/ScoreFeedback.vue')).toBe(false);
  for (const name of ['GameBoard', 'NumberBall', 'GameHud', 'GameDialogs']) {
    expect(existsSync(`src/games/number-queue/${name}.vue`), `required ${name} component`).toBe(
      true,
    );
  }
});

// Score animation code must not be part of the game module.
test('common UI has no game/service imports and both dialog domains reuse it', () => {
  expect(existsSync('src/components/ui/UiPanel.vue')).toBe(false);
  expect(
    imports('src/components/ui/UiModal.vue').some((path) => /(?:game|games|services)\//.test(path)),
  ).toBe(false);
  for (const path of [
    'src/games/number-queue/GameDialogs.vue',
    'src/components/pwa/PwaDialogs.vue',
  ]) {
    expect(imports(path).some((entry) => entry.endsWith('/UiModal.vue'))).toBe(true);
  }
});

test('Modal hosts unrelated content, forwards attrs only to section and exposes its real node', async () => {
  const outside = document.createElement('button');
  document.body.append(outside);
  outside.focus();
  wrapper = mount(await ui('UiModal'), {
    attachTo: document.body,
    props: { labelledBy: 'neutral-title' },
    attrs: { id: 'neutral-modal', class: 'consumer-style', 'data-purpose': 'account' },
    slots: { default: content },
  });
  const dialog = wrapper.get('section.dialog');
  expect(dialog.attributes()).toMatchObject({
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'neutral-title',
    tabindex: '-1',
    id: 'neutral-modal',
    'data-purpose': 'account',
  });
  expect(dialog.classes()).toContain('consumer-style');
  expect(wrapper.element.matches('.modal-scrim')).toBe(true);
  expect(wrapper.element.classList.contains('consumer-style')).toBe(false);
  expect(wrapper.element.hasAttribute('data-purpose')).toBe(false);
  expect(dialog.text()).toContain('Account overview');
  expect(
    // This case mounts UiModal; its defineExpose element is checked against the actual dialog section.
    (wrapper.vm as typeof wrapper.vm & ModalExpose).element,
  ).toBe(dialog.element);
  expect(document.activeElement).toBe(outside);
});

test('Modal traps both Tab directions around enabled buttons', async () => {
  wrapper = mount(await ui('UiModal'), {
    attachTo: document.body,
    props: { labelledBy: 'neutral-title' },
    slots: { default: content },
  });
  const first = wrapper.get<HTMLButtonElement>('[data-first]').element;
  const last = wrapper.get<HTMLButtonElement>('[data-last]').element;
  first.focus();
  const reverse = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  first.dispatchEvent(reverse);
  expect(reverse.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(last);
  const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  last.dispatchEvent(forward);
  expect(forward.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(first);
});

test('Modal emits the same prevented Escape without closing or bubbling', async () => {
  wrapper = mount(await ui('UiModal'), {
    attachTo: document.body,
    props: { labelledBy: 'neutral-title' },
    slots: { default: content },
  });
  let bubbled = 0;
  const listener = () => {
    bubbled += 1;
  };
  document.addEventListener('keydown', listener);
  try {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    wrapper.get('section.dialog').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(bubbled).toBe(0);
    expect(wrapper.emitted('escape')).toEqual([[event]]);
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
  } finally {
    document.removeEventListener('keydown', listener);
  }
});

test('Modal empty-controls fallback focuses section and clears exposed DOM on unmount', async () => {
  wrapper = mount(await ui('UiModal'), {
    attachTo: document.body,
    props: { labelledBy: 'neutral-title' },
    slots: { default: () => h('button', { disabled: true }, 'Waiting') },
  });
  // This case mounts UiModal; its defineExpose element is checked against the actual dialog section.
  const exposed = wrapper.vm as typeof wrapper.vm & ModalExpose;
  const dialog = wrapper.get<HTMLElement>('section.dialog').element;
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  dialog.dispatchEvent(tab);
  expect(tab.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(dialog);
  wrapper.unmount();
  wrapper = undefined;
  expect(exposed.element).toBeNull();
});
