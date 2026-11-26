-- ============================================================================
-- AGRODATA - Dashboard figures computed in SQL, keeping units separate
-- ----------------------------------------------------------------------------
-- The dashboard used to download every planting, harvest, livestock, catch and
-- aquaculture row to the browser just to add a few columns together. That got
-- slower as the tables grew, and it summed quantities recorded in different
-- units (100 kg + 40 pieces shown as "140").
--
-- Two functions now return everything the dashboard shows:
--   dashboard_summary()    - the headline counts and totals
--   dashboard_breakdowns() - the data behind each dashboard chart
-- Harvest, fish catch and aquaculture quantities are returned per unit with a
-- record count, so the page can show each unit on its own instead of adding
-- them together. Units are trimmed, and a blank unit counts as 'kg', the same
-- rule the statistics functions (0016) and the reports use.
--
-- Both are SECURITY INVOKER: Row Level Security applies exactly as for a direct
-- query, so only an ACTIVE OMA profile gets any figures.
-- ============================================================================

create or replace function public.dashboard_summary()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'farmer_count',     (select count(*) from public.farmers),
    'farm_count',       (select count(*) from public.farms),
    'crop_count',       (select count(*) from public.crops),
    'active_plantings', (select count(*) from public.planting_records
                          where planting_status = 'PLANTED'),
    'total_area_planted',
      (select coalesce(round(sum(area_planted), 2), 0) from public.planting_records),
    -- Inventory is a stock: only the latest snapshot per holding (producer +
    -- species + barangay) counts, never the sum of repeated snapshots.
    'animal_inventory',
      (select coalesce(sum(l.inventory_count), 0)
       from (
         select distinct on (farmer_id, species_id, barangay) inventory_count
         from public.livestock_records
         order by farmer_id, species_id, barangay, record_date desc, record_id desc
       ) l),
    'total_yield',
      (select coalesce(jsonb_agg(jsonb_build_object('unit', u, 'total', t, 'records', n)
                                 order by n desc, u), '[]'::jsonb)
       from (
         select coalesce(nullif(btrim(unit), ''), 'kg') as u,
                round(sum(quantity_harvested), 2)     as t,
                count(*)                               as n
         from public.harvest_inventory
         group by 1
       ) x),
    'fish_catch',
      (select coalesce(jsonb_agg(jsonb_build_object('unit', u, 'total', t, 'records', n)
                                 order by n desc, u), '[]'::jsonb)
       from (
         select coalesce(nullif(btrim(unit), ''), 'kg') as u,
                round(sum(quantity), 2)                as t,
                count(*)                               as n
         from public.fish_catch
         group by 1
       ) x),
    'aquaculture_harvest',
      (select coalesce(jsonb_agg(jsonb_build_object('unit', u, 'total', t, 'records', n)
                                 order by n desc, u), '[]'::jsonb)
       from (
         select coalesce(nullif(btrim(unit), ''), 'kg') as u,
                round(sum(harvest_qty), 2)             as t,
                count(*)                               as n
         from public.aquaculture_cycles
         where harvest_qty is not null
         group by 1
       ) x)
  );
$$;

create or replace function public.dashboard_breakdowns()
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    -- Harvested quantity per crop and unit.
    'yield_by_crop',
      (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'unit', u, 'total', t, 'records', n)
                                 order by t desc, name), '[]'::jsonb)
       from (
         select coalesce(c.crop_name::text, 'Unknown')            as name,
                coalesce(nullif(btrim(hi.unit), ''), 'kg')        as u,
                round(sum(hi.quantity_harvested), 2)              as t,
                count(*)                                          as n
         from public.harvest_inventory hi
         left join public.planting_records p on p.planting_id = hi.planting_id
         left join public.crops c            on c.crop_id = p.crop_id
         group by 1, 2
       ) x),
    -- Area planted (ha) per barangay.
    'area_by_barangay',
      (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'total', t)
                                 order by t desc, name), '[]'::jsonb)
       from (
         select coalesce(f.barangay::text, 'Unknown') as name,
                round(sum(p.area_planted), 2)         as t
         from public.planting_records p
         left join public.farm_plots fp on fp.plot_id = p.plot_id
         left join public.farms f       on f.farm_id = fp.farm_id
         group by 1
       ) x),
    -- Harvested quantity per year (Philippine time) and unit.
    'yield_trend',
      (select coalesce(jsonb_agg(jsonb_build_object('period', period, 'unit', u, 'total', t, 'records', n)
                                 order by period, u), '[]'::jsonb)
       from (
         select extract(year from (hi.harvested_at at time zone 'Asia/Manila'))::int::text as period,
                coalesce(nullif(btrim(hi.unit), ''), 'kg') as u,
                round(sum(hi.quantity_harvested), 2)       as t,
                count(*)                                   as n
         from public.harvest_inventory hi
         group by 1, 2
       ) x),
    -- Area planted (ha) per planting year.
    'area_trend',
      (select coalesce(jsonb_agg(jsonb_build_object('period', period, 'total', t)
                                 order by period), '[]'::jsonb)
       from (
         select extract(year from p.planting_date)::int::text as period,
                round(sum(p.area_planted), 2)                as t
         from public.planting_records p
         group by 1
       ) x),
    -- Current inventory per species: latest snapshot per holding.
    'livestock_by_species',
      (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'total', t)
                                 order by t desc, name), '[]'::jsonb)
       from (
         select coalesce(s.species_name::text, 'Unknown') as name,
                sum(l.inventory_count)                    as t
         from (
           select distinct on (farmer_id, species_id, barangay) species_id, inventory_count
           from public.livestock_records
           order by farmer_id, species_id, barangay, record_date desc, record_id desc
         ) l
         left join public.livestock_species s on s.species_id = l.species_id
         group by 1
       ) x),
    -- Fish catch per municipal subsector and unit.
    'fish_catch_by_subsector',
      (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'unit', u, 'total', t, 'records', n)
                                 order by t desc, name), '[]'::jsonb)
       from (
         select subsector::text                          as name,
                coalesce(nullif(btrim(unit), ''), 'kg')  as u,
                round(sum(quantity), 2)                  as t,
                count(*)                                 as n
         from public.fish_catch
         group by 1, 2
       ) x),
    -- Aquaculture harvest per species and unit (harvested cycles only).
    'aquaculture_by_species',
      (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'unit', u, 'total', t, 'records', n)
                                 order by t desc, name), '[]'::jsonb)
       from (
         select coalesce(nullif(btrim(species_name), ''), 'Unspecified') as name,
                coalesce(nullif(btrim(unit), ''), 'kg')                 as u,
                round(sum(harvest_qty), 2)                              as t,
                count(*)                                                as n
         from public.aquaculture_cycles
         where harvest_qty is not null
         group by 1, 2
       ) x)
  );
$$;

revoke all on function public.dashboard_summary()    from public, anon;
revoke all on function public.dashboard_breakdowns() from public, anon;
grant execute on function public.dashboard_summary()    to authenticated;
grant execute on function public.dashboard_breakdowns() to authenticated;
