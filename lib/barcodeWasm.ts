import { ZXING_WASM_VERSION } from 'barcode-detector/ponyfill';
import { prepareWasm } from 'react-zxing';

// Where the barcode scanner loads its decoder from: the app itself (public/zxing/<version>/, copied from the installed package by
// scripts/copy-zxing-wasm.mjs), not jsDelivr, which react-zxing uses by default. The folder is the installed decoder's version, so after an
// update a browser never reuses an older copy with the newer code that drives it.
export const BARCODE_WASM_URL = `/zxing/${ZXING_WASM_VERSION}/zxing_reader.wasm`;

// Registers that address. The scanner calls it before useZxing on its first render: useZxing builds its BarcodeDetector while the scanner is
// drawn, and the detector starts loading the decoder at once, from jsDelivr unless an address is already registered. react-zxing only passes
// `wasmUrl` on later, when the camera starts, so on its own every first scan still asked jsDelivr (blocked by the CSP, and reported). Registered
// first, the detector and react-zxing's later call both reuse this one load. A failed load is left to useZxing: it tries again when the camera
// starts and shows the error there.
export function prepareBarcodeDecoder(): void {
  if (typeof window === 'undefined') return;
  prepareWasm({ wasmUrl: BARCODE_WASM_URL }).catch(() => {});
}
