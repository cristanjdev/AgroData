-- ============================================================================
-- AGRODATA - Audit integrity, admin safeguards, and atomic restore
-- ----------------------------------------------------------------------------
-- 1. is_admin() now requires an ACTIVE account. Previously a deactivated
--    Municipal Agriculturalist kept every admin-only RLS privilege (user and
--    role management) even though they were locked out of the data tables.
-- 2. Audit trail integrity:
--      * audit_logs can only be READ by the Municipal Agriculturalist
--        (the Audit Logs screen is admin-only; staff never needed it).
--      * Audit rows are written by the browser, so the actor is now enforced
--        by a trigger: for non-admin callers user_id is forced to the caller's
--        own profile and created_at to now(). Staff can no longer attribute
--        an entry to someone else or backdate it. Admins are exempt only so a
--        backup restore can re-insert historical rows unchanged.
-- 3. The system can no longer be left without an active Municipal
--    Agriculturalist (deactivating, demoting, or deleting the last one is
--    rejected).
-- 4. Stored statistics (yield/livestock/fisheries/aquaculture) are summaries
--    produced by the admin-only recompute. Only the Municipal Agriculturalist
--    may write them; any active user may still read them.
-- 5. restore_backup(jsonb): restores every table in ONE transaction, so a
--    failure part-way no longer leaves the database half-restored.
-- ============================================================================

-- ---------- 1. is_admin requires an active account ---------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.users u
    join public.user_roles r on r.role_id = u.role_id
    where u.auth_id = auth.uid()
      and u.account_status = 'ACTIVE'
      and r.role_name = 'Municipal Agriculturalist'
  );
$$;

-- ---------- 2. Audit trail integrity -----------------------------------------
drop policy if exists "audit_read" on public.audit_logs;
create policy "audit_read" on public.audit_logs for select using (public.is_admin());

create or replace function public.audit_logs_enforce_actor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    new.user_id    := (select u.user_id from public.users u where u.auth_id = auth.uid() limit 1);
    new.created_at := now();
  end if;
  return new;
end $$;

revoke all on function public.audit_logs_enforce_actor() from public, anon, authenticated;

drop trigger if exists trg_audit_logs_enforce_actor on public.audit_logs;
create trigger trg_audit_logs_enforce_actor
  before insert on public.audit_logs
  for each row execute function public.audit_logs_enforce_actor();

-- ---------- 3. Never leave the system without an active administrator --------
create or replace function public.protect_last_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  admin_role bigint;
  remaining  int;
begin
  select role_id into admin_role
  from public.user_roles where role_name = 'Municipal Agriculturalist';

  if old.role_id is distinct from admin_role or old.account_status <> 'ACTIVE' then
    return case tg_op when 'DELETE' then old else new end;
  end if;

  -- An UPDATE that keeps the account an active administrator is always fine.
  if tg_op = 'UPDATE'
     and new.role_id = old.role_id
     and new.account_status = 'ACTIVE' then
    return new;
  end if;

  select count(*) into remaining
  from public.users
  where role_id = admin_role
    and account_status = 'ACTIVE'
    and user_id <> old.user_id;

  if remaining = 0 then
    raise exception 'At least one active Municipal Agriculturalist account must remain.'
      using errcode = '23514';
  end if;

  return case tg_op when 'DELETE' then old else new end;
end $$;

revoke all on function public.protect_last_admin() from public, anon, authenticated;

drop trigger if exists trg_protect_last_admin on public.users;
create trigger trg_protect_last_admin
  before update or delete on public.users
  for each row execute function public.protect_last_admin();

-- ---------- 4. Stored statistics are admin-written ---------------------------
do $$
declare
  t text;
  stat_tables text[] := array[
    'yield_statistics','livestock_statistics',
    'fisheries_statistics','aquaculture_statistics'
  ];
