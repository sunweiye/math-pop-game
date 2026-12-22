import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { check, isFile, readObject, report, text } from './report.mjs';

const TYPESCRIPT_ALIAS = '@typescript/typescript6';
const COMPILER_MAJOR = TYPESCRIPT_ALIAS.match(/\d+$/)[0];
const CORE = /(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}/;
const IDENTIFIERS = /[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*/;
const VERSION = new RegExp(
  `^${CORE.source}(?:-(${IDENTIFIERS.source}))?(?:\\+${IDENTIFIERS.source})?$`,
);

function validVersion(value, stable = false) {
  const match = typeof value === 'string' && VERSION.exec(value);
  if (!match) {
    return false;
  }
  const prerelease = match[1];
  return !prerelease || (!stable && prerelease.split('.').every((part) => !/^0\d+$/.test(part)));
}

const pkg = readObject('package.json');
const lock = readObject('package-lock.json');
const packages = lock.packages ?? {};
const root = packages[''] ?? {};
const engines = pkg.engines ?? {};
const scripts = pkg.scripts ?? {};

function supports(name, version) {
  return (
    typeof version === 'string' &&
    version.match(CORE)?.[0] === version &&
    engines[name] === version.split('.')[0] + '.x'
  );
}

function checkToolchain() {
  check(
    'package.engines',
    'node and npm major ranges (N.x)',
    engines,
    Object.keys(engines).length === 2 &&
      ['node', 'npm'].every(
        (name) => typeof engines[name] === 'string' && /^(?:0|[1-9]\d*)\.x$/.test(engines[name]),
      ),
  );
  const node = text('.node-version').replace(/\r?\n$/, '');
  check('node-version', 'X.Y.Z matching engines.node', node, supports('node', node));
  const npm = pkg.packageManager;
  check(
    'package.packageManager',
    'npm@X.Y.Z matching engines.npm',
    npm,
    typeof npm === 'string' && npm.startsWith('npm@') && supports('npm', npm.slice(4)),
  );

  check(
    'environment.node',
    engines.node,
    process.versions.node,
    supports('node', process.versions.node),
  );
  const npmVersion = spawnSync('npm', ['--version'], { encoding: 'utf8', timeout: 15_000 });
  const version = npmVersion.stdout?.trim();
  check(
    'environment.npm',
    engines.npm,
    version || npmVersion.error?.message || npmVersion.stderr,
    npmVersion.status === 0 && supports('npm', version),
  );

  const settings = text('.npmrc');
  for (const key of ['engine-strict', 'save-exact']) {
    check(
      'npm.' + key,
      key + '=true',
      settings,
      new RegExp('^\\s*' + key + '\\s*=\\s*true\\s*$', 'm').test(settings),
    );
  }
}

function checkPackage() {
  check('package.name', 'math-pop-game', pkg.name);
  check('package.version', 'valid SemVer', pkg.version, validVersion(pkg.version));
  check(
    'package.description',
    'nonempty description',
    pkg.description,
    typeof pkg.description === 'string' && pkg.description.trim(),
  );
  const url = pkg.repository?.url;
  const valid =
    typeof url === 'string' &&
    /^git\+https:\/\/github\.com\/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*\/math-pop-game\.git$/.test(url);
  check(
    'package.repository',
    'GitHub HTTPS Git URL matching package name',
    pkg.repository,
    valid && pkg.repository.type === 'git' && Object.keys(pkg.repository).length === 2,
  );
  check(
    'package.bugs',
    { url: valid ? url.slice(4, -4) + '/issues' : 'matching GitHub issues URL' },
    pkg.bugs,
  );
  check('lock.engines', engines, root.engines);
  for (const field of ['name', 'version']) {
    check('lock.' + field, pkg[field], lock[field]);
    check('lock.root.' + field, pkg[field], root[field]);
  }
}

function checkDependencies(group) {
  const declared = pkg[group];
  const versions = { ...declared };
  if (group === 'devDependencies' && typeof versions.typescript === 'string') {
    const prefix = 'npm:' + TYPESCRIPT_ALIAS + '@';
    if (versions.typescript.startsWith(prefix)) {
      versions.typescript = versions.typescript.slice(prefix.length);
    }
  }
  const names = Object.keys(versions);
  check(
    'package.' + group + '.exact',
    'nonempty map of exact stable versions',
    declared,
    names.length &&
      !Array.isArray(declared) &&
      names.every((name) => validVersion(versions[name], true)),
  );
  check('lock.root.' + group, declared, root[group]);
  const resolved = Object.fromEntries(
    names.map((name) => [name, packages['node_modules/' + name]?.version]),
  );
  check('lock.resolved.' + group, versions, resolved);
}

function checkCompilerAlias() {
  const alias = packages['node_modules/typescript'] ?? {};
  check(
    'lock.typescript.alias',
    { name: TYPESCRIPT_ALIAS, declaration: 'npm:' + TYPESCRIPT_ALIAS + '@' + alias.version },
    { name: alias.name, declaration: pkg.devDependencies?.typescript },
  );
  // npm can install the compiler inside the wrapper or hoist it to the project root.
  const compiler =
    packages['node_modules/typescript/node_modules/@typescript/old'] ??
    packages['node_modules/@typescript/old'];
  const version = compiler?.version;
  const spec = alias.dependencies?.['@typescript/old'];
  check(
    'lock.typescript.compiler',
    'official wrapper resolving to stable TypeScript ' + COMPILER_MAJOR,
    { spec, name: compiler?.name, version },
    spec === 'npm:typescript@^' + COMPILER_MAJOR &&
      compiler?.name === 'typescript' &&
      validVersion(version, true) &&
      version.startsWith(COMPILER_MAJOR + '.'),
  );
}

function checkScripts() {
  const required = [
    'dev',
    'preview',
    'typecheck',
    'lint',
    'format:check',
    'check',
    'test',
    'test:coverage',
    'build',
    'test:e2e',
    'test:foundation',
    'test:build',
  ];
  const missing = required.filter(
    (name) => typeof scripts[name] !== 'string' || !scripts[name].trim(),
  );
  check('package.scripts', [], missing);
  check('scripts.foundation', 'node scripts/checks/foundation.mjs', scripts['test:foundation']);
  check('scripts.test-build', 'node scripts/checks/build.mjs', scripts['test:build']);
  check(
    'scripts.typecheck',
    'vue-tsc --noEmit',
    scripts.typecheck,
    /\bvue-tsc\b/.test(scripts.typecheck) && /--noEmit\b/.test(scripts.typecheck),
  );
  check(
    'scripts.worker',
    'check runs the dedicated worker project',
    { check: scripts.check, typecheck: scripts.typecheck },
    /\btsc\s+-p\s+tsconfig\.sw\.json\b/.test(scripts.typecheck) &&
      /npm run typecheck/.test(scripts.check) &&
      isFile('tsconfig.sw.json'),
  );
  check('scripts.unit', 'vitest run', scripts.test, /\bvitest\s+run\b/.test(scripts.test));
  check(
    'scripts.e2e',
    'playwright test',
    scripts['test:e2e'],
    /\bplaywright\s+test\b/.test(scripts['test:e2e']),
  );
  check(
    'scripts.build',
    'typecheck and vite build',
    scripts.build,
    /vite build/.test(scripts.build) && /typecheck|vue-tsc/.test(scripts.build),
  );
}

function checkConfiguration() {
  const files = ['package.json', 'package-lock.json'];
  for (const tool of ['vite', 'playwright']) {
    const configs = ['ts', 'mts', 'js', 'mjs'].map((ext) => tool + '.config.' + ext).filter(isFile);
    check(tool + '.config', 'configuration file', configs, configs.length);
    if (tool === 'vite') {
      files.push(...configs);
    }
  }
  for (const file of files) {
    check(
      'native-css.' + file,
      [],
      text(file).match(/@tailwindcss\/[\w.-]+|\btailwindcss\b/g) ?? [],
    );
  }
  const app = readObject('tsconfig.json');
  const worker = readObject('tsconfig.sw.json');
  check('typescript.worker-base', './tsconfig.json', worker.extends);
  const options = { ...app.compilerOptions, ...worker.compilerOptions };
  for (const key of [
    'noUnusedLocals',
    'noUnusedParameters',
    'noImplicitReturns',
    'noImplicitOverride',
    'noFallthroughCasesInSwitch',
    'noUncheckedIndexedAccess',
  ]) {
    check(
      'typescript.' + key,
      { app: true, worker: true },
      { app: app.compilerOptions?.[key], worker: options[key] },
    );
  }
}

function checkEntry() {
  for (const file of [
    'index.html',
    'src/main.ts',
    'src/app/App.vue',
    'src/games/number-queue/model/types.ts',
  ]) {
    const length = text(file).trim().length;
    check('entry.' + file, 'nonempty file', length + ' characters', length);
  }
  const { document } = new JSDOM(text('index.html')).window;
  const modules = Array.from(document.querySelectorAll('script[type="module"]'), (script) =>
    script.getAttribute('src'),
  );
  check(
    'entry.single-root-module',
    'one local src/main.ts module',
    modules,
    modules.length === 1 && /^(?:\.?\/)?src\/main\.ts$/.test(modules[0]),
  );
  const main = text('src/main.ts');
  check('entry.app-import', 'app/App.vue', main, /["'][^"']*app\/App\.vue["']/.test(main));
  check('entry.no-production-probe', false, isFile('src/Probe.vue') || main.includes('Probe.vue'));
}

checkToolchain();
checkPackage();
checkScripts();
checkDependencies('dependencies');
checkDependencies('devDependencies');
checkCompilerAlias();
checkConfiguration();
checkEntry();
report();
