-- ============================================================================
-- AGRODATA - Replace stored statistics tables with live query functions
-- ----------------------------------------------------------------------------
-- yield_statistics, livestock_statistics, fisheries_statistics and
-- aquaculture_statistics held only computed summaries of data that already
-- exists in the recorded-facts tables. Storing them duplicated that data, let it
-- go stale between recomputes, and needed a separate recompute step. They are
-- report outputs, not entities, so they are removed and the same summaries are
-- produced on demand by the SQL functions below.
--
-- The functions are SECURITY INVOKER, so Row Level Security applies exactly as
-- it does for a direct query: only an ACTIVE OMA profile gets any rows.
-- Nothing is dropped except the four summary tables, the recompute function
-- that filled them, and their policies.
-- ============================================================================

-- ---------- 1. Remove the stored summaries and their recompute -------------
drop function if exists public.apply_sector_statistics(period_type, jsonb, jsonb, jsonb, jsonb);
drop table if exists public.yield_statistics       cascade;
drop table if exists public.livestock_statistics   cascade;
drop table if exists public.fisheries_statistics   cascade;
drop table if exists public.aquaculture_statistics cascade;

-- ---------- 2. Period helpers ------------------------------------------------
create or replace function public.period_start_of(p_date date, p_period period_type)
returns date
language sql
immutable
as $$
  select case p_period
    when 'MONTHLY'   then date_trunc('month',   p_date)::date
    when 'QUARTERLY' then date_trunc('quarter', p_date)::date
    else                  date_trunc('year',    p_date)::date
  end;
$$;

create or replace function public.period_end_of(p_date date, p_period period_type)
returns date
language sql
immutable
as $$
  select case p_period
    when 'MONTHLY'   then (date_trunc('month',   p_date) + interval '1 month'   - interval '1 day')::date
    when 'QUARTERLY' then (date_trunc('quarter', p_date) + interval '3 months'  - interval '1 day')::date
    else                  (date_trunc('year',    p_date) + interval '1 year'    - interval '1 day')::date
  end;
$$;

