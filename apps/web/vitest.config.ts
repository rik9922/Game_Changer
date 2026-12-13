import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      // Pixel-loop and JSDOM component tests share CI vCPUs alongside API Postgres tests.
      testTimeout: 15_000
    }
  })
);
