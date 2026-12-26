-- Lets an admin delete a member's account and personal details. Run once after backups.sql: Supabase, SQL Editor, paste, Run.
-- Running it changes no member. Running it again stops with "already exists".

create function public.delete_account(member_id int) returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not private.is_admin() then raise exception 'Only an admin can do this.'; end if;
  if member_id = private.me() then raise exception 'Another admin must delete your account.'; end if;
  select user_id into strict uid from public.members where id = member_id;
  delete from private.devices d where d.member_id = delete_account.member_id;
  delete from private.replies r where r.member_id = delete_account.member_id;
  -- The empty row stays, because projects, updates and photos point to it. The new card code makes printed ID cards unknown.
  update public.members set user_id = null, name = 'Former member', "position" = null, phone = null, email = null, address = null, blood = null, emergency = null,
    affiliation = null, education = null, interests = null, bio = null, joined = null, valid_until = null, photo = null, admin = false, active = false, card = gen_random_uuid()
    where id = member_id;
  delete from auth.users where id = uid;
end $$;
revoke execute on function public.delete_account(int) from public, anon, authenticated;
grant execute on function public.delete_account(int) to authenticated;

notify pgrst, 'reload schema';
select 'Deleting accounts is ready.' as "Result";
