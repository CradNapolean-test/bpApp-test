import { describe, expect, it } from 'vitest';
import { lastSender, mergeOverview, needsReply, pickChannelClients, replyNotNeeded, sortOverview, withNoReplyMark } from './inboxOverview';

const row = (client_id: string, last_message_at: string | null, unread_count = 0, extra: Record<string, unknown> = {}) => ({
  client_id,
  last_message_at,
  unread_count,
  ...extra,
});

describe('sortOverview', () => {
  it('puts the newest message first and conversations with no message last', () => {
    const sorted = sortOverview([row('empty', null), row('old', '2026-10-01T10:00:00Z'), row('new', '2026-10-14T10:00:00Z')]);
    expect(sorted.map((r) => r.client_id)).toEqual(['new', 'old', 'empty']);
  });
  it('does not change the list it is given', () => {
    const input = [row('a', '2026-10-01T10:00:00Z'), row('b', '2026-10-02T10:00:00Z')];
    sortOverview(input);
    expect(input.map((r) => r.client_id)).toEqual(['a', 'b']);
  });
});

describe('mergeOverview (R29)', () => {
  it("adds a member's first ever message, which has no live connection yet", () => {
    const onScreen = [row('a', '2026-10-14T10:00:00Z', 1)];
    const fresh = [row('a', '2026-10-14T10:00:00Z', 1), row('newbie', '2026-10-14T11:00:00Z', 1)];
    expect(mergeOverview(onScreen, fresh, null).map((r) => r.client_id)).toEqual(['newbie', 'a']);
  });

  it('keeps a live message the fetch had not seen yet', () => {
    const onScreen = [row('a', '2026-10-14T12:00:00Z', 2, { last_message: 'live' })];
    const fresh = [row('a', '2026-10-14T10:00:00Z', 1, { last_message: 'older' })];
    const [merged] = mergeOverview(onScreen, fresh, null);
    expect(merged).toMatchObject({ last_message: 'live', unread_count: 2 });
  });

  it('takes the server row when it is newer', () => {
    const onScreen = [row('a', '2026-10-14T10:00:00Z', 0, { last_message: 'old' })];
    const fresh = [row('a', '2026-10-14T12:00:00Z', 3, { last_message: 'newer' })];
    expect(mergeOverview(onScreen, fresh, null)[0]).toMatchObject({ last_message: 'newer', unread_count: 3 });
  });

  it('never makes the open conversation unread', () => {
    const onScreen = [row('a', '2026-10-14T10:00:00Z', 0)];
    const fresh = [row('a', '2026-10-14T12:00:00Z', 4)];
    expect(mergeOverview(onScreen, fresh, 'a')[0].unread_count).toBe(0);
    expect(mergeOverview([], fresh, 'a')[0].unread_count).toBe(0);
  });

  it('keeps a conversation read that was just marked read here while the save is still in flight', () => {
    const onScreen = [row('a', '2026-10-14T10:00:00Z', 0)];
    const fresh = [row('a', '2026-10-14T10:00:00Z', 2)];
    expect(mergeOverview(onScreen, fresh, null)[0].unread_count).toBe(0);
  });

  it('keeps the unread count the server reports for an unopened conversation', () => {
    const onScreen = [row('a', '2026-10-14T10:00:00Z', 1)];
    const fresh = [row('a', '2026-10-14T10:00:00Z', 1)];
    expect(mergeOverview(onScreen, fresh, null)[0].unread_count).toBe(1);
  });

  it('drops a conversation the server no longer lists', () => {
    expect(mergeOverview([row('gone', '2026-10-14T10:00:00Z')], [], null)).toEqual([]);
  });
});

describe('pickChannelClients (R29)', () => {
  const many = Array.from({ length: 120 }, (_, i) => row(`c${String(i).padStart(3, '0')}`, new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString()));

  it('subscribes to the 40 most recent conversations at most', () => {
    const picked = pickChannelClients(many, null, 40);
    expect(picked).toHaveLength(40);
    expect(picked).toContain('c119');
    expect(picked).not.toContain('c000');
  });

  it('adds the open conversation even when it is old', () => {
    const picked = pickChannelClients(many, 'c000', 40);
    expect(picked).toHaveLength(41);
    expect(picked).toContain('c000');
  });

  it('ignores conversations with no message', () => {
    expect(pickChannelClients([row('a', null), row('b', '2026-10-14T10:00:00Z')], null)).toEqual(['b']);
  });

  it('gives the same list however the rows are ordered, so a reorder does not reconnect', () => {
    const rows = [row('a', '2026-10-01T10:00:00Z'), row('b', '2026-10-02T10:00:00Z'), row('c', '2026-10-03T10:00:00Z')];
    expect(pickChannelClients(rows, null)).toEqual(pickChannelClients([...rows].reverse(), null));
  });
});

