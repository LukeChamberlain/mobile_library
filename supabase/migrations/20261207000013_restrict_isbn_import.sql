-- Only the project owner can run the bulk ISBN catalog importer.
-- This uses the authenticated email claim so the allowlist does not depend on
-- a user ID changing between development and production projects.
create or replace function public.is_isbn_import_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) = 'lukechamberlain64@gmail.com';
$$;

create or replace function public.require_isbn_import_admin()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_isbn_import_admin() then
    raise exception 'Only the Blue Ribbon administrator can import ISBN files.'
      using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.is_isbn_import_admin() from public;
revoke all on function public.require_isbn_import_admin() from public;
grant execute on function public.is_isbn_import_admin() to authenticated;
grant execute on function public.require_isbn_import_admin() to authenticated;
