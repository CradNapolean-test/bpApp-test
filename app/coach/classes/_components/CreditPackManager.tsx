'use client';

import { useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import { Button } from '@/app/_components/Button';
import { DropdownMenu } from '@/app/_components/DropdownMenu';
import { useAction } from '@/app/_components/useAction';
import { useConfirm } from '@/app/_components/ConfirmDialog';
import { EmptyState } from '@/app/_components/EmptyState';
import { createCreditPack, deleteCreditPack, updateCreditPack } from '@/lib/data/memberships';
import { useActiveGymId } from '@/app/coach/_components/CoachGymsContext';
import type { CreditPackRow } from '@/lib/data/types';
import { inputCls } from '@/app/_components/ui';


// Catalog CRUD for one-off, optionally-expiring credit bundles -- the credit-pack counterpart
// to PackageManager.tsx's recurring membership packages. Granting a pack to a specific client
// happens from CreditsTab, not here; this only manages what's available to grant.
function EditPackCard({
  pack,
  onClose,
  onDelete,
}: {
  pack: CreditPackRow;
  onClose: () => void;
  onDelete: (id: string, name: string) => void;
}) {
  const { run, busy: saving } = useAction();
  const gymId = useActiveGymId();
  const [name, setName] = useState(pack.name);
  const [credits, setCredits] = useState(pack.credits);
  const [expiresAfterDays, setExpiresAfterDays] = useState(pack.expires_after_days ?? 0);
  const [description, setDescription] = useState(pack.description ?? '');

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await run(
      () =>
        updateCreditPack(pack.id, {
          name,
          credits,
          expires_after_days: expiresAfterDays > 0 ? expiresAfterDays : null,
          description: description || null,
        }, gymId),
      { success: 'Pack updated', onDone: onClose }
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
          <label className="text-xs font-medium text-zinc-500">Credits</label>
          <input
            type="number"
            min={1}
            className={inputCls}
            value={credits}
            onChange={(e) => setCredits(Number(e.target.value))}
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-zinc-500">Expires after (days, 0 = never)</label>
          <input
            type="number"
            min={0}
            className={inputCls}
            value={expiresAfterDays}
            onChange={(e) => setExpiresAfterDays(Number(e.target.value))}
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-zinc-500">Description</label>
          <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <Button type="submit" variant="primary" size="sm" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
          <Button type="button" variant="danger" size="sm" onClick={() => onDelete(pack.id, pack.name)}>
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

function AddPackCard({ onDone }: { onDone: () => void }) {
  const { run: runCreate, busy: saving } = useAction();
  const gymId = useActiveGymId();
  const [name, setName] = useState('');
  const [credits, setCredits] = useState(10);
  const [expiresAfterDays, setExpiresAfterDays] = useState(90);
  const [description, setDescription] = useState('');

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await runCreate(
      () =>
        createCreditPack({
          name,
          credits,
          expires_after_days: expiresAfterDays > 0 ? expiresAfterDays : null,
          description: description || null,
        }, gymId),
      { success: 'Pack added', onDone }
    );
  }

  return (
    <form onSubmit={handleCreate} className="space-y-3 rounded-[20px] border border-black/[.08] bg-card p-4 dark:border-white/10">
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-500">Pack name</label>
        <input required autoFocus className={inputCls} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-500">Credits</label>
        <input
          type="number"
          min={1}
          className={inputCls}
          value={credits}
          onChange={(e) => setCredits(Number(e.target.value))}
        />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-500">Expires after (days, 0 = never)</label>
        <input
          type="number"
          min={0}
          className={inputCls}
          value={expiresAfterDays}
          onChange={(e) => setExpiresAfterDays(Number(e.target.value))}
        />
      </div>
      <div className="space-y-1">
        <label className="text-xs font-medium text-zinc-500">Description</label>
        <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={saving}>
          {saving ? 'Adding…' : 'Add pack'}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function CreditPackManager({
  initialPacks,
  usage = null,
  canEdit = true,
}: {
  initialPacks: CreditPackRow[];
  usage?: Record<string, { times: number; last: string | null }> | null;
  // Gym admins and the owner only (D3); everyone else sees the packs without Add, Edit or Delete. The database refuses them too (0161).
  canEdit?: boolean;
}) {
  const confirm = useConfirm();
  const { run: runDelete } = useAction();
  const gymId = useActiveGymId();
  const [addingPack, setAddingPack] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  async function handleDelete(id: string, packName: string) {
    const ok = await confirm({
      title: `Delete “${packName}”?`,
      body: 'Members who already received this pack keep the credits they were granted. This only removes it from what you can grant from now on.',
      destructive: true,
    });
    if (!ok) return;
    await runDelete(() => deleteCreditPack(id, gymId), { success: 'Pack deleted', onDone: () => setEditingId(null) });
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setAddingPack(true)}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-5 text-sm font-extrabold text-accent-foreground hover:opacity-90"
          >
            <Plus className="h-4 w-4" strokeWidth={2.6} /> New pack
          </button>
        </div>
      )}

      {canEdit && addingPack && <AddPackCard onDone={() => setAddingPack(false)} />}

      {initialPacks.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No credit packs yet"
          hint="Packs are one-off bundles of credits you can grant to a member: useful for drop-ins who aren't on a recurring membership."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {initialPacks.map((p) =>
            canEdit && editingId === p.id ? (
              <EditPackCard key={p.id} pack={p} onClose={() => setEditingId(null)} onDelete={handleDelete} />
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
                        items={[{ label: 'Delete credit pack', destructive: true, onSelect: () => handleDelete(p.id, p.name) }]}
                      />
                    </div>
                  )}
                </div>
                <p className="mt-3 text-[34px] font-extrabold leading-none text-black dark:text-zinc-50">
                  {p.credits}
                  <span className="ml-1 text-[15px] font-bold text-zinc-500"> credits</span>
                </p>
                <p className="mt-2 text-[13px] text-zinc-600 dark:text-zinc-400">
                  {p.expires_after_days ? `Expires ${p.expires_after_days} days after granting` : 'Never expires'}
                  {p.description ? ` · ${p.description}` : ''}
                </p>
                {usage && (
                <p className="mt-auto pt-3 text-[13px] font-semibold text-zinc-500 dark:text-zinc-400">
                  {usage[p.id]
                    ? `Given ${usage[p.id].times} time${usage[p.id].times === 1 ? '' : 's'}${usage[p.id].last ? `, last on ${new Date(usage[p.id].last!).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}`
                    : 'Not given yet'}
                </p>
                )}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
