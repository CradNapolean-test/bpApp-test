'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Repeat, Trash2 } from 'lucide-react';
import { BottomSheet } from '@/app/_components/BottomSheet';
import { useAction } from '@/app/_components/useAction';
import { useConfirm } from '@/app/_components/ConfirmDialog';
import { useActiveGymId, useCoachGyms } from '@/app/coach/_components/CoachGymsContext';
import { ActiveGymTag } from '@/app/coach/_components/ActiveGymTag';
import { shortGymName } from '@/lib/gymNames';
import { EmptyState } from '@/app/_components/EmptyState';
import { Segmented } from '@/app/_components/ui';
import { composeCommunication, deleteCommunication } from '@/lib/data/communications';
import { deleteMessageTemplate, saveMessageTemplate } from '@/lib/data/messageTemplates';
import { FIRST_NAME_TOKEN, STARTER_MESSAGES } from '@/lib/broadcastMessages';
import { broadcastPreview } from '@/lib/broadcastPreview';
import {
  broadcastConfirmation,
  broadcastReach,
  countsFor,
  formatInZone,
  gymAudienceNote,
  isPastSchedule,
  nowAsWallTime,
  reachLine,
  wallTimeToIso,
  weekdayInZone,
  type AudienceCounts,
} from '@/lib/broadcastSend';
import { AUDIENCE_FILTERS, filterTimingNote, isAudienceFilter, storedTargetLabel, type AudienceFilter } from '@/lib/broadcastAudience';
import { DEFAULT_TIMEZONE } from '@/lib/utils/dates';
import { nextRunLabel } from '@/lib/communicationsSchedule';
import { emailStatusLabel } from '@/lib/emailOutcome';
import { skipSentence, type EmailSkipReason } from '@/lib/emailConfig';
import { useToast } from '@/app/_components/ToastProvider';
import type { ClientGroupWithMembers, MessageTemplateRow, ScheduledCommunicationRow } from '@/lib/data/types';

type Target = 'my_clients' | 'gym' | 'group';
type Channel = 'message' | 'email' | 'both';

const field = 'w-full rounded-xl border border-black/10 bg-transparent px-3.5 py-2.5 text-base dark:border-white/10';

