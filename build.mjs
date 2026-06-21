// Build orchestrator. Vite emits a single IIFE per build (Rollup forbids multiple
// inputs with the iife format), so we run one build per entry. The service worker
// runs as a classic worker; popup/options are classic page scripts.
import { build } from 'vite';
import { cp, rm, mkdir, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const watch = process.argv.includes('--watch');
const outDir = path.resolve('dist');

const entries = {
  background: 'src/background/sw.ts',
  formwatch: 'src/content/formwatch.ts',
  guard: 'src/content/guard.ts',
  popup: 'src/ui/popup/popup.ts',
  options: 'src/ui/options/options.ts',
};

async function buildEntry(name, input) {
  await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      outDir,
      emptyOutDir: false,
      minify: false,
      sourcemap: false,
      watch: watch ? {} : null,
      lib: {
        entry: path.resolve(input),
        formats: ['iife'],
        name: `tr_${name}`,
        fileName: () => `${name}.js`,
      },
      rollupOptions: { output: { entryFileNames: `${name}.js`, extend: true } },
    },
  });
}

async function copyStatic() {
  const staticDir = path.resolve('static');
  for (const item of await readdir(staticDir)) {
    const src = path.join(staticDir, item);
    const dest = path.join(outDir, item);
    const s = await stat(src);
    if (s.isDirectory()) await cp(src, dest, { recursive: true });
    else await cp(src, dest);
  }
}

async function main() {
  if (existsSync(outDir)) await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  for (const [name, input] of Object.entries(entries)) await buildEntry(name, input);
  await copyStatic();
  console.log(`\n✓ Built extension into ${outDir}${watch ? ' (watching)' : ''}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