begin
  foreach t in array stat_tables loop
    execute format('drop policy if exists "auth_insert_%1$s" on public.%1$s;', t);
    execute format('drop policy if exists "auth_update_%1$s" on public.%1$s;', t);
    execute format('drop policy if exists "auth_delete_%1$s" on public.%1$s;', t);

    execute format('create policy "admin_insert_%1$s" on public.%1$s for insert with check (public.is_admin());', t);
    execute format('create policy "admin_update_%1$s" on public.%1$s for update using (public.is_admin());', t);
    execute format('create policy "admin_delete_%1$s" on public.%1$s for delete using (public.is_admin());', t);
  end loop;
end $$;

-- ---------- 5. Atomic restore -------------------------------------------------
-- SECURITY INVOKER so RLS still applies to every write; additionally gated to
-- the Municipal Agriculturalist. The function body is one transaction: any
-- error rolls back every table. Only the columns present in the backup are
-- written, so backups from older versions (before a column existed) still
-- restore and the missing columns take their defaults.
create or replace function public.restore_backup(p_data jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  spec text[][] := array[
    array['user_roles','role_id'],
    array['users','user_id'],
    array['measurement_units','unit_id'],
    array['aquatic_species','aqua_species_id'],
    array['farmers','farmer_id'],
    array['crops','crop_id'],
    array['farms','farm_id'],
    array['farm_plots','plot_id'],
    array['planting_records','planting_id'],
    array['harvest_inventory','inventory_id'],
    array['yield_statistics','stat_id'],
    array['livestock_species','species_id'],
    array['livestock_records','record_id'],
    array['fisherfolk','fisherfolk_id'],
    array['fish_catch','catch_id'],
    array['aquaculture_sites','site_id'],
    array['aquaculture_cycles','cycle_id'],
    array['livestock_statistics','stat_id'],
    array['fisheries_statistics','stat_id'],
    array['aquaculture_statistics','stat_id'],
    array['audit_logs','log_id']
  ];
  s        text[];
  tbl      text;
  pk       text;
  rows     jsonb;
  cols     text;
  setlist  text;
  n        int;
  result   jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only the Municipal Agriculturalist may restore a backup.'
      using errcode = '42501';
  end if;

  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'Backup data must be a JSON object keyed by table name.';
  end if;

  foreach s slice 1 in array spec loop
    tbl  := s[1];
    pk   := s[2];
    rows := coalesce(p_data -> tbl, '[]'::jsonb);

    if jsonb_typeof(rows) <> 'array' then
      raise exception 'Backup table "%" must be an array of rows.', tbl;
    end if;

    if jsonb_array_length(rows) = 0 then
      result := result || jsonb_build_object(tbl, 0);
      continue;
    end if;

    -- Columns that exist on the table AND appear in at least one backup row.
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum),
           string_agg(format('%1$I = excluded.%1$I', a.attname), ', ' order by a.attnum)
             filter (where a.attname <> pk)
      into cols, setlist
    from pg_attribute a
    where a.attrelid = format('public.%I', tbl)::regclass
      and a.attnum > 0
      and not a.attisdropped
      and a.attgenerated = ''
      and exists (
        select 1 from jsonb_array_elements(rows) e where jsonb_exists(e, a.attname::text)
      );

    execute format(
      'insert into public.%1$I (%2$s) select %2$s from jsonb_populate_recordset(null::public.%1$I, $1) on conflict (%3$I) %4$s',
      tbl, cols, pk,
      case when tbl = 'audit_logs' or setlist is null
           then 'do nothing'
           else 'do update set ' || setlist end
    ) using rows;

    get diagnostics n = row_count;
    result := result || jsonb_build_object(tbl, n);
  end loop;

  -- Advance identity sequences past the restored IDs (admin-checked itself).
  perform public.resync_identity_sequences();

  return result;
end $$;

revoke all on function public.restore_backup(jsonb) from public, anon;
grant execute on function public.restore_backup(jsonb) to authenticated;
