import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';

// The black band on a screen opened from a tab (web MemberHeader): back arrow, title, and what the page keeps in it (its pills, its date
// strip). The band is drawn by the navigator's header (components/nav.tsx), a level above the screen, so a screen hands it what to hold with
// <BandSlot route="food">...</BandSlot>. The children render INSIDE the band's tree, so they read OnBandContext and draw themselves for a dark
// background. Several screens stay mounted at once (tabs keep them), so each slot is keyed by the screen's route name.

type Slot = { eyebrow?: string; title?: string; subtitle?: string; lead?: ReactNode; node: ReactNode };

const slots = new Map<string, Slot | null>();
const listeners = new Set<() => void>();

function setSlot(route: string, slot: Slot | null) {
  slots.set(route, slot);
  listeners.forEach((l) => l());
}

export function useBandSlot(route: string): Slot | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => slots.get(route) ?? null,
    () => null,
  );
}

// Put `children` in the band of the screen called `route`. Renders nothing where it stands.
export function BandSlot({ route, eyebrow, title, subtitle, lead, children }: { route: string; eyebrow?: string; title?: string; subtitle?: string; lead?: ReactNode; children?: ReactNode }) {
  'use no memo';
  // Every render hands the band the current children (they close over the screen's state); the screen itself is not re-rendered by this.
  useEffect(() => {
    setSlot(route, { eyebrow, title, subtitle, lead, node: children });
  });
  useEffect(() => () => setSlot(route, null), [route]);
  return null;
}

// True for components drawn inside the black band: they use light-on-dark colours and no card of their own.
export const OnBandContext = createContext(false);
export const useOnBand = () => useContext(OnBandContext);
