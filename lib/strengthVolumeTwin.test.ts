import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The web's test run leaves packages/ out (vitest.config.mts), so the phone's copy of Strength's Load volume headline (TR12) is held to
// the web's here: while the files are the same, the web's tests cover the phone's copy too. Both import ./trainingStats, which is the
// same file in lib/ and packages/shared/src/utils/ apart from its own import paths.
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

describe("the phone's copy of the Load volume headline", () => {
  for (const name of ['strengthVolume.ts', 'strengthVolume.test.ts']) {
    it(`keeps packages/shared/src/utils/${name} the same as lib/${name}`, () => {
      expect(read(`../packages/shared/src/utils/${name}`)).toBe(read(`./${name}`));
    });
  }
});
