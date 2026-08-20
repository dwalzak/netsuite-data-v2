import esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

// Bundle our own source into one CJS file for Electron. All npm deps stay external and load
// from node_modules at runtime (avoids bundling pitfalls with playwright/tedious/etc.).
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

await esbuild.build({
  entryPoints: ['src/electron-main.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: 'dist/electron-main.cjs',
  packages: 'external',
  logLevel: 'info',
  logOverride: { 'empty-import-meta': 'silent' },
});

// Web assets served by the embedded server.
cpSync('src/web', 'dist/web', { recursive: true });

// Copy application icons
cpSync('assets', 'dist/assets', { recursive: true });

console.log('Build complete -> dist/electron-main.cjs');
