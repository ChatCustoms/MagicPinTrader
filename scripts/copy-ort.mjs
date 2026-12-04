// Copies the ONNX Runtime WebAssembly files used by photo matching into
// public/ort/, so the browser loads them from this site instead of a public
// CDN (keeping the Content-Security-Policy strict). Runs before `dev` and
// `build`, so the files always match the installed onnxruntime-web version.
// public/ort/ is gitignored.
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// onnxruntime-web blocks deep imports, so find its dist folder from the
// transformers package that depends on it
const ortDir = join(dirname(require.resolve('onnxruntime-web')), '');
const files = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
const out = join(process.cwd(), 'public', 'ort');
mkdirSync(out, { recursive: true });
for (const f of files) {
  const src = join(ortDir, f);
  if (!existsSync(src)) {
    console.error(`copy-ort: missing ${src}`);
    process.exit(1);
  }
  copyFileSync(src, join(out, f));
}
console.log(`copy-ort: copied ${files.length} files to public/ort`);
