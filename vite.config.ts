import { build, defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { VitePWA } from 'vite-plugin-pwa';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import server from './server.config.json' with { type: 'json' };
import tsconfig from './tsconfig.json' with { type: 'json' };

/** Recursively collect regular files below a build input directory for content hashing. */
function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }
    if (entry.isFile()) {
      return [path];
    }
    return [];
  });
}

/**
 * Identify matching HTML and worker builds from a validated override or a content hash.
 *
 * @returns The explicit build ID or a digest of sorted input paths and their bytes.
 * @throws Error if a nonempty override contains unsupported characters or exceeds 80 characters.
 */
function computeBuildId(): string {
  const override: string = process.env.APP_BUILD_ID ?? '';

  if (override) {
    if (!/^[a-zA-Z0-9._-]{1,80}$/.test(override)) {
      throw new Error('Invalid APP_BUILD_ID');
    }

    return override;
  }

  return [
    ...sourceFiles('src'),
    ...sourceFiles('public'),
    'package.json',
    'package-lock.json',
    'index.html',
    'vite.config.ts',
    'tsconfig.json',
  ]
    .sort()
    .reduce(
      (hash, path) => hash.update(path).update('\0').update(readFileSync(path)).update('\0'),
      createHash('sha256'),
    )
    .digest('hex')
    .slice(0, 16);
}

const buildId = computeBuildId();
const mappings = tsconfig.compilerOptions.paths?.['@/*'];
const pattern = Array.isArray(mappings) && mappings.length === 1 ? mappings[0] : undefined;
if (typeof pattern !== 'string' || !/^\.\/[^*]+\/\*$/.test(pattern)) {
  throw new Error('tsconfig.json must map @/* to one relative directory ending in /*');
}
const sourceDirectory = fileURLToPath(new URL(pattern.slice(0, -2), import.meta.url));

/** Share the source alias with the isolated recovery build, which skips this config file. */
const sourceResolve = { alias: { '@': sourceDirectory } };

export default defineConfig({
  base: '/',
  resolve: sourceResolve,
  define: { __BUILD_ID__: JSON.stringify(buildId) },
  plugins: [
    vue(),
    {
      name: 'recovery-entry',
      apply: 'build',
      /** Emit a single standalone recovery script so it can load without any game chunks. */
      async generateBundle() {
        const result = await build({
          configFile: false,
          resolve: sourceResolve,
          publicDir: false,
          logLevel: 'warn',
          plugins: [vue()],
          define: {
            'process.env.NODE_ENV': JSON.stringify('production'),
            __VUE_OPTIONS_API__: false,
            __VUE_PROD_DEVTOOLS__: false,
            __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false,
          },
          build: {
            write: false,
            minify: true,
            lib: {
              entry: 'src/pwa/recovery/main.ts',
              formats: ['iife'],
              name: 'MathPopRecovery',
              fileName: () => 'recovery.js',
            },
          },
        });
        const output = (Array.isArray(result) ? result : [result]).flatMap((item) =>
          'output' in item ? item.output : [],
        );
        if (output.length !== 1 || output[0]?.type !== 'chunk') {
          throw new Error('Recovery must build as one self-contained script');
        }
        this.emitFile({
          type: 'asset',
          fileName: 'recovery/recovery.js',
          source: output[0].code,
        });
      },
    },
    {
      name: 'app-build-identity',
      transformIndexHtml: () => [
        { tag: 'meta', attrs: { name: 'math-pop-build', content: buildId }, injectTo: 'head' },
      ],
    },
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectRegister: false,
      registerType: 'prompt',
      scope: '/',
      useCredentials: true,
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      injectManifest: {
        rollupFormat: 'iife',
        globPatterns: ['**/*.{html,js,css,svg,png,webmanifest}'],
      },
      manifest: {
        id: '/',
        name: 'MATH-POP',
        short_name: 'MATH-POP',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#e2f9cf',
        theme_color: '#e2f9cf',
        icons: [192, 512].flatMap((size) => [
          {
            src: `/icons/icon-${size}.png`,
            sizes: `${size}x${size}`,
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: `/icons/maskable-${size}.png`,
            sizes: `${size}x${size}`,
            type: 'image/png',
            purpose: 'maskable',
          },
        ]),
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { host: server.host, port: server.devPort, strictPort: true },
  preview: { host: server.host, port: server.previewPort, strictPort: true },
});
