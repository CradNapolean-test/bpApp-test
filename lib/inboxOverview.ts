// Pure helpers for the coach inbox's conversation list (useCoachMessages): ordering, merging a fresh copy from the server into what the
// screen already shows, and choosing which conversations get a live connection.

export interface OverviewRowLike {
  client_id: string;
  last_message_at: string | null;
  unread_count: number;
}

const time = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);

// Newest message first; conversations with no message last (stable for equal times).
export function sortOverview<T extends OverviewRowLike>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (!a.last_message_at && !b.last_message_at) return 0;
    if (!a.last_message_at) return 1;
    if (!b.last_message_at) return -1;
    return time(b.last_message_at) - time(a.last_message_at);
  });
}

// Merges a fresh copy of the list from the server into the list on screen (the screen's copy has been moved on by live messages
// and by marking things read). New conversations appear, in particular a member's FIRST ever message, which has no live
// connection yet. Rules, per conversation:
//   * the server has no such conversation -> it is dropped;
//   * the screen has a NEWER message than the server's copy (a live message the fetch has not seen) -> the screen's row is kept;
//   * the conversation is open on screen -> unread stays 0 (the chat marks it read as it is viewed);
//   * the same message, but the screen already shows it read (the save is still in flight) -> unread stays 0;
//   * otherwise -> the server's row.
export function mergeOverview<T extends OverviewRowLike>(onScreen: T[], fresh: T[], openClientId: string | null): T[] {
  const byId = new Map(onScreen.map((row) => [row.client_id, row]));
  const merged = fresh.map((serverRow) => {
    const screenRow = byId.get(serverRow.client_id);
    const isOpen = serverRow.client_id === openClientId;
    if (!screenRow) return isOpen ? { ...serverRow, unread_count: 0 } : serverRow;
    const screenTime = time(screenRow.last_message_at);
    const serverTime = time(serverRow.last_message_at);
    if (screenTime > serverTime) return isOpen ? { ...screenRow, unread_count: 0 } : screenRow;
    if (isOpen) return { ...serverRow, unread_count: 0 };
    if (screenTime === serverTime && screenRow.unread_count === 0) return { ...serverRow, unread_count: 0 };
    return serverRow;
  });
  return sortOverview(merged);
}

// Who wrote the newest message in a conversation, as the coach's list shows it: the member, the coach looking at the list, or someone
// else in the team (a group broadcast from another coach, or a whole-gym one sent before D21 kept those to the sender's own members'
// chats, migration 0160). Null when there is no message.
export type LastSender = 'member' | 'me' | 'team' | null;

export function lastSender(row: { client_id: string; last_message_at: string | null; last_sender_id: string | null }, me: string): LastSender {
  if (!row.last_message_at || !row.last_sender_id) return null;
  if (row.last_sender_id === row.client_id) return 'member';
  if (row.last_sender_id === me) return 'me';
  return 'team';
}

type ReplyRow = {
  client_id: string;
  last_message_at: string | null;
  last_sender_id: string | null;
  no_reply_at?: string | null;
  // The newest message the member or this coach wrote (migration 0182): a colleague's message in the thread (a session message, a group
  // broadcast) is neither an answer nor something to answer. Missing before 0182, when the newest message of all is used.
  reply_sender_id?: string | null;
  reply_message_at?: string | null;
};

function lastExchange(row: ReplyRow): { at: string | null; sender: string | null } {
  if (row.reply_message_at !== undefined) return { at: row.reply_message_at, sender: row.reply_sender_id ?? null };
  return { at: row.last_message_at, sender: row.last_sender_id };
}

// The coach marked the conversation "No reply needed" (MS10) and the member has not written since: the member's newest message is no
// newer than the mark.
export function replyNotNeeded(row: ReplyRow): boolean {
  const { at, sender } = lastExchange(row);
  if (!row.no_reply_at || at == null || sender !== row.client_id) return false;
  return time(at) <= time(row.no_reply_at);
}

// The member wrote last (of the member and their coach), so the ball is in the coach's court. Opening the thread does not change this
// (unread does); replying does, and so does marking it "No reply needed", until the member writes again.
export function needsReply(row: ReplyRow): boolean {
  const { at, sender } = lastExchange(row);
  return at != null && sender === row.client_id && !replyNotNeeded(row);
}

// The conversation as it shows straight after the coach marks it (or unmarks it), as the database stores it (set_chat_no_reply): the
// stamp is the newest message the coach saw (`seenAt`, the row's own newest message when they chose it), not the device clock, and
// marking it also marks it read up to that message. A message newer than that (one that arrived meanwhile) still needs a reply and
// stays unread.
export function withNoReplyMark<T extends OverviewRowLike & ReplyRow>(row: T, noReply: boolean, seenAt: string | null = row.last_message_at): T {
  if (!noReply) return { ...row, no_reply_at: null };
  if (!seenAt) return row;
  const newer = row.last_message_at != null && time(row.last_message_at) > time(seenAt);
  return { ...row, no_reply_at: seenAt, unread_count: newer ? row.unread_count : 0 };
}

// Which conversations get a live connection: the most recent ones that have a message, plus the open one. Supabase limits how many
// channels one connection can hold (about 100), so a coach with hundreds of conversations cannot have one for each; the list is
// refetched on a timer and on focus for the rest. Returned sorted, so the same set always gives the same list.
export function pickChannelClients<T extends OverviewRowLike>(rows: T[], openClientId: string | null, limit = 40): string[] {
  const recent = sortOverview(rows.filter((row) => row.last_message_at != null))
    .slice(0, limit)
    .map((row) => row.client_id);
  const ids = new Set(recent);
  if (openClientId) ids.add(openClientId);
  return [...ids].sort();
}
