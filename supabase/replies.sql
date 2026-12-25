-- Lets members say if they will attend a meeting. Run once after alerts.sql: Supabase, SQL Editor, paste, Run.
-- It deletes nothing. Running it again changes nothing: it stops with "already exists".

create table private.replies (
  meeting_id int references public.meetings(id) on delete cascade, member_id int references public.members(id) on delete cascade,
  coming boolean not null, primary key (meeting_id, member_id));
revoke all on private.replies from public, anon, authenticated;

create function public.reply(meeting int, coming boolean) returns void language plpgsql security definer set search_path = '' as $$
declare my_id int := private.me();
begin
  if my_id is null then raise exception 'Please sign in.'; end if;
  insert into private.replies select m.id, my_id, reply.coming from public.meetings m
    where m.id = reply.meeting and m.at::date >= (now() at time zone 'Asia/Kathmandu')::date
    on conflict on constraint replies_pkey do update set coming = excluded.coming;
  if not found then raise exception 'This meeting is over or no longer exists.'; end if;
end $$;
revoke execute on function public.reply(int, boolean) from public, anon, authenticated;
grant execute on function public.reply(int, boolean) to authenticated;

-- The same as in alerts.sql, plus replies.
create or replace function public.state() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare my_id int := private.me(); is_admin boolean := private.is_admin();
begin
  if my_id is null then raise sqlstate 'PT401' using message = 'This account is not active. Ask your NZINC admin.'; end if;
  return jsonb_build_object(
    'me', my_id,
    'org', (select to_jsonb(o) from public.org o),
    'members', (select jsonb_agg(case when is_admin or m.id = my_id then to_jsonb(m) - 'user_id'
      else to_jsonb(m) - '{user_id,address,blood,emergency,valid_until}'::text[] end order by lower(m.name)) from public.members m),
    'projects', (select coalesce(jsonb_agg(p order by p.id desc), '[]') from public.projects p),
    'meetings', (select coalesce(jsonb_agg(m order by m.at), '[]') from public.meetings m),
    'tasks', (select coalesce(jsonb_agg(t order by t.due nulls last, t.id), '[]') from public.tasks t),
    'updates', (select coalesce(jsonb_agg(u order by u.id desc), '[]') from public.updates u),
    'photos', (select coalesce(jsonb_agg(p order by p.id desc), '[]') from public.photos p),
    'notices', (select coalesce(jsonb_agg(n order by n.id desc), '[]') from public.notices n),
    'alert_key', (select s.public_key from private.alert_setup s),
    'alerts', (select count(*) from private.devices d where d.member_id = my_id),
    'replies', (select coalesce(jsonb_agg(jsonb_build_object('meeting_id', r.meeting_id, 'member_id', r.member_id, 'coming', r.coming)), '[]') from private.replies r));
end $$;

notify pgrst, 'reload schema';
select 'Meeting replies are ready. Close the app and open it again.' as "Result";
