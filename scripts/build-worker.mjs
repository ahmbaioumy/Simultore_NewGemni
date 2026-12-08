import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const entry = path.join(root, 'src/engine/workerEntry.ts');
const outFile = path.join(root, 'src/engine/workerBundle.ts');

const res = await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
});

const code = res.outputFiles[0].text;
const tsSource = `// Auto-generated Blob worker bundle from workerEntry.ts — do not edit manually\nexport const WORKER_BUNDLE_CODE = ${JSON.stringify(code)};\n`;
fs.writeFileSync(outFile, tsSource, 'utf8');
console.log(`[build:worker] Wrote ${path.relative(root, outFile)} (${code.length} bytes)`);
