import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The web's test run leaves packages/ out (vitest.config.mts), so the phone's copy of a form's answer rules (FM2 numbers, LB22 yes / no
// and 1-10 scale: what counts as answered, what is sent, how a finished answer reads) is held to the web's here. While the files are the
// same, the web's tests (formAnswers.test.ts, formQuestionTypes.test.ts) cover the phone's copy too.
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

describe("the phone's copy of a form's answer rules", () => {
  for (const name of ['formAnswers.ts', 'formAnswers.test.ts']) {
    it(`keeps packages/shared/src/utils/${name} the same as lib/${name}`, () => {
      expect(read(`../packages/shared/src/utils/${name}`)).toBe(read(`./${name}`));
    });
  }
});