function TemplatesSheet({
  templates,
  currentMessage,
  onUse,
  onClose,
}: {
  templates: MessageTemplateRow[];
  currentMessage: string;
  onUse: (body: string) => void;
  onClose: () => void;
}) {
  const { run, busy } = useAction();
  const confirm = useConfirm();
  const [title, setTitle] = useState('');
  const canSave = currentMessage.trim().length > 0;
  const row = 'rounded-xl border border-black/[.06] p-3 dark:border-white/10';

  return (
    <BottomSheet title="Message templates" onClose={onClose}>
      <div className="space-y-5">
        {canSave && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!title.trim()) return;
              run(() => saveMessageTemplate(title.trim(), currentMessage.trim()), { success: 'Template saved', onDone: () => setTitle('') });
            }}
            className="space-y-2"
          >
            <p className="text-xs font-medium text-zinc-500">Save what you&apos;ve written as a template</p>
            <div className="flex gap-2">
              <input className={field} placeholder="Template name" value={title} onChange={(e) => setTitle(e.target.value)} />
              <button type="submit" disabled={busy || !title.trim()} className="inline-flex h-11 shrink-0 items-center rounded-xl bg-accent px-4 text-sm font-extrabold text-accent-foreground disabled:opacity-50">
                Save
              </button>
            </div>
          </form>
        )}

        <div className="space-y-2">
          <p className="text-xs font-medium text-zinc-500">Your gym&apos;s templates</p>
          {/* The save box only shows once something is written (MS16): "save it above" pointed at nothing. */}
          {templates.length === 0 && (
            <p className="text-sm text-zinc-500">
              {canSave
                ? 'None yet. Save what you have written with the box above, or start from one below.'
                : 'None yet. To save one, write your message first, then open Templates again. Or start from one below.'}
            </p>
          )}
          {templates.map((t) => (
            <div key={t.id} className={row}>
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-bold text-black dark:text-zinc-50">{t.title}</p>
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => onUse(t.body)} className="rounded-full px-2.5 py-1 text-sm font-semibold text-accent hover:bg-accent/10">
                    Use
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${t.title}`}
                    onClick={async () => {
                      if (await confirm({ title: `Delete “${t.title}”?`, destructive: true })) run(() => deleteMessageTemplate(t.id), { success: 'Deleted' });
                    }}
                    className="rounded-lg p-1.5 text-zinc-400 hover:text-danger"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{t.body}</p>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-zinc-500">Starting points</p>
          {STARTER_MESSAGES.map((m) => (
            <div key={m.title} className={row}>
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-bold text-black dark:text-zinc-50">{m.title}</p>
                <button type="button" onClick={() => onUse(m.body)} className="shrink-0 rounded-full px-2.5 py-1 text-sm font-semibold text-accent hover:bg-accent/10">
                  Use
                </button>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-zinc-500">{m.body}</p>
            </div>
          ))}
        </div>
      </div>
    </BottomSheet>
  );
}

export function BroadcastsPane({
  groups,
  communications,
  templates,
  counts,
  timezone,
  emailOff = null,
}: {
  groups: ClientGroupWithMembers[];
  communications: ScheduledCommunicationRow[];
  templates: MessageTemplateRow[];
  counts: AudienceCounts;
  // The gym's own timezone; dates and times are shown and scheduled in it, not in the browser's.
  timezone?: string | null;
  // Why the app cannot send email right now (null when it can).
  emailOff?: EmailSkipReason | null;
}) {
  const { run, busy } = useAction();
  const gymId = useActiveGymId();
  const GYM_TZ = timezone ?? DEFAULT_TIMEZONE;
  const when = (iso: string) => formatInZone(iso, GYM_TZ);
  // Which gym "the whole gym" is, said aloud only to a coach who works in more than one.
  const gyms = useCoachGyms();
  const activeGym = gyms.find((g) => g.isActive);
  const gymLabel = gyms.length > 1 && activeGym ? shortGymName(activeGym.gymName, { siblings: gyms.map((g) => g.gymName) }) : null;
  const confirm = useConfirm();
  const toast = useToast();
  const textRef = useRef<HTMLTextAreaElement>(null);

  const [message, setMessage] = useState('');
  const [target, setTarget] = useState<Target>('my_clients');
  // RO11: narrows "my clients" or "whole gym" to members who match a rule. Only offered when the database can count it (migration 0180).
  const [filterChoice, setFilterChoice] = useState<AudienceFilter | null>(null);
  const [groupId, setGroupId] = useState<string>(groups[0]?.id ?? '');
  const [timing, setTiming] = useState<'now' | 'later'>('now');
  const [scheduleAt, setScheduleAt] = useState('');
  const [repeat, setRepeat] = useState(false);
  const [channel, setChannel] = useState<Channel>('message');
  const [showTemplates, setShowTemplates] = useState(false);

  const filtersOffered = counts.filters != null;
  const filter = filtersOffered && target !== 'group' ? filterChoice : null;
  const groupCount = groups.find((g) => g.id === groupId)?.memberIds.length ?? 0;
  // Who it reaches, channel by channel: a whole-gym message goes only into the coach's own clients' chats (D21). A narrower audience uses the
  // database's count of who matches it now.
  const reach = broadcastReach({ target, channel, counts: countsFor(counts, filter), groupCount });
  const audienceCount = reach.total;
  const scheduleIso = scheduleAt ? wallTimeToIso(scheduleAt, GYM_TZ) : null;
  const weekday = scheduleIso ? weekdayInZone(scheduleIso, GYM_TZ) : null;

  const canSubmit =
    message.trim().length > 0 && (target !== 'group' || groupId) && (timing === 'now' || scheduleAt) && !busy;

  function insertFirstName() {
    const el = textRef.current;
    if (!el) {
      setMessage((m) => `${m}${FIRST_NAME_TOKEN}`);
      return;
    }
    const start = el.selectionStart ?? message.length;
    const end = el.selectionEnd ?? message.length;
    const next = message.slice(0, start) + FIRST_NAME_TOKEN + message.slice(end);
    setMessage(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + FIRST_NAME_TOKEN.length;
      el.setSelectionRange(pos, pos);
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    if (timing === 'later' && isPastSchedule(scheduleAt, GYM_TZ)) {
      toast.error('Choose a time in the future.');
      return;
    }
    // A send-now cannot be recalled, so it always asks: how many people, and by which channel (R25).
    if (timing === 'now') {
      const ok = await confirm(
        broadcastConfirmation({ count: audienceCount, channel, target, groupName: groups.find((g) => g.id === groupId)?.name, gymName: gymLabel, filter })
      );
      if (!ok) return;
    }
    const sendAt = timing === 'now' ? new Date().toISOString() : (scheduleIso as string);
    const isRepeat = timing === 'later' && repeat && !filter;
    await run(
      async () => {
        const res = await composeCommunication({ message: message.trim(), target, filter, groupId, sendAt, channel, repeat: isRepeat ? 'weekly' : 'none', expectedGymId: gymId });
        // The in-app message went; if the email did not (or only partly), say so now instead of leaving the coach thinking it did (CM1).
        if (res.ok && res.emailNotice) toast.error(res.emailNotice);
        return res;
      },
      {
        success: isRepeat
          ? `Repeating every ${weekday}`
          : timing === 'now'
            ? `Sent to ${audienceCount} ${filter ? 'member' : 'client'}${audienceCount === 1 ? '' : 's'}`
            : 'Scheduled',
        onDone: () => {
          setMessage('');
          setRepeat(false);
        },
      }
    );
  }

  async function handleDelete(c: ScheduledCommunicationRow) {
    const series = c.repeat === 'weekly';
    const ok = await confirm({
      title: series ? 'Stop this repeating message?' : 'Delete this broadcast?',
      body: series ? 'Nothing more will be sent. Messages already sent stay in the history.' : undefined,
      destructive: true,
      confirmLabel: series ? 'Stop' : 'Delete',
    });
    if (ok) run(() => deleteCommunication(c.id));
  }

  // A broadcast cancelled because its group was deleted is never sent: it stays in the history, marked, not in the repeating list.
  const series = communications.filter((c) => c.repeat === 'weekly' && c.sent_at == null && !c.cancelled_at);
  const history = communications.filter((c) => !(c.repeat === 'weekly' && c.sent_at == null && !c.cancelled_at));
  const targetLabel = (c: ScheduledCommunicationRow) =>
    storedTargetLabel(c.target_type, c.target_type === 'group' ? (groups.find((g) => g.id === c.target_group_id)?.name ?? c.target_group_name ?? null) : null);
  const channelLabel = useMemo(() => ({ message: 'Message', email: 'Email', both: 'Message and email' }), []);

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="space-y-4 rounded-[20px] border border-black/[.08] bg-card p-4 dark:border-white/10">
        <h2 className="text-base font-extrabold text-black dark:text-zinc-50">
          New broadcast
          <ActiveGymTag />
        </h2>

        <div className="space-y-2">
          <textarea
            ref={textRef}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Write a message to send to your clients, a group or the whole gym…"
            rows={5}
            className={`${field} resize-none`}
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={insertFirstName} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-black/20 px-3.5 text-[13px] font-bold text-black dark:border-white/25 dark:text-zinc-50">
              + First name
            </button>
            <button type="button" onClick={() => setShowTemplates(true)} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-black/20 px-3.5 text-[13px] font-bold text-black dark:border-white/25 dark:text-zinc-50">
              Templates
            </button>
          </div>
          {message.includes(FIRST_NAME_TOKEN) && (
            <p className="text-xs text-zinc-500">“{FIRST_NAME_TOKEN}” becomes each person&apos;s own first name when it is sent.</p>
          )}
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-zinc-500">To</p>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              size="md"
              label="Audience"
              value={target}
              onChange={setTarget}
              options={[
                { value: 'my_clients', label: 'My clients' },
                { value: 'gym', label: 'Whole gym' },
                { value: 'group', label: 'A group', disabled: groups.length === 0 },
              ]}
            />
            {target === 'group' && (
              <select value={groupId} onChange={(e) => setGroupId(e.target.value)} className={`${field} w-auto`}>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.memberIds.length})
                  </option>
                ))}
              </select>
            )}
          </div>
          {/* RO11: the narrower audiences, each with how many it reaches now (the database's count, the same rule the send uses). */}
          {filtersOffered && target !== 'group' && (
            <div className="space-y-1.5 pt-1">
              <label htmlFor="broadcast-filter" className="block text-xs font-medium text-zinc-500">
                Narrow it down
              </label>
              <select
                id="broadcast-filter"
                value={filter ?? ''}
                onChange={(e) => setFilterChoice(isAudienceFilter(e.target.value) ? e.target.value : null)}
                className={`${field} w-auto`}
              >
                <option value="">Everyone</option>
                {AUDIENCE_FILTERS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label} ({broadcastReach({ target, channel, counts: countsFor(counts, f.value), groupCount }).total})
                  </option>
                ))}
              </select>
              {filter && (
                <p className="text-xs text-zinc-500">
                  {AUDIENCE_FILTERS.find((f) => f.value === filter)?.hint} {filterTimingNote(timing === 'later')}
                </p>
              )}
            </div>
          )}
          {target === 'gym' && <p className="text-xs text-zinc-500">{gymAudienceNote(channel)}</p>}
          {/* "A group" is greyed out until there is one (MS15): say where groups are made. */}
          {groups.length === 0 && (
            <p className="text-xs text-zinc-500">
              To send to a group of members, make one first on the{' '}
              <Link href="/coach/clients" className="font-semibold text-accent underline underline-offset-2">
                Clients page
              </Link>
              , under Manage groups in its ⋯ menu.
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-zinc-500">Send as</p>
          <Segmented
              size="md"
            label="Channel"
            value={channel}
            onChange={setChannel}
            options={[
              { value: 'message', label: 'Message' },
              { value: 'email', label: 'Email', disabled: emailOff != null },
              { value: 'both', label: 'Both', disabled: emailOff != null },
            ]}
          />
          {/* While the app cannot send email, Email and Both are greyed out and say why (MS28): an email broadcast used to be held
              without a word, and the coach could think it had gone. */}
          {emailOff && (
            <p className="text-xs text-zinc-500">{skipSentence(emailOff)} Until it is, broadcasts go as in-app messages only.</p>
          )}
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-zinc-500">When</p>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              size="md"
              label="Timing"
              value={timing}
              onChange={(v) => {
                setTiming(v);
                if (v === 'now') setRepeat(false);
              }}
              options={[
                { value: 'now', label: 'Send now' },
                { value: 'later', label: 'Schedule' },
              ]}
            />
            {timing === 'later' && (
              <input
                type="datetime-local"
                value={scheduleAt}
                min={nowAsWallTime(GYM_TZ)}
                onChange={(e) => setScheduleAt(e.target.value)}
                className={`${field} w-auto`}
              />
            )}
          </div>
          {timing === 'later' && scheduleIso && (
            <p className="text-xs text-zinc-500">That is {formatInZone(scheduleIso, GYM_TZ)} at the gym.</p>
          )}
          {timing === 'later' && (
            <p className="text-xs text-zinc-500">
              Messages are sent once a day, not at the minute you choose: this one {nextRunLabel(new Date(), scheduleIso ? new Date(scheduleIso) : undefined)}.
            </p>
          )}
          {/* A narrower audience is sent once (RO11): weekly, the same members would get it week after week. */}
          {timing === 'later' && filter && <p className="text-xs text-zinc-500">A message to a narrower audience is sent once, not every week.</p>}
          {timing === 'later' && !filter && (
            <label className="flex items-center gap-2.5 pt-1 text-sm text-zinc-700 dark:text-zinc-300">
              <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
              {weekday ? `Repeat every ${weekday} at this time` : 'Repeat every week at this time'}
            </label>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-zinc-500">
            {reachLine({ target, channel, reach, repeat: timing === 'later' && repeat && !filter, gymName: gymLabel, filter, scheduled: timing === 'later' })}
          </p>
          <button type="submit" disabled={!canSubmit} className="inline-flex h-11 items-center rounded-xl bg-accent px-5 text-sm font-extrabold text-accent-foreground disabled:opacity-50">
            {timing === 'now' ? 'Send now' : repeat && !filter ? 'Start repeating' : 'Schedule'}
          </button>
        </div>
      </form>

      {series.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-extrabold text-black dark:text-zinc-50">Repeating</h3>
          {series.map((c) => (
            <div key={c.id} className="flex items-start justify-between gap-3 rounded-2xl border border-accent/30 bg-accent-soft p-3.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-zinc-900 dark:text-zinc-100">{c.message}</p>
                <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-accent">
                  <Repeat className="h-3 w-3" /> Every {new Date(c.send_at).toLocaleDateString('en-GB', { weekday: 'long' })} · next {when(c.send_at)}
                </p>
                <p className="text-xs text-zinc-500">
                  {targetLabel(c)} · {channelLabel[c.channel]}
                </p>
              </div>
              <button onClick={() => handleDelete(c)} className="shrink-0 rounded-full px-3 py-1 text-xs font-bold text-danger hover:bg-danger/10">
                Stop
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <h3 className="text-base font-extrabold text-black dark:text-zinc-50">Scheduled &amp; sent</h3>
        {history.length === 0 && <EmptyState compact title="No broadcasts yet." />}
        {history.map((c) => {
          const isSent = c.sent_at != null;
          const isCancelled = !isSent && c.cancelled_at != null;
          const showsEmail = c.channel === 'email' || c.channel === 'both';
          return (
            <div key={c.id} className="flex items-start justify-between gap-3 rounded-[20px] border border-black/[.08] bg-card p-3.5 text-sm dark:border-white/10">
              <div className="min-w-0 flex-1">
                {/* Blank lines left out of the preview (MS14), so its 3 lines show the message. */}
                <p className="line-clamp-3 whitespace-pre-wrap text-zinc-900 dark:text-zinc-100">{broadcastPreview(c.message)}</p>
                <p className="mt-1 text-xs text-zinc-500">
                  {targetLabel(c)} · {channelLabel[c.channel]} ·{' '}
                  {isCancelled ? 'Cancelled (its group was deleted)' : `${isSent ? 'Sent' : 'Scheduled for'} ${when(isSent ? (c.sent_at as string) : c.send_at)}`}
                  {c.series_id && ' · weekly'}
                  {showsEmail && isSent && <span className={c.email_sent_at && !c.email_failed_count ? ' text-accent' : c.email_error || c.email_failed_count ? ' text-warning' : ''}>{` · ${emailStatusLabel(c)}`}</span>}
                </p>
              </div>
              {!isSent && (
                <button onClick={() => handleDelete(c)} aria-label="Delete broadcast" className="shrink-0 rounded-lg p-2 text-zinc-400 hover:bg-black/5 hover:text-danger dark:hover:bg-white/5">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {showTemplates && (
        <TemplatesSheet
          templates={templates}
          currentMessage={message}
          onUse={(body) => {
            setMessage(body);
            setShowTemplates(false);
          }}
          onClose={() => setShowTemplates(false)}
        />
      )}
    </div>
  );
}
