-- NZINC app: the whole backend. Run once in Supabase: SQL Editor, paste, Run.
-- The result at the bottom is the first admin's ID and password. Running it again changes nothing: it stops with "already exists".

create schema private;
grant usage on schema private to authenticated;
create domain public.txt as text check (length(value) <= 10000);
create domain public.title as text check (length(trim(value)) between 1 and 300);

create table public.org (
  id int primary key default 1 check (id = 1), name title not null, full_name txt, about txt, reg_no txt,
  address txt, phone txt, email txt, website txt, signatory txt, logo text);
create table public.members (
  id int generated always as identity primary key, user_id uuid unique references auth.users(id),
  name title not null, "position" txt, phone txt, email txt, address txt, blood txt, emergency txt, affiliation txt,
  education txt, interests txt, bio txt, joined date, valid_until date, photo text,
  admin boolean not null default false, active boolean not null default true);

-- The signed-in member, or null for anyone who is not an active member.
create function private.me() returns int language sql stable security definer set search_path = '' as
$$ select id from public.members where user_id = (select auth.uid()) and active $$;
create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.members where user_id = (select auth.uid()) and active and admin) $$;

create table public.projects (
  id int generated always as identity primary key, title title not null, details txt, location txt,
  status text not null default 'Planned' check (status in ('Planned', 'Active', 'On hold', 'Completed')),
  starts date, ends date, lead_id int references public.members(id));
create table public.meetings (
  id int generated always as identity primary key, title title not null, at timestamp not null, place txt, agenda txt,
  minutes txt, project_id int references public.projects(id) on delete set null);
create table public.tasks (
  id int generated always as identity primary key, project_id int not null references public.projects(id) on delete cascade,
  title title not null, due date, done boolean not null default false);
create table public.updates (
  id int generated always as identity primary key, project_id int not null references public.projects(id) on delete cascade,
  text txt not null check (trim(text) <> ''), progress int not null check (progress between 0 and 100),
  author_id int not null default private.me() references public.members(id), created timestamptz not null default now());
create table public.photos (
  id int generated always as identity primary key, project_id int references public.projects(id) on delete cascade,
  file text not null check (file ~ '^[0-9a-f-]{36}\.jpg$'), caption txt,
  author_id int not null default private.me() references public.members(id), created timestamptz not null default now());

-- ---------- who may change what ----------
-- Tables are never read directly, only through state(), which hides private fields. The id is readable so rows can be addressed.
do $$ declare t text; begin
  foreach t in array array['org', 'members', 'projects', 'meetings', 'tasks', 'updates', 'photos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select (id) on public.%I to authenticated', t);
    execute format('create policy read on public.%I for select to authenticated using ((select private.me()) is not null)', t);
  end loop;
  foreach t in array array['projects', 'meetings', 'tasks'] loop
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create policy admin_writes on public.%I for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()))', t);
  end loop;
  foreach t in array array['updates', 'photos'] loop
    execute format('grant delete on public.%I to authenticated', t);
    execute format('create policy member_adds on public.%I for insert to authenticated with check (author_id = (select private.me()))', t);
    execute format('create policy author_changes on public.%I for update to authenticated using (author_id = (select private.me()) or (select private.is_admin()))', t);
    execute format('create policy author_deletes on public.%I for delete to authenticated using (author_id = (select private.me()) or (select private.is_admin()))', t);
  end loop;
end $$;
-- author_id and created are left out on purpose: the database fills them in.
grant insert (project_id, text, progress), update (project_id, text, progress) on public.updates to authenticated;
grant insert (project_id, file, caption), update (project_id, caption) on public.photos to authenticated;

grant update on public.org to authenticated;
create policy admin_edits on public.org for update to authenticated using ((select private.is_admin()));

grant update (name, "position", phone, email, address, blood, emergency, affiliation, education, interests, bio, joined, valid_until, photo, admin, active)
  on public.members to authenticated;
create policy edit_profile on public.members for update to authenticated using (id = (select private.me()) or (select private.is_admin()));

create function private.guard_member() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return new; end if; -- changes made in the Supabase dashboard
  if not private.is_admin() and (new.name, new."position", new.joined, new.valid_until, new.admin, new.active)
      is distinct from (old.name, old."position", old.joined, old.valid_until, old.admin, old.active) then
    raise exception 'Only an admin can change this.';
  end if;
  if old.id = private.me() and not (new.admin and new.active) and old.admin then
    raise exception 'You cannot remove your own admin access.';
  end if;
  return new;
end $$;
create trigger guard_member before update on public.members for each row execute function private.guard_member();

-- ---------- sign-in accounts ----------
create function private.set_password(who uuid, pw text) returns void language sql security definer set search_path = '' as
$$ update auth.users set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf', 10)), updated_at = now() where id = who $$;

