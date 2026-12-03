-- Live review Build 13 (Build 12's leftovers), 3 Dec 2026.
--
-- Coach follow-through: a colleague's message in a member's thread is neither an answer nor a reason to wait (Build 12 follow-up).
-- Before: coach_follow_through (0176) worked out "Waiting for a reply" and "Usual reply time" from every staff message in a member's
--   thread. A coach messaging the members booked into a session (message_session_booked, 0178) or a group (broadcasts, 0180) writes into
--   the threads of colleagues' members too. On the owner's Overview and the coach Business overview, that colleague's message took the
--   member out of their own coach's Waiting, as if it had answered them, and, when it went to one member only (so it was not a "bulk"
--   message), it counted as a reply by the colleague in the reply times.
-- Now: 0176's body, with one change. The thread is read as the member's own messages and their own coach's (profiles.coach_id) only, the
--   rule 0182 gave the Messages list's Needs reply (the newest message from the member or their own coach). A colleague's message is left
--   out before the runs are counted, so it neither answers the member nor starts a wait, and it is never a reply in the reply times.
--   Whether a message is "bulk" (one coach's message written into several threads at the same moment) is still worked out over every
--   message first, so a coach's broadcast to one of their own members and colleagues' members stays bulk.
--   One side effect, the same as 0182's: after a member moves to a new coach, the old coach's messages are not the new coach's. A member's
--   last message before the move counts as waiting under the new coach until the new coach answers or marks it "No reply needed", and the
--   old coach's replies to that member drop out of the old coach's reply times (the last 30 days only).
--   Nothing else changes: who may read it (can_manage_gym_business, 0161), the check-ins, what it hands out (counts and times only, never a
--   message, a member's id or a member's name) and its shape, so the app needs no change.
--
-- Apply: any time, before or after the deploy. This build's app reads the same answer as before. Live never breaks in between: until it
-- is applied the figures are 0176's.
--
-- Guard: the migration stops before changing anything when coach_follow_through is missing, has more than one version, or is neither
-- 0176's body nor this file's (a second run), or when a table it reads is missing. Bodies are compared with spaces and line breaks
-- squeezed out. If it stops, send the PRE-FLIGHT's results to the developer.
-- Safe to run twice: "create or replace", and the rights are set to the same values again.
--
-- PRE-FLIGHT (read-only):
--   select p.proname, md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) as body_md5, p.prosecdef, p.proconfig
--   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'coach_follow_through';
-- Expected before: one row, 943e26e6511fdb39b47580577f978fc6 (0176's body), true, {search_path=public}.
--   select has_function_privilege('anon', 'public.coach_follow_through(uuid)', 'execute') as signed_out_can_run,
--          has_function_privilege('authenticated', 'public.coach_follow_through(uuid)', 'execute') as signed_in_can_run;
-- Expected: false, true.
--   select count(*) as colleague_messages
--   from public.chat_messages cm
--   join public.profiles m on m.id = cm.client_id
--   where cm.sender_id is distinct from cm.client_id and cm.sender_id is distinct from m.coach_id;
-- Note the number: the messages in members' threads that this change leaves out of the follow-through (no text is read).
--
-- AFTER (read-only):
--   (the PRE-FLIGHT's first query again)
-- Expected after: one row, be3ae67dd26dd2216f32ee97e5e9c51d (this file's body), true, {search_path=public}.
--   (the PRE-FLIGHT's second query again)
-- Expected: false, true (as before).
-- Then, signed in as the owner: Overview > coach follow-through shows the same coaches, members and check-ins as before. A member whose
-- newest messages are their own, followed only by a colleague's message, is now counted under Waiting for their coach.

do $guard$
declare
  v_md5 text;
  v_name text;
begin
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'coach_follow_through') <> 1 then
    raise exception 'coach_follow_through is missing or has more than one version, so nothing was changed.';
  end if;
  select md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) into v_md5
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'coach_follow_through';
  if v_md5 not in ('943e26e6511fdb39b47580577f978fc6', 'be3ae67dd26dd2216f32ee97e5e9c51d') then
    raise exception 'coach_follow_through has changed since this file was written (body md5 %), so nothing was changed.', v_md5;
  end if;

  foreach v_name in array array['public.chat_messages', 'public.chat_no_reply', 'public.coach_gym_memberships', 'public.profiles',
                                'public.client_profiles', 'public.coach_reviews', 'public.daily_logs', 'public.gyms'] loop
    if to_regclass(v_name) is null then
      raise exception 'table % is missing, so nothing was changed.', v_name;
    end if;
  end loop;
end;
$guard$;

create or replace function public.coach_follow_through(p_gym uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $fn$
declare
  v_today date;
  v_this_week date;
  v_from_week date;
  v_result jsonb;
begin
  -- a gym admin at THIS gym (an active coach login with Admin on there) or the owner of the gym's organisation (0161)
  if p_gym is null or not coalesce(public.can_manage_gym_business(p_gym), false) then
    raise exception 'Not authorized';
  end if;

  v_today := public.local_date((select g.timezone from gyms g where g.id = p_gym));
  v_this_week := date_trunc('week', v_today::timestamp)::date;
  -- the last 4 complete weeks, Monday to Sunday, in the gym's calendar
  v_from_week := v_this_week - 28;

  with team as (
    select c.id as coach_id, coalesce(nullif(btrim(c.display_name), ''), c.email) as name
    from coach_gym_memberships cgm
    join profiles c on c.id = cgm.coach_id
    where cgm.gym_id = p_gym
  ),
  gym_members as (
    select m.id, m.coach_id, (cp.onboarding_completed_at is not null) as onboarded
    from profiles m
    left join client_profiles cp on cp.client_id = m.id
    where m.role = 'client' and m.gym_id = p_gym
  ),
  -- a check-in is due for each complete week a member who finished onboarding logged anything in (the dashboard's To do rule)
  weeks_due as (
    select gm.coach_id, w.week_start,
           exists (
             select 1 from coach_reviews r
             where r.kind = 'week' and r.client_id = gm.id and r.ref = w.week_start::text
           ) as reviewed
    from gym_members gm
    cross join lateral (
      select distinct date_trunc('week', dl.log_date::timestamp)::date as week_start
      from daily_logs dl
      where dl.client_id = gm.id
        and dl.log_date >= v_from_week and dl.log_date < v_this_week
        and (dl.protein is not null or dl.carbs is not null or dl.fat is not null or dl.calories is not null
             or dl.fibre is not null or dl.water is not null or dl.bodyweight is not null or dl.steps is not null
             or dl.sleep is not null or dl.gym_session or dl.hunger is not null or dl.energy is not null
             or dl.motivation is not null or dl.stress is not null or dl.period_started or coalesce(dl.notes, '') <> '')
    ) w
    where gm.onboarded
  ),
  -- every message in the gym's members' threads. bulk: one coach's message written into several threads at the same moment (a broadcast,
  -- or "Message each"), which is not a reply to anyone; worked out over every message, before any is left out. Then only the member's own
  -- messages and their own coach's are kept (0183, the Messages list's Needs reply rule from 0182): a colleague's message (a session
  -- message or a group broadcast) neither answers the member nor starts a wait. Each message is numbered by how many staff messages came
  -- before it (a member's message) or up to and including it (a staff message): the member's messages after the k-th staff message share
  -- k, and the staff message that answers them has k + 1. staff_seq counts every message of the member's coach (for waiting); reply_seq
  -- leaves bulk ones out (for reply times).
  msgs as (
    select m0.*,
           sum(case when m0.from_member then 0 else 1 end) over w as staff_seq,
           sum(case when m0.from_member or m0.bulk then 0 else 1 end) over w as reply_seq
    from (
      select a.id, a.client_id, a.sender_id, a.created_at, a.from_member, a.bulk
      from (
        select cm.id, cm.client_id, cm.sender_id, cm.created_at, (cm.sender_id = cm.client_id) as from_member,
               (cm.sender_id <> cm.client_id and count(*) over (partition by cm.sender_id, cm.created_at) > 1) as bulk
        from chat_messages cm
        where cm.client_id in (select gm.id from gym_members gm)
      ) a
      join gym_members gm on gm.id = a.client_id
      where a.from_member or a.sender_id = gm.coach_id
    ) m0
    window w as (partition by m0.client_id order by m0.created_at, m0.id rows between unbounded preceding and current row)
  ),
  -- each unbroken run of the member's messages: when it started and its newest message
  runs as (
    select client_id, staff_seq, min(created_at) as first_at, max(created_at) as last_at
    from msgs
    where from_member
    group by client_id, staff_seq
  ),
  -- the same runs, not broken by a bulk message
  reply_runs as (
    select client_id, reply_seq, min(created_at) as first_at, max(created_at) as last_at
    from msgs
    where from_member
    group by client_id, reply_seq
  ),
  last_seq as (
    select client_id, max(staff_seq) as staff_seq from msgs group by client_id
  )
  select jsonb_build_object(
    'gymId', p_gym,
    'today', v_today,
    'weeksFrom', v_from_week,
    'weeks', 4,
    'coaches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'coachId', t.coach_id,
        'name', t.name,
        'members', (select count(*) from gym_members gm where gm.coach_id = t.coach_id),
        'checkinsDue', (select count(*) from weeks_due d where d.coach_id = t.coach_id),
        'checkinsReviewed', (select count(*) from weeks_due d where d.coach_id = t.coach_id and d.reviewed)
      ) order by t.name)
      from team t
    ), '[]'::jsonb),
    -- conversations whose newest messages are the member's, under the member's coach (no member id, no text)
    'waiting', coalesce((
      select jsonb_agg(jsonb_build_object('coachId', gm.coach_id, 'since', r.first_at, 'lastAt', r.last_at, 'noReplyAt', nr.marked_at)
                       order by r.first_at)
      from runs r
      join last_seq l on l.client_id = r.client_id and l.staff_seq = r.staff_seq
      join gym_members gm on gm.id = r.client_id
      left join chat_no_reply nr on nr.client_id = r.client_id
      where gm.coach_id in (select t.coach_id from team t)
    ), '[]'::jsonb),
    -- replies sent in the last 30 days by the member's coach, at the gym: seconds from the member's first unanswered message to the coach's
    -- next message that wasn't a bulk one. A run the coach marked "No reply needed" before writing again is not a reply.
    'replies', coalesce((
      select jsonb_agg(jsonb_build_object('coachId', s.sender_id, 'seconds', greatest(0, floor(extract(epoch from (s.created_at - r.first_at))))::bigint))
      from reply_runs r
      join msgs s on s.client_id = r.client_id and not s.from_member and not s.bulk and s.reply_seq = r.reply_seq + 1
      left join chat_no_reply nr on nr.client_id = r.client_id
      where s.created_at >= now() - interval '30 days'
        and s.sender_id in (select t.coach_id from team t)
        and not (nr.marked_at is not null and nr.marked_at >= r.last_at and nr.marked_at < s.created_at)
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$fn$;

revoke execute on function public.coach_follow_through(uuid) from public, anon;
grant execute on function public.coach_follow_through(uuid) to authenticated;
