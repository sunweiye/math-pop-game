import { readFileSync, statSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const checks = [];

/** Collect all discrepancies in one run, including missing fields in the JSON report. */
export function check(id, expected, actual, passed = isDeepStrictEqual(expected, actual)) {
  checks.push({ id, expected, actual, passed: Boolean(passed) });
}

export function report() {
  const failed = checks.filter((item) => !item.passed);
  const summary = {
    total: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
  };
  console.log(
    JSON.stringify(
      { checks, summary },
      (_, value) => (value === undefined ? '<missing>' : value),
      2,
    ),
  );
  if (failed.length) {
    process.exitCode = failed.some(({ id }) => id.startsWith('environment.')) ? 2 : 1;
  }
}

export function isFile(path) {
  return Boolean(path && statSync(path, { throwIfNoEntry: false })?.isFile());
}

export function text(path) {
  return isFile(path) ? readFileSync(path, 'utf8') : '';
}

/** Keep unrelated checks running when the file is absent or malformed. */
export function readObject(path, id = path) {
  try {
    const value = JSON.parse(text(path));
    const valid =
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length > 0;
    check(id, 'nonempty JSON object', valid ? path : value, valid);
    if (valid) {
      return value;
    }
  } catch (error) {
    check(id, 'nonempty JSON object', { path, error: error.message }, false);
  }
  return {};
}
