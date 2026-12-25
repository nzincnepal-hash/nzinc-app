-- Adds notice dates, a signature and a QR code on ID cards. Run once after notices.sql: Supabase, SQL Editor, paste, Run.
-- It deletes nothing. Running it again changes nothing: it stops with "already exists".

alter table public.org add column signature text;

alter table public.notices add column date date;
update public.notices set date = (created at time zone 'Asia/Kathmandu')::date;
-- Notices that began with a line such as "November 27, 2026" now keep that date in its own field.
update public.notices set date = to_date(substring(text from '^(\w+ \d{1,2}, \d{4})'), 'FMMonth DD, YYYY'), text = regexp_replace(text, '^\w+ \d{1,2}, \d{4}\s+', '')
  where text ~ '^(January|February|March|April|May|June|July|August|September|October|November|December) ([1-9]|[12]\d), \d{4}\s*\n\s*\S';
alter table public.notices alter column date set default (now() at time zone 'Asia/Kathmandu')::date, alter column date set not null;
grant insert (date), update (date) on public.notices to authenticated;

-- The QR code holds this random code, so nobody can look up members by guessing.
alter table public.members add column card uuid not null unique default gen_random_uuid();
create function public.check_card(code uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('org', o.name, 'full_name', o.full_name, 'id', m.id, 'name', m.name, 'position', m."position", 'active', m.active, 'valid_until', m.valid_until)
  from public.members m, public.org o where m.card = code
$$;
revoke execute on function public.check_card(uuid) from public;
grant execute on function public.check_card(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
select 'ID cards and dates are ready. Close the app and open it again.' as "Result";