describe('lastSender and needsReply', () => {
  const me = 'coach-1';
  const convo = (last_sender_id: string | null, last_message_at: string | null = '2026-11-05T10:00:00Z') => ({
    client_id: 'member-1',
    last_message_at,
    last_sender_id,
  });

  it('says the member wrote last, and that it needs a reply', () => {
    expect(lastSender(convo('member-1'), me)).toBe('member');
    expect(needsReply(convo('member-1'))).toBe(true);
  });
  it('says the coach wrote last, and that it does not need a reply', () => {
    expect(lastSender(convo(me), me)).toBe('me');
    expect(needsReply(convo(me))).toBe(false);
  });
  it('says someone else in the team wrote last (another coach, a gym-wide broadcast), which does not need a reply', () => {
    expect(lastSender(convo('coach-2'), me)).toBe('team');
    expect(needsReply(convo('coach-2'))).toBe(false);
  });
  it('has no sender and needs no reply when there is no message yet', () => {
    expect(lastSender(convo(null, null), me)).toBeNull();
    expect(needsReply(convo(null, null))).toBe(false);
  });

  // Migration 0182: the newest message of the member or this coach decides, so a colleague's session message after the member's does not
  // take the conversation out of Needs reply (nor does one on its own put it there).
  it('a colleague’s message after the member’s still needs a reply', () => {
    const row = { ...convo('coach-2', '2026-11-05T11:00:00Z'), reply_sender_id: 'member-1', reply_message_at: '2026-11-05T10:00:00Z' };
    expect(lastSender(row, me)).toBe('team');
    expect(needsReply(row)).toBe(true);
    expect(needsReply({ ...row, reply_sender_id: me })).toBe(false);
    expect(needsReply({ ...row, reply_sender_id: null, reply_message_at: null })).toBe(false);
  });

  it('marking it "No reply needed" at the colleague’s message settles the member’s', () => {
    const row = {
      ...convo('coach-2', '2026-11-05T11:00:00Z'),
      reply_sender_id: 'member-1',
      reply_message_at: '2026-11-05T10:00:00Z',
      no_reply_at: '2026-11-05T11:00:00Z',
    };
    expect(replyNotNeeded(row)).toBe(true);
    expect(needsReply(row)).toBe(false);
  });
});

describe('"No reply needed" (MS10)', () => {
  const row = (no_reply_at: string | null, last_message_at = '2026-11-05T10:00:00Z', last_sender_id = 'member-1') => ({
    client_id: 'member-1',
    last_message_at,
    last_sender_id,
    no_reply_at,
    unread_count: 1,
  });

  it('a marked conversation leaves Needs reply', () => {
    expect(needsReply(row('2026-11-05T10:05:00Z'))).toBe(false);
    expect(replyNotNeeded(row('2026-11-05T10:05:00Z'))).toBe(true);
    // Marked at the very moment of the member's message (the stamp is that message's time).
    expect(needsReply(row('2026-11-05T10:00:00Z'))).toBe(false);
  });

  it('comes back when the member writes again', () => {
    expect(needsReply(row('2026-11-05T10:05:00Z', '2026-11-05T11:00:00Z'))).toBe(true);
    expect(replyNotNeeded(row('2026-11-05T10:05:00Z', '2026-11-05T11:00:00Z'))).toBe(false);
  });

  it('an old mark means nothing once the coach has replied', () => {
    expect(replyNotNeeded(row('2026-11-05T10:05:00Z', '2026-11-05T09:00:00Z', 'coach-1'))).toBe(false);
    expect(needsReply(row('2026-11-05T10:05:00Z', '2026-11-05T09:00:00Z', 'coach-1'))).toBe(false);
  });

  it('works on rows from before migration 0160 (no stamp at all)', () => {
    expect(needsReply({ client_id: 'member-1', last_message_at: '2026-11-05T10:00:00Z', last_sender_id: 'member-1' })).toBe(true);
  });

  it('marking shows at once: stamped with the newest message the coach saw (not the device clock), read, and out of Needs reply', () => {
    const marked = withNoReplyMark(row(null), true, '2026-11-05T10:00:00Z');
    expect(marked.no_reply_at).toBe('2026-11-05T10:00:00Z');
    expect(marked.unread_count).toBe(0);
    expect(needsReply(marked)).toBe(false);
    // Without a time given, the row's own newest message is what the coach saw.
    expect(withNoReplyMark(row(null), true).no_reply_at).toBe('2026-11-05T10:00:00Z');
  });

  it('a message that arrived after the one the coach saw still needs a reply, and stays unread', () => {
    // The coach chose "No reply needed" on the 10:00 message; by the time the list updated, the member had written again at 10:01.
    const marked = withNoReplyMark(row(null, '2026-11-05T10:01:00Z'), true, '2026-11-05T10:00:00Z');
    expect(marked.no_reply_at).toBe('2026-11-05T10:00:00Z');
    expect(marked.unread_count).toBe(1);
    expect(needsReply(marked)).toBe(true);
    expect(replyNotNeeded(marked)).toBe(false);
  });

  it('unmarking puts it back under Needs reply and leaves unread as it was', () => {
    const unmarked = withNoReplyMark(row('2026-11-05T10:05:00Z'), false);
    expect(unmarked.no_reply_at).toBeNull();
    expect(unmarked.unread_count).toBe(1);
    expect(needsReply(unmarked)).toBe(true);
  });
});