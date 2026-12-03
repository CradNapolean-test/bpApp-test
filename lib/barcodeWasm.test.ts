import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { ZXING_WASM_SHA256, ZXING_WASM_VERSION } from 'barcode-detector/ponyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { prepareWasm } = vi.hoisted(() => ({ prepareWasm: vi.fn() }));
vi.mock('react-zxing', () => ({ prepareWasm }));

import { BARCODE_WASM_URL, prepareBarcodeDecoder } from './barcodeWasm';

// The barcode decoder is served by the app (Build 12): the scanner asks for public/zxing/<installed version>/zxing_reader.wasm. After an
// update of react-zxing / barcode-detector / zxing-wasm this fails until `node scripts/copy-zxing-wasm.mjs` is run and the copy committed.
const root = path.join(__dirname, '..');
const served = path.join(root, 'public', BARCODE_WASM_URL);

describe('the barcode decoder the app serves', () => {
  it('is asked for at the installed version\'s own address, on the app itself', () => {
    expect(BARCODE_WASM_URL).toBe(`/zxing/${ZXING_WASM_VERSION}/zxing_reader.wasm`);
  });

  it('is in public/ and is the installed decoder, byte for byte (run scripts/copy-zxing-wasm.mjs after an update)', () => {
    expect(existsSync(served)).toBe(true);
    const bytes = readFileSync(served);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(ZXING_WASM_SHA256);
    const installed = createRequire(path.join(root, 'package.json')).resolve('zxing-wasm/reader/zxing_reader.wasm');
    expect(bytes.equals(readFileSync(installed))).toBe(true);
  });
});

describe('prepareBarcodeDecoder (called before useZxing, so the detector never starts a jsDelivr load)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    prepareWasm.mockReset();
  });

  it('registers the app’s own address in the browser', () => {
    vi.stubGlobal('window', {});
    prepareWasm.mockResolvedValue(undefined);
    prepareBarcodeDecoder();
    expect(prepareWasm).toHaveBeenCalledWith({ wasmUrl: BARCODE_WASM_URL });
  });

  it('does nothing on the server', () => {
    prepareBarcodeDecoder();
    expect(prepareWasm).not.toHaveBeenCalled();
  });

  it('never throws a failed load into the scanner (useZxing retries and shows it)', async () => {
    vi.stubGlobal('window', {});
    const failed = Promise.reject(new Error('offline'));
    prepareWasm.mockReturnValue(failed);
    expect(() => prepareBarcodeDecoder()).not.toThrow();
    await expect(failed).rejects.toThrow('offline');
  });
});
