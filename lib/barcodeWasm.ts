import { ZXING_WASM_VERSION } from 'barcode-detector/ponyfill';

// Where the barcode scanner loads its decoder from: the app itself (public/zxing/<version>/, copied from the installed package by
// scripts/copy-zxing-wasm.mjs), not jsDelivr, which react-zxing uses by default. The folder is the installed decoder's version, so after an
// update a browser never reuses an older copy with the newer code that drives it.
export const BARCODE_WASM_URL = `/zxing/${ZXING_WASM_VERSION}/zxing_reader.wasm`;
