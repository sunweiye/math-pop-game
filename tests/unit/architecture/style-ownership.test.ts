// @vitest-environment node
import { gameStyles, themeStyles } from '../../fixtures/games/number-queue/game-styles';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import postcss from 'postcss';
import vue from '@vitejs/plugin-vue';
import { build, resolveConfig } from 'vite';
import { parse } from 'vue/compiler-sfc';
import ts from 'typescript';
import { assert, expect, test } from 'vitest';
import viteConfig from '../../../vite.config';
/** One normalized CSS declaration in the ownership comparison. */
interface Declaration {
  /** CSS property name, including a custom-property name when applicable. */
  property: string;
  /** Serialized CSS declaration value before browser interpretation. */
  value: string;
  /** Whether this declaration carries the CSS important flag. */
  important: boolean;
}
/** One CSS rule with its enclosing at-rule context and declarations. */
interface Atom {
  /** Ordered enclosing CSS at-rule conditions for this rule. */
  context: string[];
  /** Selector associated with this recorded CSS rule. */
  selector: string;
  /** Declarations retained in their original cascade order. */
  declarations: Declaration[];
}
const PUBLIC_ENTRY = 'src/styles/app.css';
const GAME_ENTRY = 'src/games/number-queue/styles/number-queue.css';
const src = resolve('src');
const GAME_CLASS =
  /\.(?:nq-|theme-|game-frame|game-world|logical-stage|ball\b|track\b|hud\b|progress-|target-|pause-|start-button|round-setup-|setup-|dialog-content|dialog-note)/;
const GAME_MODULES = [
  'tokens.css',
  'board.css',
  'hud.css',
  'balls.css',
  'round-setup.css',
  'dialogs.css',
  'feedback.css',
];
const THEME_MODULES = [
  'theme-base.css',
  'theme-picker.css',
  'theme-board.css',
  'theme-balls.css',
  'theme-feedback.css',
];
const PUBLIC_MODULES = [
  'base.css',
  'shell.css',
  'controls.css',
  'dialog.css',
  'pwa.css',
  'landscape.css',
];

// Collapse formatting whitespace outside strings; retain CSS token order and quoted content.
function normalized(value: string) {
  let result = '',
    quote = '',
    isEscaped = false,
    isWhitespacePending = false;
  for (const char of value.trim()) {
    if (quote) {
      result += char;
      if (isEscaped) {
        isEscaped = false;
      } else if (char === '\\') {
        isEscaped = true;
      } else if (char === quote) {
        quote = '';
      }
      continue;
    }
    if (/\s/.test(char)) {
      isWhitespacePending = true;
      continue;
    }
    if (isWhitespacePending && result && !/[,(]$/.test(result) && !/[),]/.test(char)) {
      result += ' ';
    }
    isWhitespacePending = false;
    result += char;
    if (char === '"' || char === "'") {
      quote = char;
    }
  }
  return result;
}
function parseStyles(css: string) {
  const root = postcss.parse(css),
    atoms: Atom[] = [],
    frames: string[] = [];
  function declarations(nodes: typeof root.nodes) {
    return nodes.flatMap((node) =>
      node.type === 'decl'
        ? [{ property: node.prop, value: normalized(node.value), important: !!node.important }]
        : [],
    );
  }
  root.walkRules((rule) => {
    const context: string[] = [];
    for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
      if (parent.type === 'atrule') {
        if (parent.name === 'keyframes') {
          return;
        }
        context.unshift(normalized(`@${parent.name} ${parent.params}`));
      }
    }
    for (const selector of rule.selectors) {
      atoms.push({
        context,
        selector: normalized(selector),
        declarations: declarations(rule.nodes),
      });
    }
  });
  root.walkAtRules('keyframes', (rule) => {
    frames.push(rule.params);
  });
  return { atoms, frames };
}

function values(atoms: readonly Atom[], selector: string, property: string): string[] {
  return atoms
    .filter((atom) => atom.selector === selector)
    .flatMap((atom) =>
      atom.declarations.filter((entry) => entry.property === property).map((entry) => entry.value),
    );
}

