-- Live review Build 12 (the clean-up), 3 Dec 2026.
--
-- 1. A session's coach note is for coaches only.
-- Before: the note a coach types on a session in the Timetable (CS4) is classes.coach_note. Members read classes (0054, "gym reads
--   classes": their own gym's sessions), and the phone app's timetable reads every column of it, so the note reached members through the
--   API (the app never showed it to them, but anyone signed in as a member could read it).
-- Now: the notes live in a new table, class_coach_notes (class_id, note, updated_at), one row per session that has a note, gone with the
--   session (on delete cascade). Row Level Security is on and its one rule, "gym coaches manage class_coach_notes", lets a coach whose
--   active gym is the session's gym read and write it, the same test as the sessions themselves (0054, "gym coaches manage classes").
--   Members and signed-out callers see nothing. The existing notes are copied over and classes.coach_note is emptied.
--   classes.coach_note itself stays, always empty: removing it, or taking it away from members, would make the released phone app's
--   select('*') on classes fail. A trigger, classes_move_coach_note, moves any note still written there (by the web app from before this
--   build, see "Apply") into class_coach_notes and empties the column again, so a note never sits where members can read it. A later
--   migration can drop the column once no released phone app reads classes with '*' (the next phone build selects its columns by name).
--   The web app reads and writes class_coach_notes (lib/data/classNotes.ts), and reads classes.coach_note only while this table is not
--   there yet.
--
-- 2. A colleague's message in a member's thread is not unread for the member's own coach (Build 8 follow-up).
-- Before: a coach messaging the members booked into a session (message_session_booked, 0178) writes into the threads of colleagues'
--   members too. Unread meant "not sent by me" (0141, 0160), so the member's own coach got it as unread (the header badge, the inbox's
--   "1 new" and Unread), though the message is marked "Another coach" on their screen. It also hid the member's waiting message from
--   Needs reply, which looked only at who wrote the newest message. The same went for a colleague's group broadcast.
-- Now:
--   * coach_unread_total (0141's body) and get_coach_chat_overview's unread_count (0160's body) count only messages the MEMBER wrote,
--     newer than the coach's last read. Every message in a thread is the member's or a coach's (only the member's own coach can write
--     there directly, 0153; colleagues' messages come from the session and broadcast functions), and mark_chat_unread (0099) already
--     goes back to the member's newest message.
--   * get_coach_chat_overview returns two more columns: reply_sender_id and reply_message_at, the newest message written by the member or
--     by the caller (their own coach). Needs reply is worked out from these in the app, so a colleague's message is neither an answer nor
--     a reason to answer. last_message, last_message_at and last_sender_id are unchanged (the list still shows the newest message, marked
--     as another coach's). Adding output columns needs a drop and create, so its execute rights are set again as they were (signed-in
--     users only, 0105). One side effect: after a member moves to a new coach, the old coach's replies are not the new coach's, so a
--     member's last message before the move shows under Needs reply until the new coach answers or marks it "No reply needed".
--   Either order with the deploy works for this part: the app from before this build ignores the two new columns, and this build's app
--   works out Needs reply as before while they are missing.
--
-- 3. A coach's login switched back on is filed under the right gym (Build 4 follow-up).
-- Before: log_staff_login_on (0176) filed every "login_on" under the gym the coach was last removed from. When the owner adds a removed
--   coach to another gym of theirs (Add coach with that coach's address), the record went to the old gym.
-- Now: 0176's body, filed under the coach's active gym when they have one (Add coach now adds the coach first, which gives a coach with no
--   gym this one, and switches the login back on after), else, as before, under the gym they were last removed from (the team list's
--   switch, which the app now allows only from that gym). Who did it is still unknown to the database (the app server's key).
--   Either order with the deploy is safe: the old Add coach switches the login on before adding, so it is filed as before; the new one on
--   the old trigger is filed as before too.
--
-- Apply: AFTER the deploy (either order is safe).
--   Deploy first: until this is applied the new web app finds no class_coach_notes and reads and writes classes.coach_note, as today.
--   Applied, the notes are copied (including any written meanwhile) and the app uses the table from its next request.
--   Applied first: the web app from before this build reads classes.coach_note, now empty, so the Timetable and Run this class show no
--   notes until the deploy (nothing is lost: they are in class_coach_notes). A note typed in that window is moved by the trigger. Saving a
--   session there without touching its note sends an empty note, which the trigger leaves alone, so the copied note is kept.
--
-- Guard: the migration stops before changing anything when a table or column it uses is missing, when classes_move_coach_note already
-- exists with another body, or when coach_unread_total, get_coach_chat_overview or log_staff_login_on is not the expected current one
-- (or this file's, a second run). Bodies are compared with spaces and line breaks squeezed out. If it stops, send the PRE-FLIGHT's results to the developer.
-- Safe to run twice: "if not exists", "create or replace", the rule, trigger and overview function are dropped before they are made, and
-- the copy skips sessions that already have a row.
--
-- PRE-FLIGHT (read-only):
--   select to_regclass('public.class_coach_notes') as notes_table;
-- Expected before: null.
--   select count(*) as sessions,
--          count(*) filter (where nullif(btrim(coach_note), '') is not null) as with_a_note,
--          count(*) filter (where coach_note is not null and nullif(btrim(coach_note), '') is null) as blank_notes
--   from public.classes;
-- Note the three numbers: with_a_note is how many notes move; blank notes (only spaces) are emptied, not moved.
--   select tgname from pg_trigger where tgrelid = 'public.classes'::regclass and not tgisinternal order by 1;
-- Expected before (from the migrations): classes_guard_changes, classes_notify_changes, classes_refuse_delete_with_bookings; no
-- classes_move_coach_note.
--   select p.proname, md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) as body_md5
--   from pg_proc p where p.pronamespace = 'public'::regnamespace
--     and p.proname in ('coach_unread_total', 'get_coach_chat_overview', 'log_staff_login_on') order by 1;
-- Expected before: coach_unread_total 6c16fbada6fe80de82db906120aaf9a9 (0141's body), get_coach_chat_overview
-- 2c3904972ac9cd552d9b88a1c004c04a (0160's body), log_staff_login_on 83f610ed097ec81c60f9bb0dfc9ab3bc (0176's body).
--
-- AFTER (read-only):
--   select (select count(*) from public.class_coach_notes) as notes_moved,
--          (select count(*) from public.classes where coach_note is not null) as notes_left_on_sessions;
-- Expected: notes_moved = the PRE-FLIGHT's with_a_note; notes_left_on_sessions = 0.
--   select c.relrowsecurity as rls_on,
--          (select string_agg(p.policyname || ' ' || p.cmd, ', ') from pg_policies p
--           where p.schemaname = 'public' and p.tablename = 'class_coach_notes') as rules,
--          has_table_privilege('anon', 'public.class_coach_notes', 'select') as signed_out_can_read,
--          has_table_privilege('authenticated', 'public.class_coach_notes', 'select') as signed_in_can_read
--   from pg_class c where c.oid = 'public.class_coach_notes'::regclass;
-- Expected: true, "gym coaches manage class_coach_notes ALL", false, true (the rule then limits it to the gym's coaches).
--   select p.proname, md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) as body_md5, p.prosecdef, p.proconfig,
--          has_function_privilege('authenticated', p.oid, 'execute') as signed_in_can_run
--   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'classes_move_coach_note';
-- Expected: one row, eee7e1d563bff8d46f4bdf4bc2ca3991, true, {search_path=public}, false.
--   (the PRE-FLIGHT's trigger query again)
-- Expected: the three before, and classes_move_coach_note.
--   (the PRE-FLIGHT's coach_unread_total / get_coach_chat_overview / log_staff_login_on query again)
-- Expected after: coach_unread_total 61582325208f7db36513a28ec7485d54, get_coach_chat_overview d3a24a9a81a942505f67edc94034de75,
-- log_staff_login_on ba2e866a209cfaff428edf0c9148da4c (this file's bodies).
--   select has_function_privilege('anon', 'public.coach_unread_total()', 'execute') as anon_total,
--          has_function_privilege('authenticated', 'public.coach_unread_total()', 'execute') as signed_in_total,
--          has_function_privilege('anon', 'public.get_coach_chat_overview()', 'execute') as anon_overview,
--          has_function_privilege('authenticated', 'public.get_coach_chat_overview()', 'execute') as signed_in_overview;
-- Expected: false, true, false, true (as before).
-- Then, signed in as a coach: Classes > Timetable shows the sessions' notes as before, and Messages shows the same conversations; a
-- conversation whose only new message is a colleague's is no longer unread.

do $guard$
declare
  v_md5 text;
  v_name text;
  v_check record;
begin
  -- New function: absent, or already this file's (a second run).
  select md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) into v_md5
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'classes_move_coach_note';
  if v_md5 is not null and v_md5 <> 'eee7e1d563bff8d46f4bdf4bc2ca3991' then
    raise exception 'classes_move_coach_note already exists and is not this file''s (body md5 %), so nothing was changed.', v_md5;
  end if;

  foreach v_name in array array['public.classes', 'public.profiles'] loop
    if to_regclass(v_name) is null then
      raise exception 'table % is missing, so nothing was changed.', v_name;
    end if;
  end loop;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'classes' and column_name = 'coach_note'
  ) then
    raise exception 'column classes.coach_note is missing, so nothing was changed.';
  end if;

  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'my_gym_id') <> 1 then
    raise exception 'my_gym_id is missing or has more than one version, so nothing was changed.';
  end if;

  -- Replaced functions: each must be there once, with its latest migration's body (was) or this file's own (now, a second run).
  for v_check in
    select * from (values
      ('coach_unread_total', '6c16fbada6fe80de82db906120aaf9a9', '61582325208f7db36513a28ec7485d54'),
      ('get_coach_chat_overview', '2c3904972ac9cd552d9b88a1c004c04a', 'd3a24a9a81a942505f67edc94034de75'),
      ('log_staff_login_on', '83f610ed097ec81c60f9bb0dfc9ab3bc', 'ba2e866a209cfaff428edf0c9148da4c')
    ) as t(name, was, now)
  loop
    if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = v_check.name) <> 1 then
      raise exception '% is missing or has more than one version, so nothing was changed.', v_check.name;
    end if;
    select md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) into v_md5
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = v_check.name;
    if v_md5 not in (v_check.was, v_check.now) then
      raise exception '% has changed since this file was written (body md5 %), so nothing was changed.', v_check.name, v_md5;
    end if;
  end loop;

  foreach v_name in array array['public.chat_messages', 'public.chat_threads', 'public.chat_no_reply', 'public.client_profiles', 'public.staff_activity'] loop
    if to_regclass(v_name) is null then
      raise exception 'table % is missing, so nothing was changed.', v_name;
    end if;
  end loop;
end;
$guard$;

-- ---- 1. Session notes: coaches only ---------------------------------------------------------------------------------------------------

create table if not exists public.class_coach_notes (
  class_id uuid primary key references public.classes(id) on delete cascade,
  note text not null check (btrim(note) <> ''),
  updated_at timestamptz not null default now()
);

comment on table public.class_coach_notes is
  'A session''s coach note (the Timetable''s note on a session), readable and writable only by coaches whose active gym is the session''s gym. Moved here from classes.coach_note, which members can read (migration 0182).';

alter table public.class_coach_notes enable row level security;

drop policy if exists "gym coaches manage class_coach_notes" on public.class_coach_notes;
create policy "gym coaches manage class_coach_notes"
  on public.class_coach_notes for all
  to authenticated
  using (exists (select 1 from public.classes c where c.id = class_coach_notes.class_id and c.gym_id = public.my_gym_id()))
  with check (exists (select 1 from public.classes c where c.id = class_coach_notes.class_id and c.gym_id = public.my_gym_id()));

revoke all on table public.class_coach_notes from public, anon, authenticated;
grant select, insert, update, delete on table public.class_coach_notes to authenticated;

-- Any note still written to classes.coach_note goes to class_coach_notes, and the column is emptied again. An empty or blank note leaves
-- the saved one alone (the web app from before this build sends an empty note when a session is saved without one, and it reads notes
-- from the column, where there are none any more). Runs after the row is written, so a new session exists for the note to point at.
create or replace function public.classes_move_coach_note()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if nullif(btrim(new.coach_note), '') is not null then
    insert into class_coach_notes (class_id, note, updated_at)
    values (new.id, btrim(new.coach_note), now())
    on conflict (class_id) do update set note = excluded.note, updated_at = excluded.updated_at;
  end if;
  update classes set coach_note = null where id = new.id;
  return null;
end;
$fn$;

revoke execute on function public.classes_move_coach_note() from public, anon, authenticated;

drop trigger if exists classes_move_coach_note on public.classes;
create trigger classes_move_coach_note
  after insert or update of coach_note on public.classes
  for each row
  when (new.coach_note is not null)
  execute function public.classes_move_coach_note();

-- The notes there today, then the column emptied (the trigger is not run for this: it only runs when a note is set).
insert into public.class_coach_notes (class_id, note)
select c.id, btrim(c.coach_note)
from public.classes c
where nullif(btrim(c.coach_note), '') is not null
on conflict (class_id) do nothing;

update public.classes set coach_note = null where coach_note is not null;

-- ---- 2. Unread and Needs reply: the member's messages, not a colleague's ---------------------------------------------------------------

-- 0141's body, counting only the member's own messages (cm.sender_id = p.id) instead of every message the caller did not send.
create or replace function public.coach_unread_total()
returns bigint
language sql
security definer
set search_path = public
stable
as $$
  select count(*)
  from chat_messages cm
  join profiles p on p.id = cm.client_id and p.coach_id = auth.uid()
  left join chat_threads ct on ct.client_id = p.id
  where cm.sender_id = p.id
    and cm.created_at > coalesce(ct.coach_last_read_at, '-infinity'::timestamptz);
$$;

revoke execute on function public.coach_unread_total() from public, anon;
grant execute on function public.coach_unread_total() to authenticated;

-- 0160's body with the same unread rule as coach_unread_total, and the newest message the member or the caller wrote (rm) for Needs reply.
drop function if exists public.get_coach_chat_overview();

create function public.get_coach_chat_overview()
returns table (
  client_id uuid,
  client_name text,
  last_message text,
  last_message_at timestamptz,
  last_sender_id uuid,
  unread_count bigint,
  no_reply_at timestamptz,
  reply_sender_id uuid,
  reply_message_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
  select
    p.id,
    coalesce(cp.name, p.email),
    lm.preview,
    lm.created_at,
    lm.sender_id,
    coalesce(uc.unread_count, 0),
    nr.marked_at,
    rm.sender_id,
    rm.created_at
  from profiles p
  left join client_profiles cp on cp.client_id = p.id
  left join lateral (
    select
      coalesce(
        text,
        case when audio_path is not null then 'Voice note' when image_path is not null then 'Photo' end
      ) as preview,
      created_at,
      sender_id
    from chat_messages
    where chat_messages.client_id = p.id
    order by created_at desc limit 1
  ) lm on true
  left join lateral (
    select created_at, sender_id
    from chat_messages
    where chat_messages.client_id = p.id
      and chat_messages.sender_id in (p.id, auth.uid())
    order by created_at desc limit 1
  ) rm on true
  left join chat_threads ct on ct.client_id = p.id
  left join chat_no_reply nr on nr.client_id = p.id
  left join lateral (
    select count(*) as unread_count from chat_messages cm
    where cm.client_id = p.id
      and cm.sender_id = p.id
      and cm.created_at > coalesce(ct.coach_last_read_at, '-infinity'::timestamptz)
  ) uc on true
  where p.coach_id = auth.uid()
  order by lm.created_at desc nulls last;
$$;

revoke execute on function public.get_coach_chat_overview() from public, anon;
grant execute on function public.get_coach_chat_overview() to authenticated;

-- ---- 3. A login switched back on, filed under the right gym -----------------------------------------------------------------------------

-- 0176's body, filed under the coach's active gym first. The trigger (after update of deactivated_at on profiles, when it is cleared) is
-- unchanged.
create or replace function public.log_staff_login_on()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_gym uuid;
begin
  v_gym := new.gym_id;
  if v_gym is null then
    select s.gym_id into v_gym
    from staff_activity s
    where s.coach_id = new.id and s.action = 'coach_removed'
    order by s.created_at desc, s.id desc
    limit 1;
  end if;
  insert into staff_activity (gym_id, action, actor_id, coach_id)
  values (v_gym, 'login_on', auth.uid(), new.id);
  return new;
end;
$fn$;

revoke execute on function public.log_staff_login_on() from public, anon, authenticated;

-- The API sees the new table and the overview's new columns straight away.
notify pgrst, 'reload schema';
