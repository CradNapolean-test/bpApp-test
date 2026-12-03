// Copies the barcode decoder (zxing_reader.wasm, from the installed zxing-wasm package that react-zxing uses) into
// public/zxing/<version>/, so phones load it from the app instead of jsDelivr (Build 12; the CSP no longer allows jsDelivr).
// The copy is committed. Run it after react-zxing, barcode-detector or zxing-wasm is updated:
//   node scripts/copy-zxing-wasm.mjs
// lib/barcodeWasm.test.ts fails until it is run, because the scanner asks for the installed version's folder and that file must be the
// installed decoder byte for byte. Older version folders are removed. It only reads node_modules and writes public/zxing.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));

const wasm = require.resolve('zxing-wasm/reader/zxing_reader.wasm');
const pkg = JSON.parse(readFileSync(path.join(path.dirname(wasm), '..', '..', 'package.json'), 'utf8'));
if (pkg.name !== 'zxing-wasm' || typeof pkg.version !== 'string') throw new Error(`Unexpected package next to ${wasm}`);

const outDir = path.join(root, 'public', 'zxing');
mkdirSync(path.join(outDir, pkg.version), { recursive: true });
copyFileSync(wasm, path.join(outDir, pkg.version, 'zxing_reader.wasm'));
for (const entry of readdirSync(outDir)) {
  if (entry !== pkg.version) rmSync(path.join(outDir, entry), { recursive: true, force: true });
}
console.log(`Copied zxing_reader.wasm ${pkg.version} to public/zxing/${pkg.version}/`);
