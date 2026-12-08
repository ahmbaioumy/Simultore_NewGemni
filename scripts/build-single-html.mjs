import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const distAssetsDir = path.join(distDir, 'assets');
if (!fs.existsSync(distAssetsDir)) {
  throw new Error('dist/assets not found. Run vite build first.');
}

const cssFiles = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.css'));
const css = cssFiles
  .map((f) => fs.readFileSync(path.join(distAssetsDir, f), 'utf8'))
  .join('\n')
  .replace(/<\/style/gi, '<\\/style');

const ignoreCssPlugin = {
  name: 'ignore-css',
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
  },
};

const res = await esbuild.build({
  entryPoints: [path.join(root, 'src/main.tsx')],
  bundle: true,
  write: false,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  plugins: [ignoreCssPlugin],
});

const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Queue Sim — Random-Arrival Queue Simulator & Minimum-Seat Finder</title>
    <meta name="description" content="Zero-dependency random-arrival discrete event queue simulator, greedy seat roster builder, minimum-seat finder, Erlang validation, and Excel exporter." />
    <style>${css}</style>
  </head>
  <body>
    <div id="root"></div>
    <script>${js}</script>
  </body>
</html>
`;

const targets = [
  path.join(root, 'Queue_Simulator.html'),
  path.join(root, 'public/Queue_Simulator.html'),
  path.join(distDir, 'Queue_Simulator.html'),
  path.join(distDir, 'index.html'),
];

for (const outPath of targets) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, html, 'utf8');
  console.log(`[build:html] Wrote ${path.relative(root, outPath)} (${(html.length / 1024).toFixed(1)} KB)`);
}
