// @vitest-environment node
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import type { SpawnSyncReturns } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

/** Observations emitted by the static preload, never by the production CLI. */
interface RegistryFetchEvent {
  /** Operation observed inside the isolated child process. */
  readonly event: string;
  /** Actual fetch destination, or null for a non-request observation. */
  readonly url: string | null;
  /** Requested native timeout in milliseconds, or null for other events. */
  readonly timeoutMs: number | null;
  /** Whether fetch received a native AbortSignal. */
  readonly hasSignal: boolean;
  /** Native signal state at the observed operation. */
  readonly aborted: boolean;
  /** Fetch redirect policy, or null when none was supplied. */
  readonly redirect: string | null;
}

/** Actual child result and its independently parsed transport observations. */
interface RegistryCliOutcome {
  /** Native process exit, stdout and stderr, without stubbing the CLI implementation. */
  readonly process: SpawnSyncReturns<string>;
  /** Ordered observations from the static fetch preload. */
  readonly events: readonly RegistryFetchEvent[];
}

/** Files and invocation capability confined to one disposable CLI working directory. */
interface OwnedRegistryCli {
  /** Local raw input path consumed by the copied standalone CLI. */
  readonly source: string;
  /** Cwd-relative output location initially containing a byte sentinel. */
  readonly output: string;
  /**
   * Executes the real copied CLI with an isolated fetch scenario.
   * @param args - CLI arguments, passed without shell expansion.
   * @param scenario - Static transport scenario; defaults to rejecting every network request.
   * @param body - Raw response bytes for a successful mocked fetch.
   * @returns Native process result and transport observations.
   */
  invoke(args: readonly string[], scenario?: string, body?: Buffer): RegistryCliOutcome;
}

type InvalidArguments = readonly [name: string, args: readonly string[]];
type InvalidRegistry = readonly [name: string, contents: string];
type RegistryBytesCase = readonly [name: string, bytes: Buffer];

const OFFICIAL_URL =
  'https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry';
const CLI_PATH = resolve('scripts/update-language-registry.mjs');
const PRELOAD_PATH = resolve('tests/fixtures/shared/registry-fetch-preload.mjs');
const REGISTRY_PATH = resolve('src/i18n/registry.json');
const ACCEPTED_REGISTRY_SHA = 'd7e050ca8642dbe45788b4b780802de0fb4c7adeb33fcaba712ce084684fcf26';
const SENTINEL = Buffer.from('{"accepted":"keep these original bytes"}\n');
const VALID_LF = Buffer.from(`File-Date: 2026-11-18
%%
Type: language
Subtag: EN
Description: English
%%
Type: language
Subtag: qaa..qtz
Description: Private use
%%
Type: extlang
Subtag: CMN
Prefix: en
Prefix: ZH
Description: Mandarin
  continued descriptive text
%%
Type: script
Subtag: Hans
Description: Han
%%
Type: region
Subtag: DE
Description: Deutsch – Deutschland
%%
Type: region
Subtag: 419
Description: Latin America
%%
Type: variant
Subtag: 1901
Description: Traditional orthography
%%
Type: grandfathered
Tag: i-KLINGON
Preferred-Value: tlh
%%
Type: grandfathered
Tag: i-DEFAULT
%%
Type: grandfathered
Tag: en-GB-oed
Preferred-Value: en-GB-oxendict
%%
Type: redundant
Tag: zh-cmn
Preferred-Value: cmn
`);
const VALID_CRLF = Buffer.from(VALID_LF.toString('utf8').replace(/\n/g, '\r\n'));
const HELP_ARGUMENTS = [
  ['no arguments', []],
  ['short help', ['-h']],
  ['long help', ['--help']],
] as const satisfies readonly InvalidArguments[];
const REGISTRY_BYTES_CASES = [
  ['LF', VALID_LF],
  ['CRLF', VALID_CRLF],
] as const satisfies readonly RegistryBytesCase[];
const INVALID_ARGUMENTS = [
  ['unknown option', ['--unknown']],
  ['remote and local mixed', ['--remote', 'input.txt']],
  ['two local paths', ['input.txt', 'second.txt']],
  ['local and help mixed', ['input.txt', '--help']],
  ['additional remote argument', ['--remote', '--remote']],
] as const satisfies readonly InvalidArguments[];
const INVALID_REGISTRIES = [
  ['empty bytes', ''],
  ['date without records', 'File-Date: 2026-11-18\n'],
  ['HTML', '<html>Not a registry</html>\n'],
  ['JSON', '{"fileDate":"2026-11-18"}\n'],
  ['missing subtag', 'File-Date: 2026-11-18\n%%\nType: language\nDescription: Missing\n'],
  ['empty subtag', 'File-Date: 2026-11-18\n%%\nType: script\nSubtag: \n'],
  ['missing extlang prefix', 'File-Date: 2026-11-18\n%%\nType: extlang\nSubtag: cmn\n'],
  ['missing tag', 'File-Date: 2026-11-18\n%%\nType: grandfathered\nPreferred-Value: tlh\n'],
  ['unknown type', 'File-Date: 2026-11-18\n%%\nType: unknown\nSubtag: en\n'],
  ['redundant only', 'File-Date: 2026-11-18\n%%\nType: redundant\nTag: zh-cmn\n'],
  ['date not first', 'Description: Wrong first header\n' + VALID_LF.toString('utf8')],
] as const satisfies readonly InvalidRegistry[];

