'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Plus, Ticket } from 'lucide-react';
import { Button } from '@/app/_components/Button';
import { DropdownMenu } from '@/app/_components/DropdownMenu';
import { useAction } from '@/app/_components/useAction';
import { useConfirm } from '@/app/_components/ConfirmDialog';
import { useToast } from '@/app/_components/ToastProvider';
import { validatePlan } from '@/lib/planForm';
import { EmptyState } from '@/app/_components/EmptyState';
import { createPackage, deletePackage, updatePackage } from '@/lib/data/memberships';
import { useActiveGymId } from '@/app/coach/_components/CoachGymsContext';
import { DISABLEABLE_SCREENS, screenName } from '@/app/dashboard/_components/categories';
import type { MembershipPackageRow } from '@/lib/data/types';
import { inputCls } from '@/app/_components/ui';


// All-checked collapses to `null` (unrestricted) on save -- the canonical "this tier doesn't
// restrict anything" value, same as every package that predates this feature. Partially
// checked saves the checked subset; a client on this package loses access to whatever's left
// unchecked here, live, layered under their own per-client toggles (see
// categories.ts's toEffectiveDisabledScreenSet).
function ScreenAccessPicker({ selected, onChange }: { selected: Set<string>; onChange: (next: Set<string>) => void }) {
  function toggle(screen: string) {
    const next = new Set(selected);
    if (next.has(screen)) next.delete(screen);
    else next.add(screen);
    onChange(next);
  }

  return (
    <div className="space-y-1">
      <label className="text-xs font-medium text-zinc-500">Screens this plan can access</label>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-xl border border-black/10 p-3 dark:border-white/10">
        {DISABLEABLE_SCREENS.map((screen) => (
          <label key={screen} className="flex items-center gap-2 text-sm text-black dark:text-zinc-50">
            <input type="checkbox" checked={selected.has(screen)} onChange={() => toggle(screen)} />
            {screenName(screen)}
          </label>
        ))}
      </div>
    </div>
  );
}

function screensToIncludedScreens(selected: Set<string>): string[] | null {
  return selected.size >= DISABLEABLE_SCREENS.length ? null : Array.from(selected);
}