-- Members sign in with their ID; Supabase needs an email, so each ID maps to an address that cannot exist.
create function private.create_login(member_id int) returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := gen_random_uuid();
  address text := 'member-' || member_id || '@nzinc.invalid';
  pw text := encode(extensions.gen_random_bytes(8), 'hex');
begin
  -- A stranger may have signed up with this address; such an account has no member and no access.
  delete from auth.users u where u.email = address and not exists (select 1 from public.members m where m.user_id = u.id);
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', address, now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (uid::text, uid, jsonb_build_object('sub', uid, 'email', address, 'email_verified', true), 'email', now(), now(), now());
  perform private.set_password(uid, pw);
  update public.members set user_id = uid where id = member_id;
  return pw;
end $$;

create function public.create_member(data jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.members; new_id int;
begin
  if not private.is_admin() then raise exception 'Only an admin can do this.'; end if;
  r := jsonb_populate_record(null::public.members, data);
  insert into public.members (name, "position", phone, email, address, blood, emergency, affiliation, education, interests, bio, joined, valid_until, admin, active)
    values (r.name, r."position", r.phone, r.email, r.address, r.blood, r.emergency, r.affiliation, r.education, r.interests, r.bio, r.joined, r.valid_until,
      coalesce(r.admin, false), coalesce(r.active, true))
    returning id into new_id;
  return jsonb_build_object('id', new_id, 'password', private.create_login(new_id));
end $$;

create function public.reset_password(member_id int) returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid; pw text := encode(extensions.gen_random_bytes(8), 'hex');
begin
  if not private.is_admin() then raise exception 'Only an admin can do this.'; end if;
  select user_id into strict uid from public.members where id = member_id;
  perform private.set_password(uid, pw);
  delete from auth.sessions where user_id = uid;
  return jsonb_build_object('id', member_id, 'password', pw);
end $$;

create function public.change_password(current text, next text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if private.me() is null then raise exception 'Please sign in.'; end if;
  if not exists (select 1 from auth.users where id = auth.uid() and encrypted_password = extensions.crypt(current, encrypted_password)) then
    raise exception 'Your current password is wrong.';
  end if;
  if next is null or length(next) < 8 or octet_length(next) > 72 then raise exception 'Use 8 to 72 characters.'; end if;
  perform private.set_password(auth.uid(), next);
  delete from auth.sessions where user_id = auth.uid() and id::text is distinct from auth.jwt() ->> 'session_id';
end $$;

-- ---------- everything the app shows, in one call ----------
-- shortcut: returns all rows at once; page it once there are several thousand photos or updates.
create function public.state() returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
    'photos', (select coalesce(jsonb_agg(p order by p.id desc), '[]') from public.photos p));
end $$;

revoke execute on all functions in schema public, private from public, anon, authenticated;
grant execute on function public.state(), public.create_member(jsonb), public.reset_password(int), public.change_password(text, text) to authenticated;
grant execute on function private.me(), private.is_admin() to authenticated;

-- ---------- photo files ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('photos', 'photos', false, 5000000, '{image/jpeg}');
create policy nzinc_members_see on storage.objects for select to authenticated using (bucket_id = 'photos' and (select private.me()) is not null);
create policy nzinc_members_add on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (select private.me()) is not null and name ~ '^[0-9a-f-]{36}\.jpg$');
create policy nzinc_owner_deletes on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (select private.me()) is not null and (owner_id = (select auth.uid())::text or (select private.is_admin())));

-- ---------- NZINC's published details ----------
insert into public.org (name, full_name, reg_no, address, email, website, about) values (
  'NZINC', 'Nepal Zebrafish in Nature Center', '6 (District Administration Office, Chitwan)', 'Bharatpur-7, Chitwan, Nepal', 'nzincnepal@gmail.com', 'https://nzinc.org.np',
  'A non-profit, non-political, public-interest research organization dedicated to advancing scientific research, molecular and phenotypic diagnostics, biodiversity conservation, and sustainable agriculture in Nepal.');
-- In reverse order, because the app lists the newest first.
insert into public.projects (title, details, status) values
  ('Socio-Ecological Relationship Between Native Wild Zebrafish and Tharu Community', 'Dedicated hub for capacity building, scientific field research, and youth skills development.', 'Active'),
  ('Empowering Rural Communities in Nepal (ERCN)', 'Implementing sustainable farming, cooperative strengthening, and climate-adaptive agriculture.', 'Active'),
  ('Wild Zebrafish Population Studies and Mapping', 'Research and mapping of native wild zebrafish populations across Nepal''s streams, floodplains, and agricultural water systems.', 'Active');
insert into public.members (name, "position", admin) values ('Administrator', 'Administrator', true);

select 'NZINC-0001' as "Your ID", private.create_login(1) as "Your password (write it down now)";
