-- Adds notices and news. Run once after setup.sql: Supabase, SQL Editor, paste, Run.
-- It deletes nothing. Running it again changes nothing: it stops with "already exists".

create table public.notices (
  id int generated always as identity primary key, title title not null, text txt not null check (trim(text) <> ''),
  file text check (file ~ '^[0-9a-f-]{36}\.jpg$'),
  author_id int not null default private.me() references public.members(id), created timestamptz not null default now());
alter table public.notices enable row level security;
revoke all on public.notices from anon, authenticated;
grant select (id), insert (title, text, file), update (title, text, file), delete on public.notices to authenticated;
create policy read on public.notices for select to authenticated using ((select private.me()) is not null);
create policy admin_writes on public.notices for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- The same as in setup.sql, plus notices.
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
    'notices', (select coalesce(jsonb_agg(n order by n.id desc), '[]') from public.notices n));
end $$;

select 'Notices are ready. Close the app and open it again.' as "Result";