// Inline edit form -- replaces a card's own content in place, matching the desktop pattern
// used by ClassManager's row edit (plenty of width for this instead of a mobile bottom sheet).
function EditPackageCard({
  pkg,
  inUse,
  onClose,
  onDelete,
}: {
  pkg: MembershipPackageRow;
  // How many members are on this plan right now.
  inUse: number;
  onClose: () => void;
  onDelete: (id: string, name: string) => void;
}) {
  const { run, busy: saving } = useAction();
  const gymId = useActiveGymId();
  const confirm = useConfirm();
  const toast = useToast();
  const [name, setName] = useState(pkg.name);
  // Kept as text so a blank box is a blank box (it used to turn into 0).
  const [creditsText, setCreditsText] = useState(String(pkg.credits_per_week));
  const [description, setDescription] = useState(pkg.description ?? '');
  const [advanceDays, setAdvanceDays] = useState<string>(pkg.advance_booking_days?.toString() ?? '');
  const [durationWeeks, setDurationWeeks] = useState<string>(pkg.duration_weeks?.toString() ?? '');
  const [screens, setScreens] = useState<Set<string>>(new Set(pkg.included_screens ?? DISABLEABLE_SCREENS));

  // What this save would change, in words, so a plan other people are on is never changed blind.
  function describeChanges(): string[] {
    const out: string[] = [];
    const limit = (n: number | null) => (n == null ? 'no limit' : `${n} days`);
    const length = (n: number | null) => (n == null ? 'ongoing' : `${n} weeks`);
    if (name.trim() !== pkg.name) out.push(`name: ${pkg.name} to ${name.trim()}`);
    if (Number(creditsText) !== pkg.credits_per_week) out.push(`credits per week: ${pkg.credits_per_week} to ${Number(creditsText)}`);
    const newAdv = advanceDays ? Number(advanceDays) : null;
    if (newAdv !== (pkg.advance_booking_days ?? null)) out.push(`booking window: ${limit(pkg.advance_booking_days ?? null)} to ${limit(newAdv)}`);
    const newLen = durationWeeks ? Number(durationWeeks) : null;
    if (newLen !== (pkg.duration_weeks ?? null)) out.push(`length: ${length(pkg.duration_weeks ?? null)} to ${length(newLen)}`);
    const before = new Set<string>(pkg.included_screens ?? DISABLEABLE_SCREENS);
    if (before.size !== screens.size || [...screens].some((x) => !before.has(x))) out.push('which screens members can use');
    return out;
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    // Refuse a blank name, a blank credits box and a plan with every screen unticked, instead of saving them as 0 / "no screens".
    const check = validatePlan({ name, creditsPerWeek: creditsText, screensSelected: screens.size });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    const changes = describeChanges();
    if (inUse > 0 && changes.length > 0) {
      const ok = await confirm({
        title: `Change “${pkg.name}”?`,
        body: `${inUse} member${inUse === 1 ? ' is' : 's are'} on this plan, so this changes things for ${inUse === 1 ? 'them' : 'all of them'} straight away: ${changes.join('; ')}.`,
        confirmLabel: 'Save changes',
      });
      if (!ok) return;
    }
    await run(
      () =>
        updatePackage(pkg.id, {
          name: check.name,
          credits_per_week: check.creditsPerWeek,
          description: description || null,
          advance_booking_days: advanceDays ? Number(advanceDays) : null,
          // Only sent when it matters, so this still saves before migration 0088 is applied.
          ...(durationWeeks !== '' || pkg.duration_weeks != null ? { duration_weeks: durationWeeks ? Number(durationWeeks) : null } : {}),
          included_screens: screensToIncludedScreens(screens),
        }, gymId),
      { success: 'Plan updated', onDone: onClose }
    );
  }

  return (
    <div className="rounded-[20px] border border-black/[.08] bg-card p-4 dark:border-white/10">
      <form onSubmit={handleSave} className="space-y-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-zinc-500">Name</label>
          <input required autoFocus className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-zinc-500">Credits per week</label>
          <input
            type="number"
            min={0}
            required
            className={inputCls}
            value={creditsText}
            onChange={(e) => setCreditsText(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-zinc-500">Book up to (days ahead, blank = no limit)</label>
          <input
            type="number"
            min={1}
            className={inputCls}
            value={advanceDays}
            onChange={(e) => setAdvanceDays(e.target.value)}
            placeholder="e.g. 14"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-zinc-500">Length in weeks (blank = ongoing, e.g. 6 for the challenge)</label>
          <input
            type="number"
            min={1}
            className={inputCls}
            value={durationWeeks}
            onChange={(e) => setDurationWeeks(e.target.value)}
            placeholder="e.g. 6"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-zinc-500">Description</label>
          <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <ScreenAccessPicker selected={screens} onChange={setScreens} />
        <div className="flex flex-wrap gap-2 pt-1">
          <Button type="submit" variant="primary" size="sm" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
          <Button type="button" variant="danger" size="sm" onClick={() => onDelete(pkg.id, pkg.name)}>
            Delete
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </div>
  );
}

function AddPackageCard({ onDone }: { onDone: () => void }) {
  const { run: runCreate, busy: saving } = useAction();
  const gymId = useActiveGymId();
  const toast = useToast();
  const [name, setName] = useState('');
  const [creditsText, setCreditsText] = useState('4');
  const [description, setDescription] = useState('');
  const [advanceDays, setAdvanceDays] = useState('');
  const [durationWeeks, setDurationWeeks] = useState('');
  // Ongoing plans start without the daily check-in (challenge plans keep it); tick it to include.
  const [screens, setScreens] = useState<Set<string>>(new Set(DISABLEABLE_SCREENS.filter((s) => s !== 'Weekly Log')));

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const check = validatePlan({ name, creditsPerWeek: creditsText, screensSelected: screens.size });
    if (!check.ok) {
      toast.error(check.error);
      return;
    }
    await runCreate(
      () =>
        createPackage({
          name: check.name,
          credits_per_week: check.creditsPerWeek,
          description: description || null,
          advance_booking_days: advanceDays ? Number(advanceDays) : null,
          ...(durationWeeks ? { duration_weeks: Number(durationWeeks) } : {}),
          included_screens: screensToIncludedScreens(screens),
        }, gymId),
      { success: 'Plan added', onDone }
    );
  }

  return (
    <form onSubmit={handleCreate} className="space-y-3 rounded-[20px] border border-black/[.08] bg-card p-4 dark:border-white/10">
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-500">Plan name</label>
        <input required autoFocus className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-500">Credits per week</label>
        <input
          type="number"
          min={0}
          required
          className={inputCls}
          value={creditsText}
          onChange={(e) => setCreditsText(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-500">Book up to (days ahead, blank = no limit)</label>
        <input
          type="number"
          min={1}
          className={inputCls}
          value={advanceDays}
          onChange={(e) => setAdvanceDays(e.target.value)}
          placeholder="e.g. 14"
        />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-500">Length in weeks (blank = ongoing, e.g. 6 for the challenge)</label>
        <input
          type="number"
          min={1}
          className={inputCls}
          value={durationWeeks}
          onChange={(e) => {
            const v = e.target.value;
            setDurationWeeks(v);
            // A set length = a challenge plan, which includes the daily check-in; clearing it takes it back out.
            setScreens((prev) => {
              const next = new Set(prev);
              if (v) next.add('Weekly Log');
              else next.delete('Weekly Log');
              return next;
            });
          }}
          placeholder="e.g. 6"
        />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-500">Description</label>
        <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <ScreenAccessPicker selected={screens} onChange={setScreens} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={saving}>
          {saving ? 'Adding…' : 'Add plan'}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function PackageManager({
  initialPackages,
  memberCounts = {},
  countsById = null,
  canEdit = true,
  linkMembers = true,
}: {
  initialPackages: MembershipPackageRow[];
  // By plan name, from the admin overview (fallback only).
  memberCounts?: Record<string, number>;
  // By plan id, for every coach (needs migration 0101).
  countsById?: Record<string, number> | null;
  // Gym admins and the owner only (D3); everyone else sees the plans without Add, Edit or Delete. The database refuses them too (0161).
  canEdit?: boolean;
  // The member count links to the coach Clients list; off where that list cannot be opened (the owner's gym page).
  linkMembers?: boolean;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const countOf = (p: MembershipPackageRow): number | null => (countsById ? (countsById[p.id] ?? 0) : memberCounts[p.name] ?? null);
  const { run: runDelete } = useAction();
  const gymId = useActiveGymId();
  const [addingPackage, setAddingPackage] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  async function handleDelete(id: string, packageName: string) {
    const pkg = initialPackages.find((x) => x.id === id);
    const n = pkg ? countOf(pkg) : null;
    if (n != null && n > 0) {
      toast.error(`${n} member${n === 1 ? ' is' : 's are'} still on “${packageName}”. Move them to another plan first (their Profile, Credits & membership, Change plan).`);
      return;
    }
    const ok = await confirm({
      title: `Delete “${packageName}”?`,
      body: 'Members currently on this plan keep their credits, but lose their weekly top-up.',
      destructive: true,
    });
    if (!ok) return;
    await runDelete(() => deletePackage(id, gymId), { success: 'Plan deleted', onDone: () => setEditingId(null) });
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setAddingPackage(true)}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-5 text-sm font-extrabold text-accent-foreground hover:opacity-90"
          >
            <Plus className="h-4 w-4" strokeWidth={2.6} /> New plan
          </button>
        </div>
      )}

      {canEdit && addingPackage && <AddPackageCard onDone={() => setAddingPackage(false)} />}

      {initialPackages.length === 0 ? (
        <EmptyState
          icon={Ticket}
          title="No plans yet"
          hint="Plans set how many class credits a member is topped up with each week."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {initialPackages.map((p) =>
            canEdit && editingId === p.id ? (
              <EditPackageCard key={p.id} pkg={p} inUse={countOf(p) ?? 0} onClose={() => setEditingId(null)} onDelete={handleDelete} />
            ) : (
              <div
                key={p.id}
                className="flex flex-col rounded-[20px] border border-black/[.08] bg-card p-5 dark:border-white/10"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[17px] font-extrabold leading-snug text-black dark:text-zinc-50">{p.name}</p>
                  {canEdit && (
                    <div className="-mr-1 -mt-1 flex shrink-0 items-center gap-1 text-sm font-semibold">
                      <button type="button" onClick={() => setEditingId(p.id)} className="inline-flex h-11 items-center rounded-xl bg-accent-soft px-4 text-sm font-bold text-accent">
                        Edit
                      </button>
                      <DropdownMenu
                        triggerLabel={`More actions for ${p.name}`}
                        items={[{ label: 'Delete plan', destructive: true, onSelect: () => handleDelete(p.id, p.name) }]}
                      />
                    </div>
                  )}
                </div>
                <p className="mt-3 text-[34px] font-extrabold leading-none text-black dark:text-zinc-50">
                  {p.credits_per_week}
                  <span className="ml-1 text-[15px] font-bold text-zinc-500"> credits a week</span>
                </p>
                <p className="mt-2 text-[13px] text-zinc-600 dark:text-zinc-400">
                  {p.advance_booking_days ? `Book up to ${p.advance_booking_days} days ahead` : 'No booking limit'}{p.duration_weeks ? ` · ${p.duration_weeks} weeks` : ''}
                  {p.description ? ` · ${p.description}` : ''}
                </p>
                <p className="mt-auto pt-3 text-[13px] text-zinc-500 dark:text-zinc-400">
                  {p.included_screens
                    ? `Not included: ${DISABLEABLE_SCREENS.filter((s) => !p.included_screens!.includes(s)).map(screenName).join(', ') || 'nothing'}`
                    : 'Full app access'}
                  {countOf(p) != null && (
                    <>
                      {' · '}
                      {countOf(p)! > 0 && !linkMembers ? (
                        `${countOf(p)} member${countOf(p) === 1 ? '' : 's'}`
                      ) : countOf(p)! > 0 ? (
                        <Link href={`/coach/clients?plan=${encodeURIComponent(p.name)}&scope=gym`} className="font-bold text-accent hover:underline">
                          {countOf(p)} member{countOf(p) === 1 ? '' : 's'}
                        </Link>
                      ) : (
                        'no members'
                      )}
                    </>
                  )}
                </p>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
