import { assert, expect, test } from 'vitest';
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

/** Expected schema of the two controlled registry artifacts exercised by this test. */
interface RegistryTestView {
  /** Publication date of the bundled IANA registry. */
  readonly fileDate: string;
  /** Original registry source URL checked by this test. */
  readonly source: string;
  /** Original source-content digest checked by this test. */
  readonly sha256: string;
  /** Registered subtags grouped by type. */
  readonly subtags: Readonly<Record<string, readonly string[]>>;
  /** Prefixes allowed for extended language subtags. */
  readonly extlangs: Readonly<Record<string, string>>;
  /** Replacements for grandfathered tags. */
  readonly grandfathered: Readonly<Record<string, string>>;
}

test('offline registry has current reviewed provenance and registered core data', () => {
  const path = 'src/i18n/registry.json';
  expect(existsSync(path), 'reviewed offline registry is a real build input').toBe(true);
  // This checked-in accepted registry is a controlled test artifact; schema assertions validate its contents.
  const parsedRegistry: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const registrySnapshot = parsedRegistry as RegistryTestView;
  expect(registrySnapshot.fileDate >= '2026-11-18').toBe(true);
  expect(registrySnapshot.source).toBe(
    'https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry',
  );
  expect(registrySnapshot.sha256).toMatch(/^[a-f0-9]{64}$/);
  for (const [kind, examples] of Object.entries({
    language: ['en', 'de', 'zh', 'not', 'qaa..qtz'],
    script: ['latn', 'hans', 'qaaa..qabx'],
    region: ['cn', 'de', '419'],
    variant: ['1901', '1996'],
  })) {
    assert.isDefined(registrySnapshot.subtags[kind], kind);
    expect(registrySnapshot.subtags[kind].map((value: string) => value.toLowerCase())).toEqual(
      expect.arrayContaining(examples),
    );
  }
  expect(registrySnapshot.extlangs.cmn).toBe('zh');
  expect(registrySnapshot.grandfathered['i-klingon']).toBe('tlh');
  expect(registrySnapshot.grandfathered['en-gb-oed']).toBe('en-GB-oxendict');
});

test('real maintenance CLI reproducibly projects a local IANA-format input only in an owned temp copy', () => {
  const script = 'scripts/update-language-registry.mjs';
  expect(existsSync(script), 'actual maintenance command exists').toBe(true);
  const input = `File-Date: 2026-11-18
%%
Type: language
Subtag: en
Description: English
Added: 2005-10-16
%%
Type: language
Subtag: qaa..qtz
Description: Private use
Added: 2005-10-16
%%
Type: extlang
Subtag: cmn
Description: Mandarin Chinese
Added: 2009-07-29
Preferred-Value: cmn
Prefix: zh
%%
Type: script
Subtag: Hans
Description: Han (Simplified variant)
Added: 2005-10-16
%%
Type: region
Subtag: CN
Description: China
Added: 2005-10-16
%%
Type: variant
Subtag: 1901
Description: Traditional German orthography
Added: 2005-10-16
Prefix: de
%%
Type: grandfathered
Tag: i-klingon
Description: Klingon
Added: 1999-05-26
Deprecated: 2004-02-24
Preferred-Value: tlh
`;
  const temporary = mkdtempSync(join(tmpdir(), 'math-pop-language-registry-'));
  try {
    mkdirSync(join(temporary, 'scripts'));
    mkdirSync(join(temporary, 'src/i18n'), { recursive: true });
    writeFileSync(join(temporary, script), readFileSync(script));
    const source = join(temporary, 'iana-synthetic-test.txt');
    writeFileSync(source, input);
    function invoke() {
      return spawnSync(process.execPath, [join(temporary, script), source], {
        cwd: temporary,
        encoding: 'utf8',
        timeout: 10_000,
      });
    }
    const first = invoke();
    expect(first.status, first.stderr).toBe(0);
    const output = join(temporary, 'src/i18n/registry.json');
    expect(existsSync(output)).toBe(true);
    const bytes = readFileSync(output);
    // The owned CLI exited successfully and produced this file; schema assertions validate its contents.
    const parsedRegistry: unknown = JSON.parse(bytes.toString());
    const registrySnapshot = parsedRegistry as RegistryTestView;
    expect(registrySnapshot).toMatchObject({
      fileDate: '2026-11-18',
      sha256: createHash('sha256').update(input).digest('hex'),
      extlangs: { cmn: 'zh' },
      grandfathered: { 'i-klingon': 'tlh' },
    });
    expect(registrySnapshot.subtags.language).toEqual(['en', 'qaa..qtz']);
    assert.isDefined(registrySnapshot.subtags.script);
    expect(registrySnapshot.subtags.script.map((value: string) => value.toLowerCase())).toEqual([
      'hans',
    ]);
    assert.isDefined(registrySnapshot.subtags.region);
    expect(registrySnapshot.subtags.region.map((value: string) => value.toLowerCase())).toEqual([
      'cn',
    ]);
    expect(registrySnapshot.subtags.variant).toEqual(['1901']);
    const second = invoke();
    expect(second.status, second.stderr).toBe(0);
    expect(
      readFileSync(output).equals(bytes),
      'same source gives identical committed snapshot bytes',
    ).toBe(true);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
