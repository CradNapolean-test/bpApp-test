import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The web's test run leaves packages/ out (vitest.config.mts), so the phone's copy of last time's line (TR17) is held to the web's here.
// The only difference is where it imports workoutTracking from: lib/workoutTracking.ts on the web, packages/shared/src/workoutTracking.ts
// (one folder up) on the phone. Those two are the same file.
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

describe("the phone's copy of last time's line", () => {
  it('keeps packages/shared/src/utils/workoutLastTime.ts the same as lib/workoutLastTime.ts, apart from the import path', () => {
    const shared = read('../packages/shared/src/utils/workoutLastTime.ts');
    expect(shared.replace("from '../workoutTracking';", "from './workoutTracking';")).toBe(read('./workoutLastTime.ts'));
  });

  it('keeps packages/shared/src/utils/workoutLastTime.test.ts the same as lib/workoutLastTime.test.ts', () => {
    expect(read('../packages/shared/src/utils/workoutLastTime.test.ts')).toBe(read('./workoutLastTime.test.ts'));
  });

  it('imports the same workoutTracking on both sides', () => {
    expect(read('../packages/shared/src/workoutTracking.ts')).toBe(read('./workoutTracking.ts'));
  });
});
