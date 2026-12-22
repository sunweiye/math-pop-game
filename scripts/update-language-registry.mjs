import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const REGISTRY_SOURCE =
  'https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry';
const DOWNLOAD_TIMEOUT_MS = 10_000;
const OUTPUT_PATH = 'src/i18n/registry.json';
const SUBTAG_TYPES = ['language', 'script', 'region', 'variant'];
const RECORD_TYPES = [...SUBTAG_TYPES, 'extlang', 'grandfathered', 'redundant'];
const HELP = `Usage (from the project root):
  npm run i18n:registry -- --remote          Download the official IANA registry
  npm run i18n:registry -- /path/registry.txt  Read a local UTF-8 registry file
  npm run i18n:registry -- --help            Show this help (-h also works)

A normal clone already contains src/i18n/registry.json; no registry.txt is required.
Only an explicit update writes ${OUTPUT_PATH}, relative to the current directory.
--remote uses ${REGISTRY_SOURCE} with a 10-second timeout.
Format, source and safe examples: docs/i18n-registry.md`;

/**
 * Validate registry records and extract the lookup tables used by the locale resolver.
 *
 * @param {Buffer} bytes - Original UTF-8 input, including the line endings used for the digest.
 * @returns {object} File date, provenance, subtag lists, extlang prefixes and legacy tag mappings.
 * @throws {Error} If the header or required record fields are invalid or no usable records exist.
 */
function parseRegistry(bytes) {
  // Normalize only for parsing: provenance hashes the original bytes, including their line endings.
  const blocks = bytes.toString('utf8').replace(/\r\n/g, '\n').split('\n%%\n');
  const fileDate = blocks
    .shift()
    ?.trimEnd()
    .match(/^File-Date: (\d{4}-\d{2}-\d{2})$/)?.[1];
  if (!fileDate || blocks.length === 0) {
    throw new Error('Expected an IANA registry File-Date header followed by records');
  }
  const records = blocks.map((block) => {
    // The locale resolver does not use descriptive fields or their continuation lines.
    const record = Object.fromEntries(
      [...block.matchAll(/^(Type|Subtag|Tag|Preferred-Value|Prefix): (.+)$/gm)].map((match) => [
        match[1],
        match[2],
      ]),
    );
    if (!RECORD_TYPES.includes(record.Type)) {
      throw new Error('Invalid registry record Type');
    }
    const identifier =
      record.Type === 'grandfathered' || record.Type === 'redundant' ? 'Tag' : 'Subtag';
    if (!record[identifier]?.trim()) {
      throw new Error(`Registry ${record.Type} record requires ${identifier}`);
    }
    if (record.Type === 'extlang' && !record.Prefix?.trim()) {
      throw new Error('Registry extlang record requires Prefix');
    }
    return record;
  });
  if (records.every((record) => record.Type === 'redundant')) {
    throw new Error('Registry has no usable subtag or grandfathered records');
  }
  return {
    fileDate,
    source: REGISTRY_SOURCE,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    subtags: Object.fromEntries(
      SUBTAG_TYPES.map((kind) => [
        kind,
        records
          .filter((record) => record.Type === kind)
          .map((record) => record.Subtag.toLowerCase()),
      ]),
    ),
    extlangs: Object.fromEntries(
      records
        .filter((record) => record.Type === 'extlang')
        .map((record) => [record.Subtag.toLowerCase(), record.Prefix.toLowerCase()]),
    ),
    grandfathered: Object.fromEntries(
      records
        .filter((record) => record.Type === 'grandfathered')
        .map((record) => [record.Tag.toLowerCase(), record['Preferred-Value'] ?? record.Tag]),
    ),
  };
}

/**
 * Fetch the registry without redirects under one deadline for both headers and body.
 *
 * @returns {Promise<Buffer>} Original registry bytes. Rejects on timeout or a failed download.
 */
async function downloadRegistry() {
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetch(REGISTRY_SOURCE, { signal, redirect: 'error' });
    if (!response.ok) {
      throw new Error(`Registry download failed: HTTP ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (signal.aborted) {
      throw new Error(`Registry download timed out after ${DOWNLOAD_TIMEOUT_MS} ms`, {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * Print help or process one local path or remote download. Only validated input
 * reaches the write to the registry snapshot relative to the working directory.
 *
 * @returns {Promise<void>} Resolves after printing help or writing the snapshot.
 */
async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    console.log(HELP);
    return;
  }
  if (args.length !== 1 || (args[0].startsWith('-') && args[0] !== '--remote')) {
    throw new Error('Expected one local file path or --remote; use --help for usage');
  }
  const bytes = args[0] === '--remote' ? await downloadRegistry() : readFileSync(args[0]);
  const registryData = parseRegistry(bytes);
  writeFileSync(OUTPUT_PATH, JSON.stringify(registryData, null, 2) + '\n');
  console.log(
    `Updated ${OUTPUT_PATH}; File-Date: ${registryData.fileDate}; SHA-256: ${registryData.sha256}`,
  );
}

main().catch((error) => {
  console.error(`i18n:registry: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