function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function expectedOutput(bytes: Buffer): string {
  return (
    JSON.stringify(
      {
        fileDate: '2026-11-18',
        source: OFFICIAL_URL,
        sha256: digest(bytes),
        subtags: {
          language: ['en', 'qaa..qtz'],
          script: ['hans'],
          region: ['de', '419'],
          variant: ['1901'],
        },
        extlangs: { cmn: 'zh' },
        grandfathered: {
          'i-klingon': 'tlh',
          'i-default': 'i-DEFAULT',
          'en-gb-oed': 'en-GB-oxendict',
        },
      },
      null,
      2,
    ) + '\n'
  );
}

function isFetchEvent(value: unknown): value is RegistryFetchEvent {
  return (
    value !== null &&
    typeof value === 'object' &&
    'event' in value &&
    typeof value.event === 'string' &&
    'url' in value &&
    (value.url === null || typeof value.url === 'string') &&
    'timeoutMs' in value &&
    (value.timeoutMs === null || typeof value.timeoutMs === 'number') &&
    'hasSignal' in value &&
    typeof value.hasSignal === 'boolean' &&
    'aborted' in value &&
    typeof value.aborted === 'boolean' &&
    'redirect' in value &&
    (value.redirect === null || typeof value.redirect === 'string')
  );
}

