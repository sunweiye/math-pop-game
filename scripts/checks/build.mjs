import { globSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { check, isFile, readObject, report, text } from './report.mjs';

const dist = resolve(process.argv[2] ?? 'dist');
const { document } = new JSDOM(text(join(dist, 'index.html'))).window;
const scripts = Array.from(document.querySelectorAll('script[src]'), (tag) =>
  tag.getAttribute('src'),
);
const worker = text(join(dist, 'sw.js'));
const recovery = text(join(dist, 'recovery/recovery.js'));

/** Resolve references inside the supplied output directory without fetching external content. */
function localFile(url) {
  if (typeof url !== 'string' || !url.trim()) {
    return;
  }
  try {
    const path = decodeURIComponent(url.trim().split(/[?#]/)[0]);
    if (
      /^(?:[a-z][\w+.-]*:|\/\/)/i.test(path) ||
      path.includes('\\') ||
      path.split('/').includes('..')
    ) {
      return;
    }
    const file = join(dist, path);
    if (isFile(file) && realpathSync(file).startsWith(realpathSync(dist) + sep)) {
      return file;
    }
  } catch {
    // Invalid escapes and unreadable targets cannot identify a local asset.
    return;
  }
}

function checkEntry() {
  const links = [...document.querySelectorAll('link[rel="manifest"]')];
  check('html.one-manifest', 1, links.length);
  check(
    'html.manifest-credentials',
    ['use-credentials'],
    links.map((tag) => tag.getAttribute('crossorigin')),
  );
  const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"]'), (tag) =>
    tag.getAttribute('href'),
  );
  const resources = [...scripts, ...styles];
  const missing = resources.filter((url) => !localFile(url));
  check(
    'html.local-required-resources',
    'local scripts and styles',
    { resources, missing },
    resources.length && !missing.length,
  );
  return readObject(localFile(links[0]?.getAttribute('href')), 'manifest.valid-local-json');
}

function dimensions(url) {
  const file = localFile(url);
  if (!file) {
    return 'missing or nonlocal file';
  }
  const bytes = readFileSync(file);
  if (
    bytes.length < 33 ||
    bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
    bytes.toString('latin1', 12, 16) !== 'IHDR' ||
    !bytes.includes('IDAT')
  ) {
    return 'invalid PNG';
  }
  return bytes.readUInt32BE(16) + 'x' + bytes.readUInt32BE(20);
}

function checkIcons(id, urls, size) {
  const expected = size + 'x' + size;
  const actual = urls.map((src) => ({ src, size: dimensions(src) }));
  check(
    id,
    expected,
    actual,
    actual.some((icon) => icon.size === expected),
  );
}

function checkManifest(manifest) {
  const { name, short_name, start_url, scope, display, background_color, theme_color } = manifest;
  check(
    'manifest.names',
    'MATH-POP and a nonempty short name',
    { name, short_name },
    name === 'MATH-POP' && typeof short_name === 'string' && short_name.trim(),
  );
  check(
    'manifest.root-standalone',
    { start_url: '/', scope: '/', display: 'standalone' },
    { start_url, scope, display },
  );
  const colors = [background_color, theme_color];
  check(
    'manifest.theme',
    '#e2f9cf background and theme',
    colors,
    colors.every((value) => String(value).toLowerCase() === '#e2f9cf'),
  );
  const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
  for (const size of [192, 512]) {
    for (const purpose of ['any', 'maskable']) {
      const candidates = icons.filter(
        (icon) =>
          icon?.sizes === size + 'x' + size &&
          String(icon.purpose ?? 'any')
            .split(/\s+/)
            .includes(purpose),
      );
      checkIcons(
        'icons.' + size + '.' + purpose,
        candidates.map((icon) => icon.src),
        size,
      );
    }
  }
  const apple = Array.from(document.querySelectorAll('link[rel="apple-touch-icon"]'), (tag) =>
    tag.getAttribute('href'),
  );
  checkIcons('icons.apple-touch', apple, 180);
}

/** Vite can emit quoted strings or no-substitution template literals. Reject partial matches. */
function hasBuildId(source, id) {
  return ['"', "'", '`'].some((quote) => source.includes(quote + id + quote));
}

function checkBuild() {
  const ids = Array.from(document.querySelectorAll('meta[name="math-pop-build"]'), (tag) =>
    tag.getAttribute('content'),
  );
  const id = ids[0];
  const valid = ids.length === 1 && typeof id === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(id);
  const expected = process.env.APP_BUILD_ID || id;
  const matches = scripts.filter((url) => valid && hasBuildId(text(localFile(url)), id));
  check(
    'html.current-build',
    process.env.APP_BUILD_ID || 'one valid build ID matching the application script',
    { ids, matches },
    valid && id === expected && matches.length,
  );
  const missing = ['CACHE_STATUS', 'PREPARE_OFFLINE', 'APPLY_UPDATE'].filter(
    (command) => !worker.includes(command),
  );
  const sameBuild = valid && hasBuildId(worker, id);
  check(
    'worker.production-protocol',
    { id, missing: [] },
    { id: sameBuild ? id : 'not found', missing },
    sameBuild && !missing.length,
  );
  check(
    'worker.no-unresolved-injection',
    'populated precache manifest',
    { bytes: worker.length, unresolved: worker.includes('self.__WB_MANIFEST') },
    worker && !worker.includes('self.__WB_MANIFEST'),
  );
}

/** Retain qualified keys so a shared leaf such as title can still identify a game group. */
function catalogKeys(files, shared = false) {
  const keys = new Set();
  for (const file of files) {
    const catalog = readObject(file);
    const groups = shared ? catalog.messages : catalog;
    for (const [group, entries] of Object.entries(groups ?? {})) {
      if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
        continue;
      }
      for (const [key, value] of Object.entries(entries)) {
        if (typeof value === 'string') {
          keys.add(group);
          keys.add(key);
          keys.add(`${group}.${key}`);
        }
      }
    }
  }
  return keys;
}

/** Match complete strings and text properties, not variable names or non-text runtime state. */
function catalogLeaks(source, keys) {
  const leaks = new Set();
  function visit(node) {
    if (ts.isStringLiteralLike(node) && keys.has(node.text)) {
      leaks.add(node.text);
    }
    if (ts.isPropertyAssignment(node)) {
      if (ts.isStringLiteralLike(node.initializer)) {
        const key = node.name.text;
        const group = node.parent.parent;
        if (keys.has(key)) {
          leaks.add(key);
        } else if (ts.isPropertyAssignment(group)) {
          const path = `${group.name.text}.${key}`;
          if (keys.has(path)) {
            leaks.add(path);
          }
        }
      }
      visit(node.initializer);
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...leaks];
}

/** Inspect the emitted dependency graph without executing the recovery script. */
function checkRuntime(source) {
  const imports = [];
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      imports.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      imports.push(node.arguments[0]?.text ?? '<nonliteral dependency>');
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  const errors = source.parseDiagnostics.map((error) => error.code);
  const usesProcess = /\bprocess\s*\.\s*env\b/.test(recovery);
  check(
    'recovery.self-contained-runtime',
    'valid standalone JS without imports or process.env',
    { imports, errors, usesProcess },
    recovery && !imports.length && !errors.length && !usesProcess,
  );
}

function checkRecovery() {
  check(
    'recovery.independent-entry',
    'nonempty recovery/recovery.js',
    recovery.length,
    recovery.trim(),
  );
  const catalogs = globSync('src/games/*/i18n/locales/*.json');
  const shared = catalogKeys(globSync('src/i18n/locales/*.json'), true);
  const keys = catalogKeys(catalogs).difference(shared);
  check(
    'game.catalogs',
    'game-specific translation keys',
    { files: catalogs, keys: keys.size },
    keys.size,
  );
  for (const [name, script] of Object.entries({ worker, recovery })) {
    const source = ts.createSourceFile(
      name + '.js',
      script,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    );
    const leaks = catalogLeaks(source, keys);
    check(
      name + '.no-game-catalog',
      'standalone script without game keys',
      { length: script.length, leaks },
      script && !leaks.length,
    );
    if (name === 'recovery') {
      checkRuntime(source);
    }
  }
  const entry = worker.match(
    /\{[^{}]*\b["']?url["']?\s*:\s*["']\/?recovery\/recovery\.js["'][^{}]*\}/,
  )?.[0];
  check(
    'recovery.precached-with-revision',
    'revisioned recovery script',
    entry,
    entry && /\b["']?revision["']?\s*:\s*["'][^"']+["']/.test(entry),
  );
  const referenced = scripts
    .map((url) => url.split(/[?#]/)[0])
    .filter((path) => /(?:^|\/)recovery\//.test(path) || recovery.includes(path));
  check('recovery.no-game-bundle-dependency', [], referenced, recovery && !referenced.length);
  const directory = join(dist, 'recovery');
  const files = statSync(directory, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(directory, { recursive: true }).filter((file) => isFile(join(directory, file)))
    : [];
  check('recovery.single-independent-asset', ['recovery.js'], files);
}

checkManifest(checkEntry());
checkBuild();
checkRecovery();
report();
