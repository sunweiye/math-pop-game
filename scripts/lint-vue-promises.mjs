import { spawnSync } from 'node:child_process';
import {
  cpSync,
  globSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { createRequire } from 'node:module';

// Resolve the language plugin from vue-tsc itself so both checks use the same compiler.
const { createParsedCommandLine, createVueLanguagePlugin, SourceMap } = createRequire(
  import.meta.resolve('vue-tsc'),
)('@vue/language-core');

// Oxlint does not pass SFCs to its typed rules. Use the same virtual TypeScript
// as vue-tsc, including template expressions, without touching the source tree.
const { options, vueOptions } = createParsedCommandLine(ts, ts.sys, resolve('tsconfig.json'));
const plugin = createVueLanguagePlugin(ts, options, vueOptions, (file) => file);
const workspace = mkdtempSync(join(tmpdir(), 'math-pop-vue-lint-'));
try {
  for (const path of ['src', 'tests', 'tsconfig.json', '.oxlintrc.json', '.oxlint-promises.json']) {
    cpSync(path, join(workspace, path), { recursive: true });
  }
  symlinkSync(resolve('node_modules'), join(workspace, 'node_modules'), 'junction');
  const files = new Map();
  for (const file of globSync(['src/**/*.vue', 'tests/**/*.vue'])) {
    const text = readFileSync(file, 'utf8');
    const source = ts.ScriptSnapshot.fromString(text);
    const virtual = plugin.createVirtualCode(resolve(file), 'vue', source);
    const script = plugin.typescript.getServiceScript(virtual);
    const snapshot = script.code.snapshot;
    const target = file + script.extension;
    const generated = snapshot.getText(0, snapshot.getLength());
    writeFileSync(join(workspace, target), generated, { flag: 'wx' });
    files.set(target, { file, text, generated, map: new SourceMap(script.code.mappings) });
  }

  const result = spawnSync(
    'oxlint',
    [
      '--format=json',
      '--type-aware',
      '--deny-warnings',
      '-c',
      '.oxlint-promises.json',
      ...files.keys(),
    ],
    { cwd: workspace, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  );
  if (result.error) {
    throw result.error;
  }
  // Oxlint reports UTF-8 bytes, while the Vue source map uses UTF-16 offsets.
  for (const diagnostic of JSON.parse(result.stdout).diagnostics) {
    const { file, text, generated, map } = files.get(diagnostic.filename);
    const span = diagnostic.labels[0].span;
    const offset = Buffer.from(generated).subarray(0, span.offset).toString().length;
    const source = map.toSourceLocation(offset).next().value;
    // Keep diagnostics on generated event wrappers even if the offset has no source mapping.
    const location = source
      ? file + ':' + text.slice(0, source[0]).split('\n').length
      : file + ' (virtual line ' + span.line + ')';
    console.error(location + ' ' + diagnostic.code + ': ' + diagnostic.message);
  }
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
