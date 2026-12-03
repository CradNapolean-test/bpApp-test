// Keeps a hub's current sub-tab in the address (?tab=...) so reloading, sharing the link or pressing Back lands on the same tab instead of
// the hub's first one (HUB1). Uses the History API directly: switching tab is in-page state, so it must not trigger a server round trip.
// Pass null for the hub's default tab to leave the address clean; `edit` changes any other part of the query in the same write.
//
// It hands the browser no state of its own (null), as the Library does (lib/libraryTabs.ts, Build 9): Next.js then copies the new address
// into its router. Passing Next's own history state kept the router on the address the page loaded with, so a save's refresh redrew the
// page for the old ?tab= and put it back in the address.
export function writeTabToUrl(
  slug: string | null,
  edit?: (params: URLSearchParams) => void,
  win: Pick<Window, 'location' | 'history'> = window
): void {
  try {
    const url = new URL(win.location.href);
    if (slug) url.searchParams.set('tab', slug);
    else url.searchParams.delete('tab');
    edit?.(url.searchParams);
    win.history.replaceState(null, '', url.toString());
  } catch {
    // An address that cannot be rewritten (an odd embedded browser) just means a reload starts on the first tab, as it did before.
  }
}