-- ---------- 3. Crops: yield per crop, barangay, unit and period -------------
-- Yield and farmer count come from harvest records; area is counted once per
-- planting record that was harvested in the period (a planting harvested in
-- several batches must not have its area counted several times).
-- Harvest units are free text (kg, sacks, cavans, ...), so each unit is its own
-- row: adding kg to sacks would give a meaningless total and yield per hectare.
-- A planting harvested in two units appears in both rows, so each row's yield
-- per hectare is correct for its unit; do not add area across unit rows.
create or replace function public.crop_statistics(p_period period_type)
returns table (
  crop_id                   bigint,
  crop_name                 text,
  barangay                  text,
  unit                      text,
  period_start              date,
  period_end                date,
  total_area_planted        numeric,
  total_yield               numeric,
  average_yield_per_hectare numeric,
  farmer_count              bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with harvests as (
    select p.planting_id,
           p.crop_id,
           p.area_planted,
           f.barangay::text as barangay,
           f.farmer_id,
           coalesce(nullif(btrim(hi.unit), ''), 'kg') as unit,
           hi.quantity_harvested,
           public.period_start_of((hi.harvested_at at time zone 'Asia/Manila')::date, p_period) as ps
    from public.harvest_inventory hi
    join public.planting_records p   on p.planting_id = hi.planting_id
    left join public.farm_plots fp   on fp.plot_id = p.plot_id
    left join public.farms f         on f.farm_id = fp.farm_id
  ),
  yields as (
    select h.crop_id, h.barangay, h.unit, h.ps,
           sum(h.quantity_harvested)      as total_yield,
           count(distinct h.farmer_id)    as farmer_count
    from harvests h
    group by h.crop_id, h.barangay, h.unit, h.ps
  ),
  areas as (
    select d.crop_id, d.barangay, d.unit, d.ps, sum(d.area_planted) as total_area
    from (
      select distinct h.crop_id, h.barangay, h.unit, h.ps, h.planting_id, h.area_planted
      from harvests h
    ) d
    group by d.crop_id, d.barangay, d.unit, d.ps
  )
  select y.crop_id,
         c.crop_name::text,
         y.barangay,
         y.unit,
         y.ps,
         public.period_end_of(y.ps, p_period),
         round(coalesce(a.total_area, 0), 2),
         round(y.total_yield, 2),
         case when coalesce(a.total_area, 0) > 0
              then round(y.total_yield / a.total_area, 2) else 0 end,
         y.farmer_count
  from yields y
  join public.crops c on c.crop_id = y.crop_id
  left join areas a
    on a.crop_id = y.crop_id
   and a.ps = y.ps
   and a.unit = y.unit
   and a.barangay is not distinct from y.barangay
  order by y.ps desc, c.crop_name, y.barangay, y.unit;
$$;

-- ---------- 4. Livestock & poultry ------------------------------------------
-- Births, deaths, disposals and production are flows and are summed. Inventory
-- is a stock, so only the latest snapshot per producer within the period counts;
-- summing every snapshot would count the same animals repeatedly.
create or replace function public.livestock_statistics(p_period period_type)
returns table (
  species_id       bigint,
  species_name     text,
  category         text,
  barangay         text,
  period_start     date,
  period_end       date,
  total_inventory  numeric,
  total_births     numeric,
  total_deaths     numeric,
  total_disposed   numeric,
  total_production numeric
)
language sql
stable
security invoker
set search_path = public
as $$
  with recs as (
    select r.record_id, r.farmer_id, r.species_id,
           r.barangay::text as barangay,
           r.record_date, r.inventory_count, r.births, r.deaths, r.disposed, r.production_qty,
           public.period_start_of(r.record_date, p_period) as ps
    from public.livestock_records r
  ),
  flows as (
    select r.species_id, r.barangay, r.ps,
           sum(r.births)                       as births,
           sum(r.deaths)                       as deaths,
           sum(r.disposed)                     as disposed,
           sum(coalesce(r.production_qty, 0))  as production
    from recs r
    group by r.species_id, r.barangay, r.ps
  ),
  latest as (
    select distinct on (r.species_id, r.barangay, r.ps, r.farmer_id)
           r.species_id, r.barangay, r.ps, r.inventory_count
    from recs r
    order by r.species_id, r.barangay, r.ps, r.farmer_id, r.record_date desc, r.record_id desc
  ),
  stock as (
    select l.species_id, l.barangay, l.ps, sum(l.inventory_count) as inventory
    from latest l
    group by l.species_id, l.barangay, l.ps
  )
  select f.species_id,
         s.species_name::text,
         s.category::text,
         f.barangay,
         f.ps,
         public.period_end_of(f.ps, p_period),
         coalesce(k.inventory, 0),
         f.births,
         f.deaths,
         f.disposed,
         round(f.production, 2)
  from flows f
  join public.livestock_species s on s.species_id = f.species_id
  left join stock k
    on k.species_id = f.species_id
   and k.ps = f.ps
   and k.barangay is not distinct from f.barangay
  order by f.ps desc, s.species_name, f.barangay;
$$;

-- ---------- 5. Fisheries ------------------------------------------------------
-- Grouped by unit so catch recorded in different units (kg, pieces, ...) is
-- never added into one meaningless total.
create or replace function public.fisheries_statistics(p_period period_type)
returns table (
  subsector     text,
  species_name  text,
  unit          text,
  period_start  date,
  period_end    date,
  total_catch   numeric,
  catch_records bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select c.subsector::text,
         c.species_name::text,
         coalesce(nullif(btrim(c.unit), ''), 'kg'),
         public.period_start_of(c.catch_date, p_period),
         public.period_end_of(c.catch_date, p_period),
         round(sum(c.quantity), 2),
         count(*)
  from public.fish_catch c
  group by c.subsector, c.species_name,
           coalesce(nullif(btrim(c.unit), ''), 'kg'),
           public.period_start_of(c.catch_date, p_period),
           public.period_end_of(c.catch_date, p_period)
  order by 4 desc, 1, 2, 3;
$$;

-- ---------- 6. Aquaculture ----------------------------------------------------
-- Cycles are bucketed by the period of their stocking date (a stocking cohort),
-- grouped by species, site type and unit, with cycle counts split by status.
create or replace function public.aquaculture_statistics(p_period period_type)
returns table (
  species_name     text,
  site_type        text,
  unit             text,
  period_start     date,
  period_end       date,
  total_stocked    numeric,
  total_harvested  numeric,
  active_cycles    bigint,
  harvested_cycles bigint,
  lost_cycles      bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(nullif(btrim(ac.species_name), ''), 'Unspecified'),
         s.site_type::text,
         coalesce(nullif(btrim(ac.unit), ''), 'kg'),
         public.period_start_of(ac.stocking_date, p_period),
         public.period_end_of(ac.stocking_date, p_period),
         round(sum(coalesce(ac.stocking_qty, 0)), 2),
         round(sum(coalesce(ac.harvest_qty, 0)), 2),
         count(*) filter (where ac.status not in ('HARVESTED', 'LOST')),
         count(*) filter (where ac.status = 'HARVESTED'),
         count(*) filter (where ac.status = 'LOST')
  from public.aquaculture_cycles ac
  left join public.aquaculture_sites s on s.site_id = ac.site_id
  group by 1, 2, 3, 4, 5
  order by 4 desc, 1, 2, 3;
$$;

-- Same hardening as the other functions: signed-in users only.
do $$
declare f text;
begin
  foreach f in array array[
    'period_start_of(date, period_type)',
    'period_end_of(date, period_type)',
    'crop_statistics(period_type)',
    'livestock_statistics(period_type)',
    'fisheries_statistics(period_type)',
    'aquaculture_statistics(period_type)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- 7. Backup & restore no longer know the dropped tables -----------
create or replace function public.resync_identity_sequences()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  cols text[][] := array[
    array['user_roles','role_id'],
    array['users','user_id'],
    array['farmers','farmer_id'],
    array['farms','farm_id'],
    array['farm_plots','plot_id'],
    array['crops','crop_id'],
    array['planting_records','planting_id'],
    array['harvest_inventory','inventory_id'],
    array['audit_logs','log_id'],
    array['livestock_species','species_id'],
    array['livestock_records','record_id'],
    array['fisherfolk','fisherfolk_id'],
    array['fish_catch','catch_id'],
    array['aquaculture_sites','site_id'],
    array['aquaculture_cycles','cycle_id'],
    array['measurement_units','unit_id'],
    array['aquatic_species','aqua_species_id']
  ];
  c text[];
  seq text;
  maxid bigint;
begin
  if not public.is_admin() then
    raise exception 'Only the Municipal Agriculturalist may resync identity sequences.'
      using errcode = '42501';
  end if;

  foreach c slice 1 in array cols loop
    seq := pg_get_serial_sequence('public.' || c[1], c[2]);
    execute format('select max(%I) from public.%I', c[2], c[1]) into maxid;
    perform setval(seq, coalesce(maxid, 1), maxid is not null);
  end loop;
end $$;

revoke all on function public.resync_identity_sequences() from public, anon;
grant execute on function public.resync_identity_sequences() to authenticated;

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
    array['livestock_species','species_id'],
    array['livestock_records','record_id'],
    array['fisherfolk','fisherfolk_id'],
    array['fish_catch','catch_id'],
    array['aquaculture_sites','site_id'],
    array['aquaculture_cycles','cycle_id'],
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

  -- Tables in a backup that this version does not know (for example the old
  -- *_statistics summaries) are ignored: those summaries are now computed live.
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

  perform public.resync_identity_sequences();

  return result;
end $$;

revoke all on function public.restore_backup(jsonb) from public, anon;
grant execute on function public.restore_backup(jsonb) to authenticated;