function readCSS(file: string) {
  expect(existsSync(file), `required real CSS entry: ${file}`).toBe(true);
  return readFileSync(file, 'utf8');
}
function target(file: string, specifier: string) {
  const path = specifier.replace(/\?.*$/s, '');
  return path.startsWith('@/') ? resolve(src, path.slice(2)) : resolve(dirname(file), path);
}
function cssGraph(file: string, ancestors: readonly string[] = []): string[] {
  const absolute = resolve(file);
  expect(ancestors, 'no cyclic style imports').not.toContain(absolute);
  const files = [absolute];
  postcss.parse(readCSS(absolute)).walkAtRules('import', (rule) => {
    const match = rule.params.match(/^(['"])(.+)\1$/);
    expect(match, 'confirmed literal CSS import').not.toBeNull();
    const specifier = match?.[2];
    assert.isDefined(specifier);
    files.push(...cssGraph(target(absolute, specifier), [...ancestors, absolute]));
  });
  return files;
}
function imports(file: string) {
  let script = readFileSync(file, 'utf8');
  if (file.endsWith('.vue')) {
    const { descriptor } = parse(script);
    script = [descriptor.script?.content, descriptor.scriptSetup?.content]
      .filter(Boolean)
      .join('\n');
  }
  const ast = ts.createSourceFile(file + '.ts', script, ts.ScriptTarget.Latest, true);
  return ast.statements.flatMap((node) =>
    ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)
      ? [node.moduleSpecifier.text]
      : [],
  );
}

test('shared styles load before the game and ownership import graphs remain independent', () => {
  const main = imports('src/main.ts');
  expect(main.filter((value) => value.endsWith('.css'))[0]).toBe('@/styles/app.css');
  expect(main.indexOf('@/styles/app.css')).toBeLessThan(main.indexOf('@/app/App.vue'));
  expect(
    imports('src/games/number-queue/NumberQueueGame.vue').filter((value) => value.endsWith('.css')),
  ).toEqual(['./styles/number-queue.css', './styles/themes.css']);
  const publicStyles = readdirSync('src/styles', { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.css'))
    .sort((a, b) => a.localeCompare(b));
  const shared = ['tokens.css', ...PUBLIC_MODULES];
  expect(publicStyles).toEqual(['app.css', ...shared].sort());
  expect(
    postcss
      .parse(readCSS(PUBLIC_ENTRY))
      .nodes.map((node) => (node.type === 'atrule' && node.name === 'import' ? node.params : null)),
  ).toEqual(shared.map((name) => `'@/styles/${name}'`));
  expect(cssGraph(PUBLIC_ENTRY)).toEqual([
    resolve(PUBLIC_ENTRY),
    resolve('src/styles/tokens.css'),
    ...PUBLIC_MODULES.map((file) => resolve('src/styles', file)),
  ]);
  expect(cssGraph(PUBLIC_ENTRY).some((file) => file.startsWith(resolve('src/games') + sep))).toBe(
    false,
  );
  const directory = dirname(GAME_ENTRY);
  const files = readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.css'))
    .sort();
  expect(files).toEqual(
    ['number-queue.css', 'themes.css', ...GAME_MODULES, ...THEME_MODULES].sort(),
  );
  for (const [file, modules] of [
    [GAME_ENTRY, GAME_MODULES],
    [resolve(directory, 'themes.css'), THEME_MODULES],
  ] as const) {
    expect(
      postcss
        .parse(readCSS(file))
        .nodes.map((node) =>
          node.type === 'atrule' && node.name === 'import' ? node.params : null,
        ),
    ).toEqual(modules.map((name) => `'./${name}'`));
    expect(cssGraph(file)).toEqual([
      resolve(file),
      ...modules.map((name) => resolve(directory, name)),
    ]);
  }
  const css = themeStyles;
  // Count shared declarations once even when their selectors are expanded below.
  const themeTokens: string[][] = [];
  postcss.parse(css).walkDecls(/^--/, (decl) => {
    themeTokens.push([decl.prop, decl.value]);
  });
  expect(themeTokens).toEqual([
    ['--nq-theme-ink', '#253e4a'],
    ['--nq-theme-selected', '#5026a5'],
    ['--nq-theme-error', '#a63c45'],
    ['--nq-theme-pending', '#855412'],
    ['--nq-theme-ready', '#246746'],
    ['--nq-icon-contrast', 'white'],
    ['--nq-speed-outline', '#653809'],
    ['--nq-icon-contrast', 'Canvas'],
    ['--nq-speed-outline', 'CanvasText'],
  ]);
  for (const atom of parseStyles(css).atoms) {
    expect(
      /^\.(?:nq-|theme-|round-setup-dialog|ball-inner\.(?:is-unavailable|is-frozen))/.test(
        atom.selector,
      ),
      `theme selector is scoped to the game: ${atom.selector}`,
    ).toBe(true);
  }
});

test('game feedback and setup use game tokens while shared settings own their scoped colors', () => {
  expect(existsSync('src/app/SettingsDialog.vue')).toBe(true);
  expect(existsSync('src/games/number-queue/SettingsDialog.vue')).toBe(false);
  const settings = parse(readCSS('src/app/SettingsDialog.vue')).descriptor.styles;
  expect(settings).toHaveLength(1);
  assert.isDefined(settings[0]);
  expect(settings[0].scoped).toBe(true);
  expect(settings[0].content).not.toContain('--nq-');
  expect(settings[0].content).toContain('--settings-surface: white');
  expect(settings[0].content).toContain('--settings-accent: #268363');
  const { atoms } = parseStyles([gameStyles, themeStyles, settings[0].content].join('\n'));
  for (const [selector, property, value] of [
    ['.progress-card', 'background', 'var(--nq-control-surface)'],
    ['.progress-fill', 'background', 'var(--nq-accent)'],
    ['.progress-card.progress-static', 'box-shadow', 'inset 0 0 0 2px var(--nq-accent)'],
    ['.progress-card.progress-pulse', 'box-shadow', 'inset 0 0 0 2px var(--nq-accent)'],
    ['.theme-choice-content', 'border', '2px solid var(--nq-choice-border)'],
    ['.theme-choice-content', 'background', 'var(--nq-choice-surface)'],
    ['.theme-choice-content', 'border-radius', 'var(--nq-choice-radius)'],
    [
      '.theme-choice input:checked + .theme-choice-content',
      'border-color',
      'var(--nq-theme-ready)',
    ],
    ['.theme-entrance.is-correct', 'filter', 'drop-shadow(0 0 3px var(--nq-theme-ready))'],
    ['.theme-state.has-penalty', 'border', '2px solid var(--nq-penalty-border)'],
    ['.nq-theme .penalty-countdown', 'border', '2px solid var(--nq-penalty-border)'],
    [
      '.nq-theme.is-static-fall .theme-endpoint',
      'filter',
      'drop-shadow(0 0 3px var(--nq-fall-danger))',
    ],
    ['.nq-theme.is-static-fall .ball-inner', 'box-shadow', '0 0 0 3px var(--nq-fall-danger)'],
    ['label span', 'background', 'var(--settings-surface)'],
    ['select', 'background-color', 'var(--settings-surface)'],
    ['.switch::after', 'background', 'var(--settings-surface)'],
    ['input:checked + span', 'border-color', 'var(--settings-accent)'],
    ['input:checked + span', 'box-shadow', '0 2px 0 var(--settings-accent)'],
    ["[aria-checked='true'] .switch", 'background', 'var(--settings-accent)'],
  ] as const) {
    expect
      .soft(
        values(
          atoms.filter((atom) => !atom.context.length),
          selector,
          property,
        ),
        `${selector} ${property}`,
      )
      .toEqual([value]);
  }
});

test('touch feedback stays inside the number face and preserves keyboard focus', () => {
  const themes = parseStyles(themeStyles);
  function value(selector: string, property: string) {
    return themes.atoms
      .find((atom) => atom.selector === selector)
      ?.declarations.find((d) => d.property === property)?.value;
  }
  expect(value('.nq-theme .ball', '-webkit-tap-highlight-color')).toBe('transparent');
  expect(value('.nq-theme .ball:active', 'background')).toBe('transparent');
  const face = ".nq-theme .ball[aria-pressed='true'] .ball-number";
  expect(value(face, 'background')).toBe('var(--nq-theme-selected)');
  expect(value('.nq-theme', '--nq-theme-selected')).toBe('#5026a5');
  expect(value(face, 'color')).toBe('#fff');
  expect(value(face, 'width')).toBe('42px');
  expect(value(face, 'height')).toBe('42px');
  expect(value(face, 'left')).toBe('5px');
  expect(value(face + '::after', 'background')).toBe('#ffdf60');
  expect(gameStyles).toContain('.ball:focus-visible');
});

test('penalty art distinguishes global grayscale, individual ice, and the static loss cue', () => {
  const { atoms } = parseStyles(themeStyles);
  for (const [property, value] of [
    ['margin-left', '-56px'],
    ['margin-top', '-16px'],
    ['width', '128px'],
    ['height', '26px'],
    ['padding', '0 7px 0 0'],
  ] as const) {
    expect(values(atoms, '.theme-state.has-penalty', property)).toEqual([value]);
  }
  for (const property of ['width', 'height']) {
    expect(values(atoms, '.theme-state.has-penalty > img', property)).toEqual(['22px']);
  }
  expect
    .soft(values(atoms, ".nq-theme[data-penalty='input-delay'] .ball-art", 'filter'))
    .toContain('grayscale(1)');
  expect
    .soft(values(atoms, '.ball-inner.is-frozen::before', 'background').join(' '))
    .toContain('linear-gradient(');
  expect
    .soft(values(atoms, '.nq-theme.is-static-fall .ball-inner', 'box-shadow'))
    .not.toHaveLength(0);
});

test('the falling queue uses each pull duration as its drop delay and inherits the drop duration', () => {
  const { atoms } = parseStyles(themeStyles);
  const animations = atoms
    .filter((atom) => atom.selector === '.nq-theme .ball-position.is-falling')
    .flatMap((atom) => atom.declarations.filter((entry) => entry.property === 'animation'));
  expect(animations.map((entry) => entry.value)).toEqual([
    'nq-pull var(--fall-delay) linear forwards,nq-drop var(--nq-fall-drop-duration) ease-in var(--fall-delay) forwards',
  ]);
});

test.each([
  ['.progress-pulse', 'progress-pulse', '--nq-progress-pulse-duration'],
  ['.target-equation[data-error-active]', 'equation-error', '--nq-error-shake-duration'],
  ['.ball-inner[data-error-active]', 'ball-error', '--nq-error-shake-duration'],
])(
  '%s uses the game timer and disables animation for reduced motion',
  (selector, name, variable) => {
    const { atoms } = parseStyles(gameStyles);
    const animations = atoms
      .filter((atom) => atom.selector === selector)
      .flatMap((atom) =>
        atom.declarations
          .filter((entry) => entry.property === 'animation')
          .map((entry) => [atom.context, entry.value, entry.important]),
      );
    expect(animations).toEqual([
      [[], `${name} var(${variable}) ease-out`, false],
      [['@media (prefers-reduced-motion: reduce)'], 'none', false],
    ]);
  },
);

test('public CSS has no game selectors and resolves its own custom properties', () => {
  const { atoms, frames } = parseStyles(cssGraph(PUBLIC_ENTRY).map(readCSS).join('\n'));
  const sharedTokens = parseStyles(readCSS('src/styles/tokens.css')).atoms;
  expect(sharedTokens.map((atom) => atom.selector)).toEqual([':root']);
  const properties = new Set(
    atoms.flatMap((atom) => atom.declarations.map((entry) => entry.property)),
  );
  for (const { selector, declarations } of atoms) {
    expect(selector, 'shared selector').not.toMatch(GAME_CLASS);
    for (const { property, value } of declarations) {
      expect(property, selector).not.toMatch(/^--(?:nq-|mp-shadow-stage$)/);
      if (property.startsWith('--mp-')) {
        expect(selector, property).toBe(':root');
      }
      for (const [, name] of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
        expect(properties, selector + ' ' + property).toContain(name);
      }
    }
  }
  expect(frames).toEqual([]);
});

test('the game keeps its selectors, tokens and animations separate from the shell', () => {
  const { atoms, frames } = parseStyles(gameStyles);
  for (const { selector, declarations } of atoms) {
    if (selector !== ':root') {
      expect(selector.search(GAME_CLASS), `game selector: ${selector}`).toBe(0);
    }
    for (const { property } of declarations) {
      if (property.startsWith('--')) {
        expect(property, selector).toMatch(/^--(?:nq-|mp-shadow-stage$)/);
      }
    }
  }
  const tokens = parseStyles(readCSS('src/games/number-queue/styles/tokens.css'));
  expect(tokens.frames).toEqual([]);
  expect(
    tokens.atoms.map(({ selector, declarations }) => [
      selector,
      declarations.map((entry) => entry.property),
    ]),
  ).toEqual([
    [':root', ['--mp-shadow-stage']],
    ['.game-frame', ['--nq-accent', '--nq-control-surface']],
    ['.nq-theme', ['--nq-answer-error', '--nq-penalty-border', '--nq-fall-danger']],
    ['.round-setup-dialog', ['--nq-choice-border', '--nq-choice-surface', '--nq-choice-radius']],
  ]);
  expect(frames).toEqual(
    expect.arrayContaining(['progress-pulse', 'equation-error', 'ball-error']),
  );
  expect(parseStyles(themeStyles).frames).toEqual(expect.arrayContaining(['nq-pull', 'nq-drop']));
});

test('public tokens and controls provide status, focus and disabled feedback', () => {
  const { atoms } = parseStyles(cssGraph(PUBLIC_ENTRY).map(readCSS).join('\n'));
  for (const [selector, property, token] of [
    ['.action:disabled', 'color', '--mp-disabled-ink'],
    ['.app-shell :focus-visible', 'outline', '--mp-focus'],
    ['.app-status-button', 'background', '--mp-info'],
    [".app-status-button[data-status='error']", 'background', '--mp-warning'],
    [".app-status-button[data-status='installed']", 'background', '--mp-success'],
  ] as const) {
    expect(values(atoms, ':root', token), token).toHaveLength(1);
    expect(values(atoms, selector, property), selector).toEqual([
      expect.stringContaining(`var(${token})`),
    ]);
  }
});

test('the error ring and keyboard outlines stay inside the controls', () => {
  const { atoms } = parseStyles(gameStyles);
  expect(values(atoms, '.ball-inner.is-error::after', 'box-shadow')).toEqual([
    expect.stringMatching(/^inset .*var\(--nq-answer-error\)/),
  ]);
  for (const selector of ['.ball:focus-visible', '.pause-options > .action:focus-visible']) {
    const offsets = values(atoms, selector, 'outline-offset');
    expect(offsets, selector).toHaveLength(1);
    assert.isDefined(offsets[0]);
    expect(Number.parseFloat(offsets[0]), selector).toBeLessThan(0);
  }
});

test('real public Vue components and CSS build without importing the number-queue module', async () => {
  const graph = cssGraph(PUBLIC_ENTRY);
  expect(graph.some((file) => file.startsWith(resolve('src/games') + sep))).toBe(false);
  const config = await resolveConfig({ ...viteConfig, configFile: false }, 'build');
  expect(config.resolve.alias.find((alias) => alias.find === '@')?.replacement).toBe(src);
  const directory = mkdtempSync(join(tmpdir(), 'math-pop-shared-style-'));
  try {
    const entry = join(directory, 'entry.ts');
    writeFileSync(
      entry,
      `
      import { createApp, h, shallowRef } from 'vue';
      import { createAppI18n } from '@/i18n';
      import PwaDialogs from '@/components/pwa/PwaDialogs.vue';
      import AppStatusButton from '@/components/pwa/AppStatusButton.vue';
      import '@/styles/app.css';
      const state = { cache:'ready', offline:false, standalone:false, installAvailable:false,
        updateAvailable:false, updating:false, panel:'unavailable' };
      const pwa = { state: shallowRef(state), canUpdate: () => false };
      createApp({ render: () => h('main', { class:'app-shell' }, [
        h(AppStatusButton, { state }),
        h(PwaDialogs, { pwa }), h(PwaDialogs, { pwa:{ ...pwa, state:shallowRef({ ...state, panel:'none' }) } })
      ]) }).use(createAppI18n()).mount('#app');
    `,
    );
    const result = await build({
      configFile: false,
      root: resolve('.'),
      publicDir: false,
      logLevel: 'silent',
      plugins: [vue()],
      resolve: { alias: config.resolve.alias },
      build: {
        write: false,
        minify: false,
        cssMinify: false,
        cssCodeSplit: false,
        lib: { entry, formats: ['iife'], name: 'SharedStyleProbe', fileName: 'shared' },
      },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((result) =>
      'output' in result ? result.output : [],
    );
    const chunks = outputs.filter((output) => output.type === 'chunk');
    expect(chunks).toHaveLength(1);
    assert.isDefined(chunks[0]);
    expect(chunks[0].imports).toEqual([]);
    expect(chunks[0].moduleIds.some((id) => id.includes('/games/number-queue/'))).toBe(false);
    for (const component of ['PwaDialogs.vue', 'AppStatusButton.vue', 'UiModal.vue']) {
      expect(
        chunks[0].moduleIds.some((id) => id.includes('/components/') && id.endsWith(component)),
      ).toBe(true);
    }
    const styles = outputs.filter(
      (output) => output.type === 'asset' && output.fileName.endsWith('.css'),
    );
    expect(styles).toHaveLength(1);
    const css = styles[0];
    if (!css || css.type !== 'asset') {
      throw new Error('Expected actual shared CSS asset');
    }
    const actual = parseStyles(
      typeof css.source === 'string' ? css.source : Buffer.from(css.source).toString(),
    );
    const source = parseStyles(graph.map(readCSS).join('\n'));
    expect(actual.atoms).toEqual(source.atoms);
    expect(actual.frames).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
