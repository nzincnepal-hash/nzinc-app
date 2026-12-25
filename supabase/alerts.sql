-- Adds phone alerts for new notices and meetings. Run once after cards-and-dates.sql, then deploy supabase/functions/alerts
-- (without the JWT check) and open its address once: that makes the keys, and the app then offers alerts.
-- It deletes nothing. Running it again changes nothing: it stops with "already exists".

create extension if not exists pg_net;

-- One row, written by the function the first time it is opened, so nobody ever has to handle the private key.
create table private.alert_setup (id int primary key default 1 check (id = 1), url text not null, public_key text not null, private_key text not null);
create table private.devices (
  -- Only the push services of real browsers, so the sender can never be pointed at another address.
  endpoint text primary key check (length(endpoint) < 1000 and endpoint ~ '^https://([a-z0-9-]+\.)+(googleapis\.com|google\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'),
  p256dh text not null check (p256dh ~ '^[\w-]{87}=?$'), auth text not null check (auth ~ '^[\w-]{22}(==)?$'),
  member_id int not null references public.members(id) on delete cascade, created timestamptz not null default now());
create table private.alerts (id uuid primary key default gen_random_uuid(), title text not null, body text not null, page text not null, endpoint text);

create function private.send_alert(title text, body text, page text, endpoint text default null) returns void language plpgsql security definer set search_path = '' as $$
declare alert uuid; setup private.alert_setup;
begin
  select * into setup from private.alert_setup;
  if not found then return; end if;
  insert into private.alerts (title, body, page, endpoint) values (title, left(body, 200), page, endpoint) returning id into alert;
  perform net.http_post(setup.url, jsonb_build_object('alert', alert), timeout_milliseconds => 30000);
exception when others then raise warning 'Alert not sent: %', sqlerrm; -- a failed alert must not stop the notice or meeting
end $$;

create function private.new_notice() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Old news, such as an import from the website, stays silent.
  if new.date >= (now() at time zone 'Asia/Kathmandu')::date - 2 then perform private.send_alert(new.title, new.text, 'notice/' || new.id); end if;
  return null;
end $$;
create trigger new_notice after insert on public.notices for each row execute function private.new_notice();

create function private.new_meeting() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.at >= now() at time zone 'Asia/Kathmandu' then
    perform private.send_alert('Meeting: ' || new.title, concat_ws(', ', to_char(new.at, 'Mon FMDD, FMHH12:MI AM'), nullif(new.place, '')), 'meeting/' || new.id);
  end if;
  return null;
end $$;
create trigger new_meeting after insert on public.meetings for each row execute function private.new_meeting();

create function public.save_device(endpoint text, p256dh text, auth text) returns void language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare my_id int := private.me(); mine boolean;
begin
  if my_id is null then raise exception 'Please sign in.'; end if;
  select d.member_id = my_id into mine from private.devices d where d.endpoint = save_device.endpoint;
  insert into private.devices values (save_device.endpoint, save_device.p256dh, save_device.auth, my_id)
    on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, member_id = excluded.member_id;
  delete from private.devices where member_id = my_id and endpoint not in (select d.endpoint from private.devices d where d.member_id = my_id order by d.created desc limit 10);
  if mine is distinct from true then perform private.send_alert('Alerts are on', 'You will hear about new notices and meetings here.', 'home', save_device.endpoint); end if;
end $$;
create function public.forget_device(endpoint text) returns void language sql security definer set search_path = '' as
$$ delete from private.devices d where d.endpoint = forget_device.endpoint and d.member_id = private.me() $$;

-- For the function only. An alert can be taken once, so calling the function again or guessing sends nothing.
create function public.alert_setup(url text, public_key text, private_key text) returns void language sql security definer set search_path = '' as
$$ insert into private.alert_setup (url, public_key, private_key) values (url, public_key, private_key) on conflict do nothing $$;
create function public.take_alert(alert uuid) returns jsonb language sql security definer set search_path = '' as $$
  with a as (delete from private.alerts where id = alert returning *)
  select jsonb_build_object('title', a.title, 'body', a.body, 'page', a.page, 'public_key', s.public_key, 'private_key', s.private_key,
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'keys', jsonb_build_object('p256dh', d.p256dh, 'auth', d.auth))), '[]')
      from private.devices d join public.members m on m.id = d.member_id where m.active and (a.endpoint is null or a.endpoint = d.endpoint)))
  from a, private.alert_setup s
$$;
create function public.drop_devices(endpoints text[]) returns void language sql security definer set search_path = '' as
$$ delete from private.devices where endpoint = any(endpoints) $$;

-- The same as in notices.sql, plus alert_key and alerts (how many of this member's devices get them).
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
    'alerts', (select count(*) from private.devices d where d.member_id = my_id));
end $$;

revoke all on private.alert_setup, private.devices, private.alerts from public, anon, authenticated;
revoke execute on function private.send_alert(text, text, text, text), private.new_notice(), private.new_meeting(), public.save_device(text, text, text), public.forget_device(text),
  public.alert_setup(text, text, text), public.take_alert(uuid), public.drop_devices(text[]) from public, anon, authenticated;
grant execute on function public.save_device(text, text, text), public.forget_device(text) to authenticated;
grant execute on function public.alert_setup(text, text, text), public.take_alert(uuid), public.drop_devices(text[]) to service_role;

notify pgrst, 'reload schema';
