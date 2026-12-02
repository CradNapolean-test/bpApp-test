import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The phone's Credits screen uses a copy of one part of lib/creditsForm.ts: the member's own history (BK24) and "Member since" (RO15).
// The rest of that file imports web-only code, so packages/shared/src/utils/memberCredits.ts holds that part alone, from the BK24
// heading to the "are you sure" boxes. This holds the two the same, and the phone's copy of the tests to the web's.
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const START = "// ---- a member's own history (BK24) ----";
const END = '// ---- the "are you sure" boxes ----';

function webSection(): string {
  const text = read('../creditsForm.ts');
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return text.slice(from, to).trim();
}

describe("the phone's copy of a member's credit history and Member since", () => {
  it('keeps packages/shared/src/utils/memberCredits.ts the same as that part of lib/creditsForm.ts', () => {
    const shared = read('../../packages/shared/src/utils/memberCredits.ts');
    const from = shared.indexOf(START);
    expect(from).toBeGreaterThan(-1);
    expect(shared.slice(from).trim()).toBe(webSection());
  });

  it("keeps the phone's tests the same as lib/creditsHistory.test.ts, apart from the file they import", () => {
    const web = read('../creditsHistory.test.ts');
    const shared = read('../../packages/shared/src/utils/memberCredits.test.ts');
    expect(shared.replace("from './memberCredits'", "from './creditsForm'")).toBe(web);
  });
});
