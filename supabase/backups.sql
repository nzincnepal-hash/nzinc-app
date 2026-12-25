-- Keeps a copy of all information every night, for 30 days. Run once after replies.sql: Supabase, SQL Editor, paste, Run.
-- It deletes nothing. Running it again changes nothing: it stops with "already exists".
-- The copies are in this same Supabase project, so they undo mistakes. They do not replace Download backup in the app.
-- Photo files and passwords are not in the copies.

create extension if not exists pg_cron;

create table private.backups (day date primary key, data jsonb not null);
revoke all on private.backups from public, anon, authenticated;

create function private.back_up() returns void language plpgsql security definer set search_path = '' as $$
declare t text; rows jsonb; everything jsonb := '{}';
begin
  foreach t in array array['public.org', 'public.members', 'public.projects', 'public.meetings', 'public.tasks', 'public.updates', 'public.photos', 'public.notices', 'private.replies'] loop
    execute 'select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from ' || t || ' x' into rows;
    everything := everything || jsonb_build_object(split_part(t, '.', 2), rows);
  end loop;
  insert into private.backups values ((now() at time zone 'Asia/Kathmandu')::date, everything) on conflict (day) do update set data = excluded.data;
  delete from private.backups where day < (now() at time zone 'Asia/Kathmandu')::date - 30;
end $$;

-- Brings back one deleted project, meeting or notice from a day's copy, with what belonged to it. What still exists is not changed.
create function private.bring_back(from_day date, kind text, old_id int) returns text language plpgsql security definer set search_path = '' as $$
declare t text; copy jsonb; n int; total int := 0;
begin
  select data into strict copy from private.backups where day = from_day;
  if kind not in ('projects', 'meetings', 'notices') then raise exception 'Use projects, meetings or notices.'; end if;
  foreach t in array case kind when 'projects' then array['projects', 'tasks', 'updates'] else array[kind] end loop
    execute format('insert into public.%1$I overriding system value select r.* from jsonb_populate_recordset(null::public.%1$I, $1) r where %2$s = $2 on conflict do nothing',
      t, case when t = kind then 'r.id' else 'r.project_id' end) using copy -> t, old_id;
    get diagnostics n = row_count;
    total := total + n;
  end loop;
  return total || ' rows brought back';
end $$;
revoke execute on function private.back_up(), private.bring_back(date, text, int) from public, anon, authenticated;

select cron.schedule('nzinc-backup', '17 20 * * *', 'select private.back_up()'); -- 2:02 at night in Nepal
select private.back_up();
select 'Nightly backups are on.' as "Result";