function withCli(check: (cli: OwnedRegistryCli) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'math-pop-registry-cli-'));
  try {
    mkdirSync(join(root, 'src/i18n'), { recursive: true });
    const cliPath = join(root, 'update-language-registry.mjs');
    const source = join(root, 'input.txt');
    const output = join(root, 'src/i18n/registry.json');
    const bodyPath = join(root, 'response.bin');
    const tracePath = join(root, 'fetch.jsonl');
    copyFileSync(CLI_PATH, cliPath);
    writeFileSync(source, VALID_LF);
    writeFileSync(join(root, 'second.txt'), VALID_LF);
    writeFileSync(output, SENTINEL);
    function invoke(
      args: readonly string[],
      scenario = 'forbid',
      body = VALID_LF,
    ): RegistryCliOutcome {
      writeFileSync(bodyPath, body);
      writeFileSync(tracePath, '');
      const processResult = spawnSync(
        process.execPath,
        ['--import', PRELOAD_PATH, cliPath, ...args],
        {
          cwd: root,
          encoding: 'utf8',
          timeout: 2_000,
          env: {
            ...process.env,
            NODE_OPTIONS: '',
            MATH_POP_REGISTRY_SCENARIO: scenario,
            MATH_POP_REGISTRY_TRACE: tracePath,
            MATH_POP_REGISTRY_BODY: bodyPath,
          },
        },
      );
      expect(
        processResult.error,
        'child launch and bounded completion are real prerequisites',
      ).toBeUndefined();
      expect(processResult.signal).toBeNull();
      const events = readFileSync(tracePath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => {
          const event: unknown = JSON.parse(line);
          if (!isFetchEvent(event)) {
            throw new Error('Malformed static-preload observation');
          }
          return event;
        });
      expect(events.some((event) => event.event === 'preload-ready')).toBe(true);
      return { process: processResult, events };
    }
    check({ source, output, invoke });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function expectRemoteTransport(events: readonly RegistryFetchEvent[]): void {
  expect(events.filter((event) => event.event === 'fetch')).toEqual([
    expect.objectContaining({ url: OFFICIAL_URL, hasSignal: true, redirect: 'error' }),
  ]);
  expect(events.filter((event) => event.event === 'timeout-created')).toEqual([
    expect.objectContaining({ timeoutMs: 10_000 }),
  ]);
}

function expectFriendlyFailure(cli: OwnedRegistryCli, outcome: RegistryCliOutcome): void {
  expect(outcome.process.status, outcome.process.stderr).toBe(1);
  expect(outcome.process.stderr.trim()).not.toBe('');
  expect(outcome.process.stderr).not.toMatch(/\n\s+at\s|file:\/\//);
  expect(
    readFileSync(cli.output).equals(SENTINEL),
    'failure must preserve original output bytes',
  ).toBe(true);
}

beforeAll(() => expect(digest(readFileSync(REGISTRY_PATH))).toBe(ACCEPTED_REGISTRY_SHA));
afterAll(() => expect(digest(readFileSync(REGISTRY_PATH))).toBe(ACCEPTED_REGISTRY_SHA));

test.each(HELP_ARGUMENTS)('safe first-clone guidance for %s', (_name, args) => {
  withCli((cli) => {
    const outcome = cli.invoke(args);
    expect(outcome.process.status, outcome.process.stderr).toBe(0);
    expect(outcome.process.stdout).toMatch(/--remote/);
    expect(outcome.process.stdout).toMatch(/local|path|file/i);
    expect(outcome.process.stdout).toMatch(/docs\/i18n-registry\.md/);
    expect(outcome.events.filter((event) => event.event === 'fetch')).toEqual([]);
    expect(readFileSync(cli.output).equals(SENTINEL)).toBe(true);
  });
});

test.each(INVALID_ARGUMENTS)('rejects %s before I/O', (_name, args) => {
  withCli((cli) => {
    const outcome = cli.invoke(args);
    expectFriendlyFailure(cli, outcome);
    expect(outcome.process.stderr).toMatch(/argument|option|usage|choose|expected/i);
    expect(outcome.events.filter((event) => event.event === 'fetch')).toEqual([]);
  });
});

test('missing local file is friendly and cannot replace accepted output', () => {
  withCli((cli) => {
    const outcome = cli.invoke(['missing-registry.txt']);
    expectFriendlyFailure(cli, outcome);
    expect(outcome.process.stderr).toMatch(/file|read|exist|ENOENT/i);
    expect(outcome.events.filter((event) => event.event === 'fetch')).toEqual([]);
  });
});

test('standalone local LF and CRLF preserve exact schema, original-byte SHA and deterministic bytes', () => {
  withCli((cli) => {
    const first = cli.invoke([cli.source]);
    expect(first.process.status, first.process.stderr).toBe(0);
    expect(readFileSync(cli.output, 'utf8')).toBe(expectedOutput(VALID_LF));
    const firstBytes = readFileSync(cli.output);
    expect(cli.invoke([cli.source]).process.status).toBe(0);
    expect(readFileSync(cli.output).equals(firstBytes)).toBe(true);
    writeFileSync(cli.source, VALID_CRLF);
    const crlf = cli.invoke([cli.source]);
    expect(crlf.process.status, crlf.process.stderr).toBe(0);
    expect(readFileSync(cli.output, 'utf8')).toBe(expectedOutput(VALID_CRLF));
    expect(digest(VALID_CRLF)).not.toBe(digest(VALID_LF));
    expect(first.events.filter((event) => event.event === 'fetch')).toEqual([]);
    expect(crlf.events.filter((event) => event.event === 'fetch')).toEqual([]);
  });
});

test.each(REGISTRY_BYTES_CASES)(
  'mocked remote %s uses fixed URL, native signal and raw arrayBuffer with local parity',
  (_name, bytes) => {
    withCli((cli) => {
      writeFileSync(cli.source, bytes);
      const local = cli.invoke([cli.source]);
      expect(local.process.status, local.process.stderr).toBe(0);
      const localBytes = readFileSync(cli.output);
      writeFileSync(cli.output, SENTINEL);
      const remote = cli.invoke(['--remote'], 'success', bytes);
      expect(remote.process.status, remote.process.stderr).toBe(0);
      expectRemoteTransport(remote.events);
      expect(remote.events.filter((event) => event.event === 'array-buffer')).toHaveLength(1);
      expect(readFileSync(cli.output, 'utf8')).toBe(expectedOutput(bytes));
      expect(readFileSync(cli.output).equals(localBytes)).toBe(true);
    });
  },
);

test.each(['http-error', 'network-error', 'request-timeout', 'body-timeout'])(
  'remote %s fails without overwriting original output',
  (scenario) => {
    withCli((cli) => {
      const outcome = cli.invoke(['--remote'], scenario);
      expectFriendlyFailure(cli, outcome);
      expectRemoteTransport(outcome.events);
      if (scenario === 'http-error') {
        expect(outcome.process.stderr).toMatch(/503/);
      }
      if (scenario === 'request-timeout' || scenario === 'body-timeout') {
        expect(outcome.events).toContainEqual(
          expect.objectContaining({ event: scenario.replace('timeout', 'abort'), aborted: true }),
        );
        expect(outcome.events.some((event) => event.event === 'fixture-deadline')).toBe(false);
        expect(outcome.process.stderr).toMatch(/timeout|timed out|abort/i);
      }
      if (scenario === 'body-timeout') {
        expect(outcome.events.filter((event) => event.event === 'array-buffer')).toHaveLength(1);
      }
    });
  },
);

test.each(INVALID_REGISTRIES)(
  'rejects local %s registry without replacement or a stack trace',
  (_name, contents) => {
    withCli((cli) => {
      writeFileSync(cli.source, contents);
      const outcome = cli.invoke([cli.source]);
      expectFriendlyFailure(cli, outcome);
      expect(outcome.process.stderr).toMatch(/registry|record|File-Date|Type|Subtag|Prefix|Tag/i);
      expect(outcome.events.filter((event) => event.event === 'fetch')).toEqual([]);
    });
  },
);

test('invalid remote body cannot replace the accepted projection', () => {
  withCli((cli) => {
    const outcome = cli.invoke(['--remote'], 'success', Buffer.from('File-Date: 2026-11-18\n'));
    expectFriendlyFailure(cli, outcome);
    expectRemoteTransport(outcome.events);
    expect(outcome.events.filter((event) => event.event === 'array-buffer')).toHaveLength(1);
    expect(outcome.process.stderr).toMatch(/registry|record/i);
  });
});
