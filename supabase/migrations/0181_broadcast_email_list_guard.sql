-- Broadcasts: a coach writing the table directly can only write their own broadcasts and never a narrower audience's email list, and a
-- group broadcast only reaches its own gym's group (live review Build 10, the coordinator's review of 0180 and the review of this file;
-- 2 Dec 2026). 0180 is already applied on live and is not changed.
--
-- Before:
--   * 0180 added scheduled_communications.email_recipients (who a narrower audience's email went to, kept when it was sent) and said only
--     create_communication and send_due_communications write it. That was not enforced: the table's own rule (0054, "gym coaches manage
--     scheduled_communications", for all, gym_id = my_gym_id()) lets any coach at the gym insert or update rows directly. A coach could
--     write a row already marked sent, by email, with email_recipients set to any profile ids, and the send-communications job would
--     email them. (The job that reads the list is not live yet: it ships with this build.)
--   * The same rule never tied a row to the coach writing it (there since 0054). A coach could write a row with another coach's coach_id,
--     due now, to "my clients": the scheduled send then posts it into that other coach's members' chats AS that coach (sender_id is the
--     row's coach_id), at any of their gyms, and emails them with that coach as the reply-to. A coach could also edit a colleague's
--     scheduled broadcast, which then goes out under the colleague's name.
--   * communication_recipients' group audience (0097, unchanged since) never checked that the group is the broadcast's gym's. A row written
--     straight into the table could name another gym's group, and the scheduled send would message its members.
--
-- Now:
--   1. scheduled_communications_write_guard(), a trigger before insert or update on scheduled_communications. For a signed-in (or
--      signed-out) caller writing the table directly:
--        - a new row must be their own (coach_id = the caller: "A broadcast is written by the coach who sends it");
--        - they can change only their own rows (old coach_id = the caller: "Only the coach who wrote a broadcast can change it"), and
--          never its coach ("A broadcast keeps the coach who wrote it");
--        - they cannot set email_recipients on a new row or change it on an existing one ("is written by the send functions only").
--      Deleting is unchanged (any coach at the gym may still delete an unsent broadcast, as Broadcasts lets them today).
--      create_communication and send_due_communications are security definer: they run as their owner, not as the signed-in role, so
--      they write as before; so does the client_groups_cancel_broadcasts trigger. The app's only direct write is recording the email
--      outcome of a send-now on the coach's own new row (lib/emailRecord.ts), which these rules allow; the service-role job is not
--      limited. The trigger function is security INVOKER on purpose: it must see who is really writing (current_user, auth.uid()).
--   2. communication_recipients: 0180's body, with one more condition on the group audience: the group must belong to the broadcast's
--      gym (client_groups.gym_id = p_gym). create_communication already refuses another gym's group, so nothing a coach could send
--      through the app changes; only a row written straight into the table with another gym's group now reaches nobody. Who is IN a
--      group is unchanged (a coach in two gyms may still have added their own member from the other gym, as decided in Build 1).
--   The send-communications job also keeps, from a kept list, only members in that audience's scope (its own members for "my members",
--   the broadcast's gym's members for "the whole gym"), as a second line of defence (app/api/cron/send-communications/route.ts).
--
-- Corrections to 0180's comments (0180 is not edited, as it is applied):
--   * The email_recipients column comment ("Written only by create_communication and send_due_communications") is true from this file
--     on, enforced by the trigger above.
--   * Part 6 of 0180's header and member_push_tokens' comment say signing out (on the phone, or everywhere from the web) ends the
--     session so the phone is no longer sent to. That holds for a sign-out that reaches the server. A phone signed out while OFFLINE
--     only forgets its session on the phone: the session stays in auth.sessions, so member_push_tokens still returns that phone. The
--     phone app now remembers that removal and finishes it the next time it is opened online (apps/mobile/src/lib/pushDevice.ts, through
--     app/api/phone/forget-push, which needs the phone's token AND the session it was registered under; the phone build needs
--     EXPO_PUBLIC_WEB_URL for it). Until then that phone can still get the member's notifications (a coach's message, feedback or
--     cancellation reason shows only "open the app"). This needs nothing in the database.
--
-- Apply: BEFORE the deploy. Applied first, no coach-written list can exist by the time the job that reads it goes live. (Deployed first,
-- the job still only emails members in the audience's scope, but a coach could aim a narrower broadcast's email at any member of their
-- gym until this is applied.) The live app writes email_recipients only through the two functions, so nothing it does is refused.
--
-- Guard: the migration stops before changing anything when communication_recipients is missing or is not 0180's body (or this file's,
-- a second run), when it has more than one version, when a table or column it uses is missing, or when the trigger function already
-- exists with another body. Bodies are compared with spaces and line breaks squeezed out. Safe to run twice: "create or replace", the
-- trigger is dropped before it is created, and the grants are the same.
--
-- PRE-FLIGHT (read-only):
--   select p.proname, md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) as body_md5
--   from pg_proc p where p.pronamespace = 'public'::regnamespace
--     and p.proname in ('communication_recipients', 'scheduled_communications_write_guard') order by 1;
-- Expected before: one row, communication_recipients cdf03447a1c0a05a74f071e205843cfd (0180's body).
--   select tgname from pg_trigger where tgrelid = 'public.scheduled_communications'::regclass and not tgisinternal order by 1;
-- Expected before: one row, scheduled_communications_prepare.
--   select count(*) as broadcasts,
--          count(*) filter (where sent_at is null and cancelled_at is null) as scheduled_not_sent,
--          count(*) filter (where email_recipients is not null) as with_a_kept_list
--   from public.scheduled_communications;
-- Expected (2 Dec 2026): 1, 0, 0. with_a_kept_list MUST be 0: the live app cannot make a narrower audience, so a kept list there was
-- written straight into the table. If it is not 0, do not apply or deploy: send the rows to the developer.
--   select count(*) as unsent_rows_whose_coach_is_not_at_their_gym
--   from public.scheduled_communications sc
--   where sc.sent_at is null and sc.cancelled_at is null
--     and not exists (select 1 from public.coach_gym_memberships m where m.coach_id = sc.coach_id and m.gym_id = sc.gym_id);
-- Expected: 0 (each broadcast still to go is its coach's at a gym they work at; if not, send the rows to the developer).
--   select count(*) as group_rows_naming_another_gyms_group
--   from public.scheduled_communications sc join public.client_groups g on g.id = sc.target_group_id
--   where sc.target_type = 'group' and g.gym_id <> sc.gym_id;
-- Expected: 0 (if not, send the rows to the developer: those broadcasts would reach nobody from now on).
--   select count(*) as push_devices from public.push_devices;
-- Expected (2 Dec 2026): 0.
--
-- AFTER (read-only):
--   (the PRE-FLIGHT's first query again)
-- Expected after (this file's bodies, the "now" values in the guard below):
--   communication_recipients ab8d8f5cbfa32f6f648e8a91def6a2b1
--   scheduled_communications_write_guard 8ab53a360ea82b9e5b2b560a2d3b4bbc
--   select p.proname, p.prosecdef, p.proconfig from pg_proc p
--   where p.pronamespace = 'public'::regnamespace and p.proname in ('communication_recipients', 'scheduled_communications_write_guard')
--   order by 1;
-- Expected: communication_recipients true {search_path=public}; scheduled_communications_write_guard false {search_path=public}.
--   select f, has_function_privilege('authenticated', f, 'execute') as signed_in, has_function_privilege('anon', f, 'execute') as anyone,
--          has_function_privilege('service_role', f, 'execute') as server
--   from unnest(array['public.communication_recipients(uuid, uuid, text, uuid)', 'public.scheduled_communications_write_guard()']) as f;
-- Expected: false / false on both; server true for communication_recipients (the send-communications job calls it).
--   (the PRE-FLIGHT's pg_trigger query again)
-- Expected after: two rows, scheduled_communications_write_guard and scheduled_communications_prepare.
--   (the PRE-FLIGHT's counts again)
-- Expected after: exactly the same numbers (this file writes no broadcast).
--
-- Write checks (test accounts, on a sandbox, not the live project): as a coach, through the API, insert a scheduled_communications row
-- with email_recipients set -> refused "email_recipients is written by the send functions only"; insert one with another coach's coach_id
-- -> refused "A broadcast is written by the coach who sends it"; update a colleague's unsent row -> refused "Only the coach who wrote a
-- broadcast can change it"; update your own row's coach_id -> refused "A broadcast keeps the coach who wrote it"; update your own unsent
-- row's message -> allowed (as before); delete a colleague's unsent row -> allowed (as before). As the coach, Broadcasts > a narrower audience > Email > Send
-- now -> sent, and the row's email_recipients holds who it reached. A row inserted directly with target 'group' and another gym's group,
-- due now: the send-communications job marks it sent and messages nobody.
--
-- REVERSE: drop trigger if exists scheduled_communications_write_guard on public.scheduled_communications;
--   drop function if exists public.scheduled_communications_write_guard();
--   then run 0180's communication_recipients again (from its "create or replace function" line to its closing delimiter; same
--   arguments and return type, so no drop is needed).
--
-- No temporary tables.

do $guard$
declare
  v_md5 text;
  v_check record;
  v_name text;
begin
  -- New function: absent, or already this file's (a second run).
  v_md5 := null;
  select md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) into v_md5
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'scheduled_communications_write_guard';
  if v_md5 is not null and v_md5 <> '8ab53a360ea82b9e5b2b560a2d3b4bbc' then
    raise exception 'scheduled_communications_write_guard already exists and is not this file''s (body md5 %), so nothing was changed.', v_md5;
  end if;

  -- Replaced function: must be there, with 0180's body (was) or this file's own (now, a second run).
  for v_check in
    select * from (values
      ('communication_recipients', 'cdf03447a1c0a05a74f071e205843cfd', 'ab8d8f5cbfa32f6f648e8a91def6a2b1')
    ) as t(name, was, now)
  loop
    v_md5 := null;
    select md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) into v_md5
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = v_check.name;
    if v_md5 is null then
      raise exception 'function % is missing, so nothing was changed.', v_check.name;
    end if;
    if v_md5 not in (v_check.was, v_check.now) then
      raise exception '% has changed since this file was written (body md5 %), so nothing was changed.', v_check.name, v_md5;
    end if;
  end loop;

  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'communication_recipients') <> 1 then
    raise exception 'communication_recipients has more than one version, so nothing was changed.';
  end if;

  foreach v_name in array array['public.scheduled_communications', 'public.client_groups', 'public.client_group_members', 'public.profiles'] loop
    if to_regclass(v_name) is null then
      raise exception 'table % is missing, so nothing was changed.', v_name;
    end if;
  end loop;

  for v_check in
    select * from (values
      ('scheduled_communications', 'email_recipients'), ('scheduled_communications', 'gym_id'), ('client_groups', 'gym_id')
    ) as t(tbl, col)
  loop
    if not exists (select 1 from information_schema.columns c
                   where c.table_schema = 'public' and c.table_name = v_check.tbl and c.column_name = v_check.col) then
      raise exception 'column %.% is missing, so nothing was changed.', v_check.tbl, v_check.col;
    end if;
  end loop;
end
$guard$;

-- ---- 1. direct writes: your own broadcasts only, and never the kept email list ---------------------------------------------------------

-- Security INVOKER: current_user is whoever is really writing. A coach writing the table directly is "authenticated"; inside
-- create_communication and send_due_communications (security definer) it is the functions' owner; the job is the service role.
create or replace function public.scheduled_communications_write_guard()
returns trigger
language plpgsql
security invoker
set search_path = public
as $fn$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.coach_id is distinct from auth.uid() then
        raise exception 'A broadcast is written by the coach who sends it';
      end if;
      if new.email_recipients is not null then
        raise exception 'email_recipients is written by the send functions only';
      end if;
    elsif tg_op = 'UPDATE' then
      if old.coach_id is distinct from auth.uid() then
        raise exception 'Only the coach who wrote a broadcast can change it';
      end if;
      if new.coach_id is distinct from old.coach_id then
        raise exception 'A broadcast keeps the coach who wrote it';
      end if;
      if new.email_recipients is distinct from old.email_recipients then
        raise exception 'email_recipients is written by the send functions only';
      end if;
    end if;
  end if;
  return new;
end;
$fn$;

revoke execute on function public.scheduled_communications_write_guard() from public, anon, authenticated;

drop trigger if exists scheduled_communications_write_guard on public.scheduled_communications;
create trigger scheduled_communications_write_guard
  before insert or update on public.scheduled_communications
  for each row execute function public.scheduled_communications_write_guard();

-- ---- 2. a group broadcast reaches only its own gym's group ------------------------------------------------------------------------------

-- 0180's function; the group audience also needs the group to be the broadcast's gym's. Everything else is unchanged.
create or replace function public.communication_recipients(p_gym uuid, p_coach uuid, p_target text, p_group uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $fn$
  select c.id
  from profiles c
  where c.role = 'client'
    and (
      (p_target = 'my_clients' and c.coach_id = p_coach)
      or (
        p_target in ('gym', 'all_clients')
        and p_gym is not null
        and public.client_gym_id(c.id) = p_gym
      )
      or (
        p_target = 'group'
        -- 0181: the group must be one of the broadcast's gym's groups (a row written straight into the table could name another gym's).
        and exists (select 1 from client_groups g where g.id = p_group and g.gym_id = p_gym)
        and exists (select 1 from client_group_members m where m.group_id = p_group and m.client_id = c.id)
      )
      -- RO11: the coach's own members ('my_clients' above), narrowed to those who match when it is sent.
      or (
        p_target in ('my_plan_ended', 'my_plan_ending', 'my_not_booked')
        and c.coach_id = p_coach
        and public.broadcast_audience_match(c.id, substr(p_target, 4))
      )
      -- RO11: the gym's members ('gym' above), narrowed the same way.
      or (
        p_target in ('gym_plan_ended', 'gym_plan_ending', 'gym_not_booked')
        and p_gym is not null
        and public.client_gym_id(c.id) = p_gym
        and public.broadcast_audience_match(c.id, substr(p_target, 5))
      )
    );
$fn$;

revoke all on function public.communication_recipients(uuid, uuid, text, uuid) from public, anon, authenticated;
