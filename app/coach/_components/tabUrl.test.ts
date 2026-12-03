import { describe, expect, it } from 'vitest';
import { writeTabToUrl } from './tabUrl';

// The hubs (Classes, Business, Messages) keep their open tab in the address. Build 9 found that writing it with Next's own history state
// keeps the router on the old address, so a save's refresh redrew the old tab and put its ?tab= back; the Library was fixed then, these now.
function fakeWindow(href: string) {
  const calls: unknown[][] = [];
  const win = {
    location: { href },
    history: { state: { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: {} }, replaceState: (...args: unknown[]) => calls.push(args) },
  } as unknown as Pick<Window, 'location' | 'history'>;
  return { win, calls };
}

describe('writeTabToUrl (the router must follow the tab)', () => {
  it('puts the tab in the address keeping the rest, and hands the browser no state of its own so Next.js syncs its router', () => {
    const { win, calls } = fakeWindow('http://localhost/coach/classes?tab=sessions&date=2026-12-03');
    writeTabToUrl('reports', undefined, win);
    expect(calls).toEqual([[null, '', 'http://localhost/coach/classes?tab=reports&date=2026-12-03']]);
  });

  it('leaves the address clean for the default tab', () => {
    const { win, calls } = fakeWindow('http://localhost/coach/messages?tab=broadcasts');
    writeTabToUrl(null, undefined, win);
    expect(calls).toEqual([[null, '', 'http://localhost/coach/messages']]);
  });

  it('changes the rest of the query in the same write (Classes drops the old red-flags section)', () => {
    const { win, calls } = fakeWindow('http://localhost/coach/classes?tab=reports&section=red-flags');
    writeTabToUrl('sessions', (params) => {
      if (params.get('section') === 'red-flags') params.delete('section');
    }, win);
    expect(calls).toEqual([[null, '', 'http://localhost/coach/classes?tab=sessions']]);
  });

  it('never throws on an address it cannot rewrite', () => {
    const { win } = fakeWindow('not a url');
    expect(() => writeTabToUrl('reports', undefined, win)).not.toThrow();
  });
});
