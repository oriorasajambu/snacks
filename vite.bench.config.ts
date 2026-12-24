import { defineConfig } from 'vite';

/**
 * Builds the benchmark runner (src/bench/cli.ts) into one Node bundle,
 * dist-bench/bench.mjs. The source imports have no file extensions, so Node
 * can't run the TypeScript directly; the game's own build is untouched.
 */
export default defineConfig({
  logLevel: 'warn',
  build: {
    ssr: 'src/bench/cli.ts',
    outDir: 'dist-bench',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    sourcemap: true,
    rollupOptions: {
      output: { entryFileNames: 'bench.mjs', format: 'es' },
    },
  },
});
