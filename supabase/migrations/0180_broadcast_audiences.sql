-- Broadcast audiences, and phone notifications only to signed-in phones (live review Build 10: RO11, SE21; 2 Dec 2026).
--
-- Before: a broadcast went to the coach's own members ('my_clients'), the whole gym ('gym') or a group. There was no way to reach only the
-- members whose plan has just ended, whose plan is about to end, or who have stopped booking (RO11).
--
-- New: three narrower audiences, each for "my members" or for "the whole gym", so six new target_type values:
--   my_plan_ended,  gym_plan_ended   members with no current plan whose last plan ended in the last 30 days (today - 30 to today)
--   my_plan_ending, gym_plan_ending  members on a current plan with a last day (scheduled_end) from today to today + 14
--   my_not_booked,  gym_not_booked   members who can book (a current plan, already started, that gives weekly credits, or a credit balance
--                                    above 0) with no session booked or waitlisted dated from 14 days ago onwards (so a member with a
--                                    session booked for next week is not "not booked")
-- "Today" is the member's own gym's calendar day (public.local_date, 0129). These are the same rules the owner's Overview uses for "left in
-- the last 30 days" and "ending soon" (owner_gym_stats, 0142 / 0166).
--
-- Who may send what is unchanged: a narrower audience only ever picks from people the coach could already reach.
--   my_*  : the coach's own members (coach_id = the coach), exactly the 'my_clients' audience, any coach.
--   gym_* : the members of the coach's active gym, exactly the 'gym' audience, which any coach at the gym may send today (create_communication
--           has only ever checked "a coach with an active gym", gym admin or not). As for 'gym' (D21, 0160), the in-app message only goes into
--           the sender's own members' chats; the email goes to everyone in the audience.
-- Members can never send or count: create_communication and the new broadcast_audience_counts refuse a caller with no coach gym
-- (my_gym_id() is null for a member), and the two helpers below are not callable by anyone signed in.
--
-- Worked out by the database when it is sent: a one-off "send now" picks the audience at that moment (create_communication), and a
-- scheduled or weekly one picks it again each time it goes out (send_due_communications, and the email pass in the send-communications job,
-- which calls communication_recipients with the row's target). The counts the app shows come from the same function (communication_recipients),
-- so the count and the send use one rule. A scheduled broadcast reaches whoever matches when it goes out, and the app says so.
--
-- Functions:
--   1. broadcast_audience_match(member, filter) -> boolean: the three rules above for one member. Internal (security definer, nobody
--      signed in can call it).
--   2. communication_recipients: 0130's body plus the six targets (each one 0130's 'my_clients' or 'gym' test AND broadcast_audience_match).
--      The three existing targets are unchanged. Still not callable by anyone signed in.
--   3. create_communication: 0160's body with the six targets added to the accepted list and to D21's whole-gym test. The caller checks
--      ("Only a coach can send broadcasts", "Write a message first", the channel, group and repeat checks) are exactly as they were. Two
--      additions for the new targets only: a narrower audience cannot repeat weekly ("A message to a narrower audience is sent once"; the
--      same members would get it week after week), and when one is sent now with email, who it reached is kept in email_recipients.
--   4. send_due_communications: 0160's body with the three gym_* targets added to D21's whole-gym test, and, for a narrower audience sent
--      by email, who it reached kept in email_recipients. Nothing else changes.
--   New column scheduled_communications.email_recipients uuid[] (null for every other broadcast): the send-communications job emails a
--   narrower audience's kept list, so its email, and an email retry on a later day, reach the people the message reached, not whoever
--   matches on the day of the retry.
--   5. broadcast_audience_counts() -> jsonb, for the Broadcasts screen: for each of plan_ended, plan_ending, not_booked, how many members the
--      'my_' target reaches (mine), how many the 'gym_' target reaches (gym), and how many of those are the caller's own (gymOwn: the in-app
--      part of a whole-gym send). Same caller check as create_communication. Signed-in users only; it writes nothing.
--   The check on scheduled_communications.target_type takes the six new values (the four old ones stay).
--
-- Phones (SE21). The web server now sends members' notifications to their phones too, reading push_devices with the service-role key
-- (0113 only took rights away from anon and signed-in users) and deleting tokens Expo reports dead. A phone row stays when its member
-- signs out while offline, or signs out everywhere from the web, so a phone's notifications would carry on after its member left it:
--   6. push_devices.session_id: the sign-in session the phone registered under. register_push_device (0113's body, checks unchanged)
--      keeps it (the session_id in the caller's access token) and moves it on when the phone registers again (the app does at each start
--      with push on). member_push_tokens(member) -> the member's tokens whose session still exists in auth.sessions: signing out (on the
--      phone, or everywhere from the web) ends the session, and that phone is no longer sent to. Server only (security definer, nobody
--      signed in can call it). A phone registered before this file has no session and is not sent to until it registers again.
--
-- Apply: BEFORE the deploy (either order is safe, but applied first, the new audiences are offered and phones are sent to the moment the
-- new app is live).
-- Applied first: the live app never sends a new target, doesn't call broadcast_audience_counts or member_push_tokens, and doesn't read
-- email_recipients; every broadcast and push goes as before. The released phone app registers as before (now with its session).
-- Deployed first: the app asks for broadcast_audience_counts, finds it missing, and offers only the three audiences of today; it asks
-- for member_push_tokens, finds it missing, and sends to no phone (browsers as before); the email pass reads as before.
--
-- Guard: the migration stops before changing anything when a function it replaces is missing or has changed since this file was written
-- ("... has changed since this file was written"), when a function it creates already exists with another body, when a table or column it
-- uses is missing, when this database role cannot read auth.sessions, or when scheduled_communications has another check on target_type
-- than the two this file knows. Bodies are compared
-- with spaces and line breaks squeezed out. A second run finds this file's own bodies and passes. Safe to run twice: everything is
-- "create or replace" with the same bodies, the check is dropped and added again, and the grants are the same.
--
-- PRE-FLIGHT (read-only):
--   select p.proname, md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) as body_md5
--   from pg_proc p where p.pronamespace = 'public'::regnamespace
--     and p.proname in ('communication_recipients', 'create_communication', 'send_due_communications', 'broadcast_audience_match',
--                       'broadcast_audience_counts', 'register_push_device', 'member_push_tokens')
--   order by 1;
-- Expected before (four rows: 0130's, 0160's and 0113's bodies, the "was" values in the guard below):
--   communication_recipients 8535131fa18b4a5756f886ef45dbd6b4
--   create_communication e428390440a2329b9fc8d28635bdc974
--   register_push_device 609a57c198095925a2f4778f7b442611
--   send_due_communications b1e2515386a5649c8db9cd57c7daefb8
--   select conname, pg_get_constraintdef(oid) from pg_constraint
--   where conrelid = 'public.scheduled_communications'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%target_type%'
--   order by 1;
-- Expected before: two rows,
--   scheduled_communications_target_group_check  CHECK (((target_type = 'group'::text) OR (target_group_id IS NULL)))
--   scheduled_communications_target_type_check   CHECK ((target_type = ANY (ARRAY['group'::text, 'all_clients'::text, 'my_clients'::text,
--                                                'gym'::text])))
--   select count(*) as broadcasts,
--          count(*) filter (where sent_at is null and cancelled_at is null) as scheduled_not_sent,
--          count(*) filter (where sent_at is null and cancelled_at is null and repeat = 'weekly') as repeating
--   from public.scheduled_communications;
--   select target_type, count(*) from public.scheduled_communications group by 1 order by 1;
-- Note the numbers (this file writes no broadcast). No row has a new target type yet.
--   select count(*) as push_devices, count(distinct client_id) as members_with_a_phone from public.push_devices;
--   select has_table_privilege('service_role', 'public.push_devices', 'select') as server_reads,
--          has_table_privilege('service_role', 'public.push_devices', 'delete') as server_deletes,
--          has_table_privilege('authenticated', 'public.push_devices', 'insert') as signed_in_inserts,
--          has_table_privilege('auth.sessions', 'select') as can_read_sessions;
-- Expected: note the counts (0 until a phone build with push is in members' hands); true, true, false, true. If can_read_sessions is
-- false, the guard stops the file: send the result to the developer.
--   select column_name from information_schema.columns
--   where table_schema = 'public' and ((table_name = 'push_devices' and column_name = 'session_id')
--      or (table_name = 'scheduled_communications' and column_name = 'email_recipients'));
-- Expected before: no rows.
--
-- AFTER (read-only):
--   (the PRE-FLIGHT's first query again)
-- Expected after (seven rows: this file's bodies, the "now" values in the guard below):
--   broadcast_audience_counts 22bd2d7c96882ec2aab3c075c46da731
--   broadcast_audience_match 6492b63aa29f897747beab4fbe7091f9
--   communication_recipients cdf03447a1c0a05a74f071e205843cfd
--   create_communication a05e037649969f8f6c495255c36552f7
--   member_push_tokens c01790b07072e4fcaf478de000ebe725
--   register_push_device 48a57184ba2086b760b245c5712db337
--   send_due_communications 4e0baddb26336b421395e9ba390f8fe1
--   select f, has_function_privilege('authenticated', f, 'execute') as signed_in, has_function_privilege('anon', f, 'execute') as anyone,
--          has_function_privilege('service_role', f, 'execute') as server
--   from unnest(array['public.broadcast_audience_counts()', 'public.broadcast_audience_match(uuid, text)',
--                     'public.communication_recipients(uuid, uuid, text, uuid)',
--                     'public.create_communication(text, text, uuid, timestamptz, text, text)', 'public.send_due_communications()',
--                     'public.register_push_device(text, text, text)', 'public.member_push_tokens(uuid)']) as f;
-- Expected (signed_in / anyone): broadcast_audience_counts true / false, broadcast_audience_match false / false, communication_recipients
-- false / false, create_communication true / false (as before), send_due_communications false / false (as before), register_push_device
-- true / false (as before), member_push_tokens false / false with server true.
--   (the PRE-FLIGHT's information_schema query again)
-- Expected after: two rows, session_id and email_recipients.
--   select count(*) as phones, count(*) filter (where session_id is null) as without_a_session from public.push_devices;
-- Expected: the same number of phones as before; until each phone registers again, without_a_session equals phones (those phones get no
-- notifications until then). After a member turns push on in the new phone app: their row has a session_id.
--   (the PRE-FLIGHT's pg_constraint query again)
-- Expected after: the same group check, and scheduled_communications_target_type_check with ten values: 'group', 'all_clients',
-- 'my_clients', 'gym', 'my_plan_ended', 'my_plan_ending', 'my_not_booked', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked'.
--   (the PRE-FLIGHT's broadcast, target_type, push_devices and privilege queries again)
-- Expected after: exactly the same numbers and answers as before.
--   -- Who each new audience reaches at each gym today (communication_recipients only reads). In the SQL editor there is no signed-in coach,
--   -- so this shows the gym-wide audiences; a coach's "my members" audiences are the same rules on their own members.
--   select g.name,
--          (select count(*) from public.communication_recipients(g.id, null, 'gym_plan_ended', null)) as plan_ended,
--          (select count(*) from public.communication_recipients(g.id, null, 'gym_plan_ending', null)) as plan_ending,
--          (select count(*) from public.communication_recipients(g.id, null, 'gym_not_booked', null)) as not_booked,
--          (select count(*) from public.communication_recipients(g.id, null, 'gym', null)) as whole_gym
--   from public.gyms g order by 1;
-- Note the numbers: each of the first three is at most whole_gym. Then, as a coach, open Messages > Broadcasts: "Narrow it down" lists the
-- three audiences, and with "Whole gym" chosen, each shows the number above for that coach's gym. (Do not press Send or Schedule.)
--
-- Write checks (test accounts, on a sandbox, not the live project): a coach with two members, one whose plan ended 10 days ago and one on
-- a plan ending in 5 days; Broadcasts > My members > "Plan ended in the last 30 days" > Message > Send now: one chat message, to the first
-- member only. Scheduled for tomorrow instead, then the second member's plan ended today: the next run of the send-communications job
-- messages both. As a member: select public.broadcast_audience_counts(); -> "Only a coach can send broadcasts"; select
-- public.create_communication('x', 'gym_not_booked', null, now(), 'message'); -> the same.
--
-- REVERSE: only once no row uses a new target (otherwise the old check fails): delete or let send any scheduled ones first.
--   select count(*) from public.scheduled_communications where target_type like 'my\_%' escape '\' and target_type <> 'my_clients'
--      or target_type like 'gym\_%' escape '\';   -- must be 0
--   drop function if exists public.broadcast_audience_counts();
--   then run 0130's communication_recipients, and 0160's create_communication and send_due_communications again (each from its "create or
--   replace function" line to its closing delimiter; same arguments and return types, so no drop is needed), then
--   drop function if exists public.broadcast_audience_match(uuid, text);
--   alter table public.scheduled_communications drop constraint if exists scheduled_communications_target_type_check;
--   alter table public.scheduled_communications add constraint scheduled_communications_target_type_check
--     check (target_type in ('group', 'all_clients', 'my_clients', 'gym'));
--   Phones: deploy an app that does not call member_push_tokens first (it then sends to no phone), then
--   drop function if exists public.member_push_tokens(uuid); and run 0113's register_push_device again. The two columns can stay
--   (nothing else reads them), or: alter table public.push_devices drop column if exists session_id;
--   alter table public.scheduled_communications drop column if exists email_recipients;
--
-- No temporary tables.

do $guard$
declare
  v_md5 text;
  v_check record;
  v_name text;
begin
  -- New functions: absent, or already this file's (a second run).
  for v_check in
    select * from (values
      ('broadcast_audience_match', '6492b63aa29f897747beab4fbe7091f9'),
      ('broadcast_audience_counts', '22bd2d7c96882ec2aab3c075c46da731'),
      ('member_push_tokens', 'c01790b07072e4fcaf478de000ebe725')
    ) as t(name, accepted)
  loop
    v_md5 := null;
    select md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) into v_md5
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = v_check.name;
    if v_md5 is not null and v_md5 <> v_check.accepted then
      raise exception '% already exists and is not this file''s (body md5 %), so nothing was changed.', v_check.name, v_md5;
    end if;
  end loop;

  -- Replaced functions: must be there, with the body this file was written against (was) or this file's own (now, a second run).
  for v_check in
    select * from (values
      ('communication_recipients', '8535131fa18b4a5756f886ef45dbd6b4', 'cdf03447a1c0a05a74f071e205843cfd'),
      ('create_communication', 'e428390440a2329b9fc8d28635bdc974', 'a05e037649969f8f6c495255c36552f7'),
      ('send_due_communications', 'b1e2515386a5649c8db9cd57c7daefb8', '4e0baddb26336b421395e9ba390f8fe1'),
      ('register_push_device', '609a57c198095925a2f4778f7b442611', '48a57184ba2086b760b245c5712db337')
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

  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.proname in ('communication_recipients', 'create_communication', 'send_due_communications', 'register_push_device')) <> 4 then
    raise exception 'communication_recipients, create_communication, send_due_communications or register_push_device has more than one version, so nothing was changed.';
  end if;

  -- member_push_tokens reads auth.sessions: the role running this file must be able to (it then owns the function).
  if to_regclass('auth.sessions') is null or not has_table_privilege('auth.sessions', 'select') then
    raise exception 'auth.sessions is missing or cannot be read by this role, so nothing was changed.';
  end if;

  foreach v_name in array array['my_gym_id', 'client_gym_id', 'local_date', 'personalise_message'] loop
    if not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = v_name) then
      raise exception 'function % is missing, so nothing was changed.', v_name;
    end if;
  end loop;

  foreach v_name in array array['public.scheduled_communications', 'public.client_memberships', 'public.membership_packages',
                                'public.credits_ledger', 'public.bookings', 'public.gyms', 'public.profiles', 'public.client_group_members',
                                'public.client_groups', 'public.chat_messages', 'public.push_devices'] loop
    if to_regclass(v_name) is null then
      raise exception 'table % is missing, so nothing was changed.', v_name;
    end if;
  end loop;

  for v_check in
    select * from (values
      ('client_memberships', 'scheduled_end'), ('client_memberships', 'ended_at'), ('client_memberships', 'started_at'),
      ('membership_packages', 'credits_per_week'), ('scheduled_communications', 'cancelled_at'), ('scheduled_communications', 'repeat'),
      ('bookings', 'booking_date'), ('bookings', 'status'), ('gyms', 'timezone'), ('profiles', 'gym_id'),
      ('push_devices', 'expo_token'), ('push_devices', 'client_id')
    ) as t(tbl, col)
  loop
    if not exists (select 1 from information_schema.columns c
                   where c.table_schema = 'public' and c.table_name = v_check.tbl and c.column_name = v_check.col) then
      raise exception 'column %.% is missing, so nothing was changed.', v_check.tbl, v_check.col;
    end if;
  end loop;

  foreach v_name in array array['id', 'user_id'] loop
    if not exists (select 1 from information_schema.columns c
                   where c.table_schema = 'auth' and c.table_name = 'sessions' and c.column_name = v_name) then
      raise exception 'column auth.sessions.% is missing, so nothing was changed.', v_name;
    end if;
  end loop;

  -- The only checks on target_type this file expects: the audience check (0097's, or this file's) and the group check (0133).
  for v_check in
    select c.conname from pg_constraint c
    where c.conrelid = 'public.scheduled_communications'::regclass and c.contype = 'c'
      and c.conname not in ('scheduled_communications_target_type_check', 'scheduled_communications_target_group_check')
      and pg_get_constraintdef(c.oid) like '%target_type%'
  loop
    raise exception 'scheduled_communications has another check on target_type (%), so nothing was changed.', v_check.conname;
  end loop;
end
$guard$;

-- ---- the audience check, and the kept email list ---------------------------------------------------------------------------------------

alter table public.scheduled_communications drop constraint if exists scheduled_communications_target_type_check;
alter table public.scheduled_communications
  add constraint scheduled_communications_target_type_check
    check (target_type in ('group', 'all_clients', 'my_clients', 'gym',
                           'my_plan_ended', 'my_plan_ending', 'my_not_booked',
                           'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked'));

-- Who a narrower audience's email went to, as it was when it was sent (null for every other broadcast, which the daily job's email pass
-- works out as before). Written only by create_communication and send_due_communications.
alter table public.scheduled_communications add column if not exists email_recipients uuid[];

-- ---- 1. the three rules, for one member -----------------------------------------------------------------------------------------------

-- p_filter is 'plan_ended', 'plan_ending' or 'not_booked'; anything else matches nobody. "Today" is the member's gym's calendar day.
create or replace function public.broadcast_audience_match(p_member uuid, p_filter text)
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select coalesce(
    case p_filter
      -- No current plan (none open, including one that starts later), and a plan that ended in the last 30 days.
      when 'plan_ended' then
        not exists (select 1 from client_memberships cm where cm.client_id = p_member and cm.ended_at is null)
        and exists (select 1 from client_memberships cm where cm.client_id = p_member and cm.ended_at between d.today - 30 and d.today)
      -- On a current plan whose last day is in the next 14 days (today included).
      when 'plan_ending' then
        exists (
          select 1 from client_memberships cm
          where cm.client_id = p_member and cm.ended_at is null and cm.scheduled_end between d.today and d.today + 14
        )
      -- Can book (a started plan with weekly credits, or credits to spend), and nothing booked or waitlisted from 14 days ago onwards.
      when 'not_booked' then
        (
          exists (
            select 1 from client_memberships cm join membership_packages p on p.id = cm.package_id
            where cm.client_id = p_member and cm.ended_at is null and cm.started_at <= d.today and p.credits_per_week > 0
          )
          or coalesce((select sum(l.delta) from credits_ledger l where l.client_id = p_member), 0) > 0
        )
        and not exists (
          select 1 from bookings b
          where b.client_id = p_member and b.status in ('booked', 'waitlist') and b.booking_date >= d.today - 14
        )
      else false
    end,
    false)
  from (
    select public.local_date((select g.timezone from profiles m join gyms g on g.id = m.gym_id where m.id = p_member)) as today
  ) d;
$fn$;

revoke all on function public.broadcast_audience_match(uuid, text) from public, anon, authenticated;

-- ---- 2. who a broadcast reaches --------------------------------------------------------------------------------------------------------

-- 0130's function; the six RO11 targets are added at the end. The first three branches are unchanged.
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

-- ---- 3. sending now, or scheduling -----------------------------------------------------------------------------------------------------

-- 0160's function; only the accepted targets and D21's whole-gym test change. The caller checks are exactly as they were.
create or replace function public.create_communication(
  p_message text,
  p_target text,
  p_group uuid,
  p_send_at timestamptz,
  p_channel text,
  p_repeat text default 'none'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_gym uuid := public.my_gym_id();
  v_id uuid;
  v_client uuid;
  v_recipients uuid[] := '{}';
  v_now boolean := false;
begin
  if v_gym is null or auth.uid() is null then
    raise exception 'Only a coach can send broadcasts';
  end if;
  if coalesce(trim(p_message), '') = '' then
    raise exception 'Write a message first';
  end if;
  if p_target not in ('my_clients', 'gym', 'group',
                      'my_plan_ended', 'my_plan_ending', 'my_not_booked',
                      'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') then
    raise exception 'Unknown audience';
  end if;
  if p_channel not in ('message', 'email', 'both') then
    raise exception 'Unknown channel';
  end if;
  if p_target = 'group' and not exists (select 1 from client_groups g where g.id = p_group and g.gym_id = v_gym) then
    raise exception 'Group not found';
  end if;
  if p_repeat = 'weekly' and p_send_at <= now() then
    raise exception 'A repeating message needs a first send time in the future';
  end if;
  -- RO11: a narrower audience is sent once. Weekly, the same members would get it week after week (a member who has not booked is
  -- still "not booked" next week).
  if coalesce(p_repeat, 'none') = 'weekly' and p_target in ('my_plan_ended', 'my_plan_ending', 'my_not_booked', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') then
    raise exception 'A message to a narrower audience is sent once: it cannot repeat every week';
  end if;

  insert into scheduled_communications (coach_id, gym_id, message, target_type, target_group_id, send_at, channel, repeat)
  values (auth.uid(), v_gym, p_message, p_target, case when p_target = 'group' then p_group else null end, p_send_at, p_channel, coalesce(p_repeat, 'none'))
  returning id into v_id;

  if coalesce(p_repeat, 'none') = 'none' and p_send_at <= now() then
    v_now := true;
    for v_client in select * from public.communication_recipients(v_gym, auth.uid(), p_target, p_group) loop
      v_recipients := v_recipients || v_client;
      -- D21: a whole-gym message (and RO11's gym-wide audiences) goes into the sender's own members' chats only (everyone still gets the email).
      if p_channel in ('message', 'both')
         and (p_target not in ('gym', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked')
              or exists (select 1 from profiles c where c.id = v_client and c.coach_id = auth.uid())) then
        insert into chat_messages (client_id, sender_id, text)
        values (v_client, auth.uid(), public.personalise_message(p_message, v_client));
      end if;
    end loop;
    -- RO11: a narrower audience's email list is kept as it was when it went, so an email retry by the daily job reaches the same people.
    update scheduled_communications
    set sent_at = now(),
        email_recipients = case when p_target in ('my_plan_ended', 'my_plan_ending', 'my_not_booked', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') and p_channel in ('email', 'both')
                                then v_recipients end
    where id = v_id;
  end if;

  return jsonb_build_object('id', v_id, 'sent_now', v_now, 'recipients', to_jsonb(v_recipients));
end;
$fn$;

revoke execute on function public.create_communication(text, text, uuid, timestamptz, text, text) from public, anon;
grant execute on function public.create_communication(text, text, uuid, timestamptz, text, text) to authenticated;

-- ---- 4. the scheduled sender -----------------------------------------------------------------------------------------------------------

-- 0160's function; only D21's whole-gym test takes the three gym-wide RO11 targets. The audience is worked out again each time it goes out.
create or replace function public.send_due_communications()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_comm record;
  v_client uuid;
  v_count integer := 0;
  v_tz text;
  v_next timestamptz;
begin
  for v_comm in
    select * from scheduled_communications
    where sent_at is null and cancelled_at is null and send_at <= now()
    for update skip locked
  loop
    if v_comm.target_type = 'group'
       and (v_comm.target_group_id is null or not exists (select 1 from client_groups g where g.id = v_comm.target_group_id)) then
      update scheduled_communications set cancelled_at = now() where id = v_comm.id;
      continue;
    end if;

    if v_comm.channel in ('message', 'both') then
      for v_client in
        select r.id
        from public.communication_recipients(v_comm.gym_id, v_comm.coach_id, v_comm.target_type, v_comm.target_group_id) as r(id)
        -- D21: a whole-gym message (and RO11's gym-wide audiences) goes into the sender's own members' chats only.
        where v_comm.target_type not in ('gym', 'all_clients', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked')
           or exists (select 1 from profiles c where c.id = r.id and c.coach_id = v_comm.coach_id)
      loop
        insert into chat_messages (client_id, sender_id, text)
        values (v_client, v_comm.coach_id, public.personalise_message(v_comm.message, v_client));
        v_count := v_count + 1;
      end loop;
    end if;

    if v_comm.repeat = 'weekly' then
      -- One normal "sent" row for this occurrence (so history, and the email pass, treat it like any other)...
      insert into scheduled_communications
        (coach_id, gym_id, message, target_type, target_group_id, send_at, sent_at, channel, repeat, series_id)
      values
        (v_comm.coach_id, v_comm.gym_id, v_comm.message, v_comm.target_type, v_comm.target_group_id,
         v_comm.send_at, now(), v_comm.channel, 'none', v_comm.id);

      -- ...and the series moves on a week at a time, keeping the same wall-clock time at the gym.
      select coalesce(timezone, 'UTC') into v_tz from gyms where id = v_comm.gym_id;
      v_next := v_comm.send_at;
      loop
        v_next := ((v_next at time zone v_tz) + interval '7 days') at time zone v_tz;
        exit when v_next > now();
      end loop;
      update scheduled_communications set send_at = v_next, last_sent_at = now() where id = v_comm.id;
    else
      -- RO11: a narrower audience's email list is kept as it was when it went (the email pass right after, and any retry, use it).
      update scheduled_communications
      set sent_at = now(),
          email_recipients = case
            when v_comm.target_type in ('my_plan_ended', 'my_plan_ending', 'my_not_booked', 'gym_plan_ended', 'gym_plan_ending', 'gym_not_booked') and v_comm.channel in ('email', 'both')
            then array(select r.id from public.communication_recipients(v_comm.gym_id, v_comm.coach_id, v_comm.target_type, v_comm.target_group_id) as r(id))
          end
      where id = v_comm.id;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.send_due_communications() from public, anon, authenticated;

-- ---- 5. the counts on the Broadcasts screen --------------------------------------------------------------------------------------------

-- For the signed-in coach at their active gym: how many members each new audience reaches right now, through communication_recipients
-- (the function the send uses). gymOwn is the part of a gym-wide audience that also gets the in-app message (D21: the caller's own members).
-- Same caller check as create_communication: a member, or anyone without an active coach gym, is refused.
create or replace function public.broadcast_audience_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_gym uuid := public.my_gym_id();
  v_me uuid := auth.uid();
  v_filter text;
  v_out jsonb := '{}'::jsonb;
begin
  if v_gym is null or v_me is null then
    raise exception 'Only a coach can send broadcasts';
  end if;

  foreach v_filter in array array['plan_ended', 'plan_ending', 'not_booked'] loop
    v_out := v_out || jsonb_build_object(v_filter, (
      select jsonb_build_object(
        'mine', (select count(*) from public.communication_recipients(v_gym, v_me, 'my_' || v_filter, null)),
        'gym', count(*),
        -- The same test as D21's in create_communication: the member's coach is the caller.
        'gymOwn', count(*) filter (where c.coach_id = v_me)
      )
      from public.communication_recipients(v_gym, v_me, 'gym_' || v_filter, null) as r(id)
      left join profiles c on c.id = r.id
    ));
  end loop;

  return v_out;
end;
$fn$;

revoke execute on function public.broadcast_audience_counts() from public, anon;
grant execute on function public.broadcast_audience_counts() to authenticated;

-- ---- 6. phones (SE21): only phones whose sign-in is still live get notifications ------------------------------------------------------

-- The sign-in session a phone registered under (the session_id in the member's access token). Signing out anywhere ends sessions, so a
-- phone whose session is gone (the member signed out on it while offline, or signed out everywhere from the web) is no longer sent to.
alter table public.push_devices add column if not exists session_id uuid;

-- 0113's function; it now also keeps the session the phone registered under (and moves it on when the phone registers again). The
-- checks are exactly as they were.
create or replace function public.register_push_device(p_token text, p_platform text, p_device_name text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_role text;
  -- SE21: the sign-in session of the access token this call came with (null when it has none, or not in the usual shape).
  v_session uuid := case when (auth.jwt() ->> 'session_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                         then (auth.jwt() ->> 'session_id')::uuid end;
begin
  if v_me is null then
    raise exception 'Not authorized';
  end if;

  select role into v_role from profiles where id = v_me;
  if v_role is distinct from 'client' then
    raise exception 'Only members can register a phone for push notifications';
  end if;

  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$' then
    raise exception 'That is not a valid push token';
  end if;
  if p_platform is null or p_platform not in ('ios', 'android') then
    raise exception 'The platform must be ios or android';
  end if;

  -- A token belongs to one member at a time: if this phone was someone else's, it is now this member's.
  delete from push_devices where expo_token = p_token and client_id <> v_me;

  insert into push_devices (client_id, expo_token, platform, device_name, session_id)
  values (v_me, p_token, p_platform, left(nullif(trim(p_device_name), ''), 80), v_session)
  on conflict (expo_token) do update
    set platform = excluded.platform,
        device_name = excluded.device_name,
        session_id = excluded.session_id,
        last_seen_at = now();

  -- At most 5 phones per member: keep the ones seen most recently.
  delete from push_devices
  where client_id = v_me
    and id not in (
      select id from push_devices where client_id = v_me order by last_seen_at desc, created_at desc limit 5
    );
end;
$$;

revoke execute on function public.register_push_device(text, text, text) from public, anon;
grant execute on function public.register_push_device(text, text, text) to authenticated;

-- The phones the web server sends a member's notifications to (lib/push.ts): their Expo tokens, only for phones registered under a
-- sign-in session that still exists. A phone registered before this file has no session and is not sent to until it registers again
-- (the app does that each time it starts with push on). Server only: nobody signed in can call it.
create or replace function public.member_push_tokens(p_member uuid)
returns setof text
language sql
stable
security definer
set search_path = public
as $fn$
  select d.expo_token
  from push_devices d
  where d.client_id = p_member
    and d.session_id is not null
    and exists (select 1 from auth.sessions s where s.id = d.session_id and s.user_id = p_member);
$fn$;

revoke all on function public.member_push_tokens(uuid) from public, anon, authenticated;
