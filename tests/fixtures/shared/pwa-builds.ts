import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32 } from 'node:zlib';

/** Production outputs and their independently checked HTML identities for an upgrade. */
export interface PwaBuilds {
  /** Directory served before the update is offered. */
  readonly a: string;
  /** Candidate directory served after the update is offered. */
  readonly b: string;
  /** Expected identity of the installed worker and page. */
  readonly buildA: string;
  /** Expected identity after activation. */
  readonly buildB: string;
}

/** Read the disk artifact independently of the page and worker under test. */
export function readBuildId(directory: string): string {
  const html = readFileSync(join(directory, 'index.html'), 'utf8');
  const id = html.match(/<meta name="math-pop-build" content="([a-zA-Z0-9._-]{1,80})">/)?.[1];
  if (!id) {
    throw new Error(`Missing production build identity in ${directory}/index.html`);
  }
  return id;
}

/** Insert a valid PNG text chunk before IEND without changing decoded pixels. */
function markPng(image: Buffer, id: string): Buffer {
  const data = Buffer.from(`Build\0${id}`);
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length);
  chunk.write('tEXt', 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([image.subarray(0, -12), chunk, image.subarray(-12)]);
}

/** Change only copied icon metadata before Vite generates real Workbox revisions. */
function buildPrevious(root: string): string {
  const id = `previous-${randomUUID()}`;
  for (const name of [
    'src',
    'public',
    'index.html',
    'package.json',
    'server.config.json',
    'tsconfig.json',
    'vite.config.ts',
  ]) {
    cpSync(name, join(root, name), { recursive: true });
  }
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'junction');
  const icons = join(root, 'public/icons');
  for (const name of readdirSync(icons)) {
    const file = join(icons, name);
    if (name.endsWith('.png')) {
      writeFileSync(file, markPng(readFileSync(file), id));
    } else if (name.endsWith('.svg')) {
      writeFileSync(file, `<!-- ${id} -->\n${readFileSync(file, 'utf8')}`);
    }
  }
  execFileSync(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build'], {
    cwd: root,
    env: { ...process.env, APP_BUILD_ID: id },
  });
  return join(root, 'dist');
}

/** Use the supplied pair or build one temporary predecessor per Playwright worker. */
export async function withPwaBuilds(use: (builds: PwaBuilds) => Promise<void>): Promise<void> {
  const {
    QA_PWA_DIST_A: a,
    QA_PWA_DIST_B: b,
    QA_PWA_BUILD_A: buildA,
    QA_PWA_BUILD_B: buildB,
  } = process.env;
  if ([a, b, buildA, buildB].some((value) => value !== undefined)) {
    if (!a || !b || !buildA || !buildB || readBuildId(a) !== buildA || readBuildId(b) !== buildB) {
      throw new Error(
        'Provide both QA_PWA_DIST_A/B directories and their exact QA_PWA_BUILD_A/B IDs',
      );
    }
    await use({ a, b, buildA, buildB });
    return;
  }
  const candidate = resolve('dist');
  const candidateId = readBuildId(candidate);
  const root = mkdtempSync(join(tmpdir(), 'math-pop-upgrade-'));
  try {
    const previous = buildPrevious(root);
    await use({ a: previous, b: candidate, buildA: readBuildId(previous), buildB: candidateId });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
