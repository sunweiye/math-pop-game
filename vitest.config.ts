import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    define: { __BUILD_ID__: JSON.stringify('qa-unit-build') },
    test: {
      environment: 'jsdom',
      include: ['tests/unit/**/*.test.ts'],
      coverage: {
        provider: 'v8',
        include: [
          'src/games/number-queue/model/rules.ts',
          'src/games/number-queue/model/engine.ts',
        ],
        reporter: ['text', 'json-summary', 'html'],
      },
    },
  }),
);
