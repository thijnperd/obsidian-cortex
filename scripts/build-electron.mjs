import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const watch = process.argv.includes('--watch');

const commonOptions = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: true,
  external: [
    'electron',
    'node:*',
    'sqlite-vec',
    'chokidar',
    'imapflow',
    'nodemailer',
  ],
};

async function run() {
  if (watch) {
    const ctxMain = await esbuild.context({
      ...commonOptions,
      entryPoints: [path.join(root, 'electron/main.ts')],
      outfile: path.join(root, 'dist-electron/main.cjs'),
    });
    const ctxPreload = await esbuild.context({
      ...commonOptions,
      entryPoints: [path.join(root, 'electron/preload.ts')],
      outfile: path.join(root, 'dist-electron/preload.cjs'),
    });
    await Promise.all([ctxMain.watch(), ctxPreload.watch()]);
    console.log('[electron-build] watching main.ts and preload.ts');
  } else {
    await esbuild.build({
      ...commonOptions,
      entryPoints: [path.join(root, 'electron/main.ts')],
      outfile: path.join(root, 'dist-electron/main.cjs'),
    });
    await esbuild.build({
      ...commonOptions,
      entryPoints: [path.join(root, 'electron/preload.ts')],
      outfile: path.join(root, 'dist-electron/preload.cjs'),
    });
    console.log('[electron-build] built dist-electron/main.cjs and preload.cjs');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
