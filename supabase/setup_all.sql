-- !!! LEGACY BOOTSTRAP - READ BEFORE RUNNING !!!
-- This script DROPS the AGRODATA tables listed below (and all their data) and
-- recreates the original crop-era schema. It predates migrations 0004 and
-- 0006-0015 (sector tables, security hardening, backup/restore, audit
-- integrity). Never run it against a database that contains data. For a new
-- project, run the numbered files in supabase/migrations in order instead.
-- ============================================================================
-- ============================================================================
-- AGRODATA - COMPLETE SETUP SCRIPT (run once in Supabase SQL Editor)
-- This combines schema + RLS policies + seed data. Paste the whole file into
-- Supabase Studio -> SQL Editor -> New query -> Run.
-- Safe to re-run: it drops existing AGRODATA tables/types first.
-- ============================================================================

-- ---------- Clean slate (idempotent) ----------------------------------------
drop table if exists public.audit_logs        cascade;
drop table if exists public.yield_statistics  cascade;
drop table if exists public.harvest_inventory cascade;
drop table if exists public.planting_records  cascade;
drop table if exists public.crops             cascade;
drop table if exists public.farm_plots        cascade;
drop table if exists public.farms             cascade;
drop table if exists public.farmers           cascade;
drop table if exists public.users             cascade;
drop table if exists public.user_roles        cascade;

drop type if exists account_status  cascade;
drop type if exists sex_type         cascade;
drop type if exists soil_type        cascade;
drop type if exists irrigation_type  cascade;
drop type if exists plot_status      cascade;
drop type if exists planting_status  cascade;
drop type if exists period_type      cascade;

-- ---------- Enumerated types -------------------------------------------------
create type account_status as enum ('ACTIVE', 'INACTIVE');
create type sex_type as enum ('MALE', 'FEMALE');
create type soil_type as enum ('CLAY', 'LOAM', 'SANDY');
create type irrigation_type as enum ('RAINFED', 'IRRIGATED');
create type plot_status as enum ('ACTIVE', 'FALLOW');
create type planting_status as enum ('PLANTED', 'HARVESTED', 'SPOILED');
create type period_type as enum ('MONTHLY', 'QUARTERLY', 'YEARLY');

-- ---------- Tables -----------------------------------------------------------
create table public.user_roles (
  role_id     bigint generated always as identity primary key,
  role_name   varchar(50)  not null unique,
  description varchar(255)
);

create table public.users (
  user_id        bigint generated always as identity primary key,
  auth_id        uuid unique references auth.users (id) on delete set null,
  role_id        bigint references public.user_roles (role_id),
  first_name     varchar(100) not null,
  last_name      varchar(100) not null,
  email          varchar(100) not null unique,
  username       varchar(50)  not null unique,
  account_status account_status not null default 'ACTIVE',
  created_at     timestamptz not null default now()
);

create table public.farmers (
  farmer_id         bigint generated always as identity primary key,
  user_id           bigint references public.users (user_id) on delete set null,
  first_name        varchar(50)  not null,
  last_name         varchar(50)  not null,
  sex               sex_type     not null,
  birthdate         date         not null,
  contact_no        varchar(15)  not null,
  address           varchar(255) not null,
  barangay          varchar(100) not null,
  registration_date timestamptz  not null default now(),
  unique (first_name, last_name, birthdate, barangay)
);

create table public.farms (
  farm_id         bigint generated always as identity primary key,
  farmer_id       bigint not null references public.farmers (farmer_id) on delete cascade,
  farm_name       varchar(100) not null,
  barangay        varchar(100) not null,
  total_area      numeric(10,2),
  soil_type       soil_type,
  irrigation_type irrigation_type
);

create table public.farm_plots (
  plot_id     bigint generated always as identity primary key,
  farm_id     bigint not null references public.farms (farm_id) on delete cascade,
  plot_number varchar(100) not null,
  plot_size   numeric(10,2) not null,
  status      plot_status not null default 'ACTIVE'
);

create table public.crops (
  crop_id               bigint generated always as identity primary key,
  crop_name             varchar(100) not null unique,
  crop_category         varchar(100),
  expected_harvest_days int
);

create table public.planting_records (
  planting_id           bigint generated always as identity primary key,
  plot_id               bigint not null references public.farm_plots (plot_id) on delete cascade,
  crop_id               bigint not null references public.crops (crop_id),
  planting_date         date not null,
  expected_harvest_date date,
  actual_harvest_date   date,
  area_planted          numeric(10,2) not null,
  quantity_planted      int,
  planting_unit         varchar(50) not null,
  planting_status       planting_status not null default 'PLANTED'
);

create table public.harvest_inventory (
  inventory_id       bigint generated always as identity primary key,
  planting_id        bigint not null references public.planting_records (planting_id) on delete cascade,
  quantity_harvested numeric(10,2) not null,
  unit               varchar(50) not null,
  harvested_at       timestamptz not null default now()
);

create table public.yield_statistics (
  stat_id                   bigint generated always as identity primary key,
  crop_id                   bigint not null references public.crops (crop_id) on delete cascade,
  barangay                  varchar(100),
  period_type               period_type not null,
  period_start              date not null,
  period_end                date not null,
  total_area_planted        numeric(10,2),
  total_yield               numeric(10,2),
  average_yield_per_hectare numeric(10,2),
  farmer_count              int,
  computed_at               timestamptz not null default now()
);

create table public.audit_logs (
  log_id     bigint generated always as identity primary key,
  user_id    bigint references public.users (user_id) on delete set null,
  action     varchar(100) not null,
  entity     varchar(100),
  entity_id  varchar(100),
  details    text,
  created_at timestamptz not null default now()
);

-- ---------- Indexes ----------------------------------------------------------
create index idx_farmers_barangay  on public.farmers (barangay);
create index idx_farms_farmer       on public.farms (farmer_id);
create index idx_plots_farm          on public.farm_plots (farm_id);
create index idx_planting_plot       on public.planting_records (plot_id);
create index idx_planting_crop       on public.planting_records (crop_id);
create index idx_planting_date       on public.planting_records (planting_date);
create index idx_harvest_planting    on public.harvest_inventory (planting_id);
create index idx_yieldstats_crop     on public.yield_statistics (crop_id);
create index idx_audit_user          on public.audit_logs (user_id);
create index idx_audit_created       on public.audit_logs (created_at);

-- ---------- RLS helper functions --------------------------------------------
create or replace function public.current_role_name()
returns text language sql stable security definer set search_path = public as $$
  select r.role_name
  from public.users u
  join public.user_roles r on r.role_id = u.role_id
  where u.auth_id = auth.uid()
  limit 1;
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_role_name() = 'Municipal Agriculturalist', false);
$$;

-- True only when the logged-in auth user has an ACTIVE profile in public.users.
-- Used to gate data access so a bare auth signup (no profile) sees nothing.
create or replace function public.has_active_profile()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.users u
    where u.auth_id = auth.uid() and u.account_status = 'ACTIVE'
  );
$$;

-- ---------- Enable RLS -------------------------------------------------------
alter table public.user_roles        enable row level security;
alter table public.users             enable row level security;
alter table public.farmers           enable row level security;
alter table public.farms             enable row level security;
alter table public.farm_plots        enable row level security;
alter table public.crops             enable row level security;
alter table public.planting_records  enable row level security;
alter table public.harvest_inventory enable row level security;
alter table public.yield_statistics  enable row level security;
alter table public.audit_logs        enable row level security;

-- ---------- Policies: agricultural data (requires an ACTIVE OMA profile) ----
do $$
declare
  t text;
  data_tables text[] := array[
    'farmers','farms','farm_plots','crops',
    'planting_records','harvest_inventory','yield_statistics'
  ];
begin
  foreach t in array data_tables loop
    execute format($f$
      create policy "auth_read_%1$s"   on public.%1$s for select using (public.has_active_profile());
      create policy "auth_insert_%1$s" on public.%1$s for insert with check (public.has_active_profile());
      create policy "auth_update_%1$s" on public.%1$s for update using (public.has_active_profile());
      create policy "auth_delete_%1$s" on public.%1$s for delete using (public.has_active_profile());
    $f$, t);
  end loop;
end $$;

create policy "roles_read"  on public.user_roles for select using (public.has_active_profile());
create policy "roles_write" on public.user_roles for all
  using (public.is_admin()) with check (public.is_admin());

create policy "users_read_self_or_admin" on public.users for select
  using (auth_id = auth.uid() or public.is_admin());
create policy "users_admin_write" on public.users for all
  using (public.is_admin()) with check (public.is_admin());

create policy "audit_read"   on public.audit_logs for select using (public.has_active_profile());
create policy "audit_insert" on public.audit_logs for insert with check (public.has_active_profile());

-- ---------- Seed data --------------------------------------------------------
insert into public.user_roles (role_name, description) values
  ('Municipal Agriculturalist', 'Administrator with full access including user and role management, backup, and audit logs.'),
  ('OMA Staff', 'Office staff who manage farmer profiles, land records, crop data, reports, and analytics.')
on conflict (role_name) do nothing;

insert into public.crops (crop_name, crop_category, expected_harvest_days) values
  ('Rice (Palay)',  'Cereal',       110),
  ('Yellow Corn',   'Cereal',       95),
  ('White Corn',    'Cereal',       95),
  ('Coconut',       'Plantation',   2555),
  ('Banana',        'Fruit',        300),
  ('Cassava',       'Root Crop',    270),
  ('Sweet Potato',  'Root Crop',    120),
  ('Tomato',        'Vegetable',    75),
  ('Eggplant',      'Vegetable',    70),
  ('Coffee',        'Plantation',   1095)
on conflict (crop_name) do nothing;

-- ============================================================================
-- NEXT: create your first admin login
-- 1) Supabase Studio -> Authentication -> Users -> Add user
--    (email + password, e.g. admin@kinoguitan.gov.ph). Copy its UUID.
-- 2) Replace the UUID below and run this insert:
--
-- insert into public.users (auth_id, role_id, first_name, last_name, email, username)
-- values (
--   'PASTE-AUTH-UUID-HERE',
--   (select role_id from public.user_roles where role_name = 'Municipal Agriculturalist'),
--   'Maria', 'Santos', 'admin@kinoguitan.gov.ph', 'admin'
-- );
-- ============================================================================

-- ============================================================================
-- Backup & Restore support (identity columns settable for ID-preserving restore)
-- ============================================================================
alter table public.user_roles        alter column role_id     set generated by default;
alter table public.users             alter column user_id     set generated by default;
alter table public.farmers           alter column farmer_id   set generated by default;
alter table public.farms             alter column farm_id     set generated by default;
alter table public.farm_plots        alter column plot_id     set generated by default;
alter table public.crops             alter column crop_id     set generated by default;
alter table public.planting_records  alter column planting_id set generated by default;
alter table public.harvest_inventory alter column inventory_id set generated by default;
alter table public.yield_statistics  alter column stat_id     set generated by default;
alter table public.audit_logs        alter column log_id      set generated by default;

create or replace function public.resync_identity_sequences()
returns void language plpgsql security definer set search_path = public as $$
declare
  cols text[][] := array[
    array['user_roles','role_id'], array['users','user_id'],
    array['farmers','farmer_id'], array['farms','farm_id'],
    array['farm_plots','plot_id'], array['crops','crop_id'],
    array['planting_records','planting_id'], array['harvest_inventory','inventory_id'],
    array['yield_statistics','stat_id'], array['audit_logs','log_id']
  ];
  c text[]; seq text; maxid bigint;
begin
  foreach c slice 1 in array cols loop
    seq := pg_get_serial_sequence('public.' || c[1], c[2]);
    execute format('select max(%I) from public.%I', c[2], c[1]) into maxid;
    perform setval(seq, coalesce(maxid, 1), maxid is not null);
  end loop;
end $$;

grant execute on function public.resync_identity_sequences() to authenticated;
-- ============================================================================
-- AGRODATA - Livestock/Poultry & Fisheries/Aquaculture expansion
-- Adds sector-specific records that reference the existing `farmers` table as
-- the unified agricultural-producer registry (a farmer may also be a raiser or
-- fisherfolk). Crops remain unchanged.
-- ============================================================================

-- ---------- Enumerated types -------------------------------------------------
create type livestock_category as enum ('LIVESTOCK', 'POULTRY');
create type animal_product_type as enum ('MEAT', 'MILK', 'EGGS', 'OTHER');
create type fishing_involvement as enum ('FULL_TIME', 'PART_TIME');
create type fisheries_subsector as enum ('MARINE_MUNICIPAL', 'INLAND_MUNICIPAL');
create type aqua_site_type as enum ('POND', 'CAGE', 'TANK', 'PEN');
create type water_environment as enum ('FRESHWATER', 'BRACKISH', 'MARINE');
create type aqua_cycle_status as enum ('STOCKED', 'HARVESTED', 'LOST');

-- ---------- Livestock & Poultry ---------------------------------------------
-- Reference catalog of animal species (analogous to `crops`).
create table public.livestock_species (
  species_id      bigint generated always as identity primary key,
  species_name    varchar(100) not null unique,
  category        livestock_category not null,
  primary_product varchar(100)
);

-- Periodic animal record per producer + species + barangay: inventory on a
-- reference date plus births/deaths/dispositions and optional production output.
create table public.livestock_records (
  record_id       bigint generated always as identity primary key,
  farmer_id       bigint not null references public.farmers (farmer_id) on delete cascade,
  species_id      bigint not null references public.livestock_species (species_id),
  barangay        varchar(100) not null,
  record_date     date not null,
  inventory_count int not null default 0 check (inventory_count >= 0),
  births          int not null default 0 check (births >= 0),
  deaths          int not null default 0 check (deaths >= 0),
  disposed        int not null default 0 check (disposed >= 0),
  production_type animal_product_type,
  production_qty  numeric(10,2) check (production_qty is null or production_qty >= 0),
  production_unit varchar(50),
  notes           text
);

-- ---------- Fisheries (capture) ---------------------------------------------
-- Sector profile attached 1:1 to a producer who engages in municipal fishing.
create table public.fisherfolk (
  fisherfolk_id bigint generated always as identity primary key,
  farmer_id     bigint not null unique references public.farmers (farmer_id) on delete cascade,
  barangay      varchar(100) not null,
  involvement   fishing_involvement not null default 'FULL_TIME',
  vessel_type   varchar(100),
  gear_type     varchar(100),
  registered_at timestamptz not null default now()
);

-- Fish catch records by date, subsector, species, quantity, unit.
create table public.fish_catch (
  catch_id      bigint generated always as identity primary key,
  fisherfolk_id bigint not null references public.fisherfolk (fisherfolk_id) on delete cascade,
  catch_date    date not null,
  subsector     fisheries_subsector not null default 'MARINE_MUNICIPAL',
  species_name  varchar(100) not null,
  quantity      numeric(10,2) not null check (quantity >= 0),
  unit          varchar(50) not null default 'kg',
  notes         text
);

-- ---------- Aquaculture ------------------------------------------------------
create table public.aquaculture_sites (
  site_id           bigint generated always as identity primary key,
  farmer_id         bigint not null references public.farmers (farmer_id) on delete cascade,
  site_name         varchar(100) not null,
  barangay          varchar(100) not null,
  site_type         aqua_site_type not null default 'POND',
  water_environment water_environment not null default 'FRESHWATER',
  area_size         numeric(10,2) check (area_size is null or area_size >= 0)
);

-- Managed stocking-to-harvest cycle for a species at an aquaculture site.
create table public.aquaculture_cycles (
  cycle_id      bigint generated always as identity primary key,
  site_id       bigint not null references public.aquaculture_sites (site_id) on delete cascade,
  species_name  varchar(100) not null,
  stocking_date date not null,
  stocking_qty  numeric(10,2) check (stocking_qty is null or stocking_qty >= 0),
  harvest_date  date,
  harvest_qty   numeric(10,2) check (harvest_qty is null or harvest_qty >= 0),
  unit          varchar(50) not null default 'kg',
  status        aqua_cycle_status not null default 'STOCKED',
  -- Consistency: harvest cannot precede stocking.
  check (harvest_date is null or harvest_date >= stocking_date)
);

-- ---------- Indexes ----------------------------------------------------------
create index idx_livestock_records_farmer  on public.livestock_records (farmer_id);
create index idx_livestock_records_species on public.livestock_records (species_id);
create index idx_livestock_records_date    on public.livestock_records (record_date);
create index idx_livestock_records_brgy    on public.livestock_records (barangay);
create index idx_fisherfolk_farmer         on public.fisherfolk (farmer_id);
create index idx_fish_catch_fisherfolk     on public.fish_catch (fisherfolk_id);
create index idx_fish_catch_date           on public.fish_catch (catch_date);
create index idx_aqua_sites_farmer         on public.aquaculture_sites (farmer_id);
create index idx_aqua_cycles_site          on public.aquaculture_cycles (site_id);
create index idx_aqua_cycles_stocking      on public.aquaculture_cycles (stocking_date);

-- ---------- Row Level Security ----------------------------------------------
-- Consistent with 0002: any authenticated OMA user may read/write sector data.
alter table public.livestock_species   enable row level security;
alter table public.livestock_records   enable row level security;
alter table public.fisherfolk          enable row level security;
alter table public.fish_catch          enable row level security;
alter table public.aquaculture_sites   enable row level security;
alter table public.aquaculture_cycles  enable row level security;

do $$
declare
  t text;
  sector_tables text[] := array[
    'livestock_species','livestock_records','fisherfolk',
    'fish_catch','aquaculture_sites','aquaculture_cycles'
  ];
begin
  -- Same rule as the crop tables: an ACTIVE public.users profile is required,
  -- not merely an authenticated Supabase identity (see migration 0004/0009).
  foreach t in array sector_tables loop
    execute format($f$
      create policy "auth_read_%1$s"   on public.%1$s for select using (public.has_active_profile());
      create policy "auth_insert_%1$s" on public.%1$s for insert with check (public.has_active_profile());
      create policy "auth_update_%1$s" on public.%1$s for update using (public.has_active_profile());
      create policy "auth_delete_%1$s" on public.%1$s for delete using (public.has_active_profile());
    $f$, t);
  end loop;
end $$;

-- ---------- Seed reference species ------------------------------------------
insert into public.livestock_species (species_name, category, primary_product) values
  ('Carabao', 'LIVESTOCK', 'Milk/Draft'),
  ('Cattle',  'LIVESTOCK', 'Meat/Milk'),
  ('Goat',    'LIVESTOCK', 'Meat'),
  ('Swine',   'LIVESTOCK', 'Meat'),
  ('Chicken', 'POULTRY',   'Meat/Eggs'),
  ('Duck',    'POULTRY',   'Eggs/Meat')
on conflict (species_name) do nothing;

-- ============================================================================
-- AGRODATA - Sector statistical summaries (livestock & fisheries)
-- Mirrors `yield_statistics` (crops) for the livestock/poultry and fisheries
-- sectors. Rows are computed and persisted server-side by the
-- `compute-statistics` Edge Function, grouped by species/subsector and period.
-- ============================================================================

-- ---------- Livestock & Poultry statistics ----------------------------------
create table public.livestock_statistics (
  stat_id          bigint generated always as identity primary key,
  species_id       bigint not null references public.livestock_species (species_id) on delete cascade,
  barangay         varchar(100),
  period_type      period_type not null,
  period_start     date not null,
  period_end       date not null,
  total_inventory  int,
  total_births     int,
  total_deaths     int,
  total_disposed   int,
  total_production numeric(10,2),
  computed_at      timestamptz not null default now()
);

-- ---------- Fisheries statistics --------------------------------------------
create table public.fisheries_statistics (
  stat_id       bigint generated always as identity primary key,
  subsector     fisheries_subsector not null,
  species_name  varchar(100) not null,
  unit          varchar(50) not null default 'kg',
  period_type   period_type not null,
  period_start  date not null,
  period_end    date not null,
  total_catch   numeric(10,2),
  catch_records int,
  computed_at   timestamptz not null default now()
);

-- ---------- Indexes ----------------------------------------------------------
create index idx_livestock_stats_species on public.livestock_statistics (species_id);
create index idx_livestock_stats_period  on public.livestock_statistics (period_start);
create index idx_fisheries_stats_period  on public.fisheries_statistics (period_start);
create index idx_fisheries_stats_species on public.fisheries_statistics (species_name);

-- ---------- Row Level Security ----------------------------------------------
alter table public.livestock_statistics enable row level security;
alter table public.fisheries_statistics enable row level security;

do $$
declare
  t text;
  stat_tables text[] := array['livestock_statistics', 'fisheries_statistics'];
begin
  foreach t in array stat_tables loop
    execute format($f$
      create policy "auth_read_%1$s"   on public.%1$s for select using (public.has_active_profile());
      create policy "auth_insert_%1$s" on public.%1$s for insert with check (public.has_active_profile());
      create policy "auth_update_%1$s" on public.%1$s for update using (public.has_active_profile());
      create policy "auth_delete_%1$s" on public.%1$s for delete using (public.has_active_profile());
    $f$, t);
  end loop;
end $$;

-- ============================================================================
-- AGRODATA - Backup & Restore support for the livestock/fisheries expansion
-- (migration 0008). Sector tables are GENERATED ALWAYS, which would reject a
-- restore that re-inserts original primary keys.
-- ============================================================================

alter table public.livestock_species    alter column species_id    set generated by default;
alter table public.livestock_records    alter column record_id     set generated by default;
alter table public.fisherfolk           alter column fisherfolk_id set generated by default;
alter table public.fish_catch           alter column catch_id      set generated by default;
alter table public.aquaculture_sites    alter column site_id       set generated by default;
alter table public.aquaculture_cycles   alter column cycle_id      set generated by default;
alter table public.livestock_statistics alter column stat_id       set generated by default;
alter table public.fisheries_statistics alter column stat_id       set generated by default;

create or replace function public.resync_identity_sequences()
returns void language plpgsql security definer set search_path = public as $$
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
    array['yield_statistics','stat_id'],
    array['audit_logs','log_id'],
    array['livestock_species','species_id'],
    array['livestock_records','record_id'],
    array['fisherfolk','fisherfolk_id'],
    array['fish_catch','catch_id'],
    array['aquaculture_sites','site_id'],
    array['aquaculture_cycles','cycle_id'],
    array['livestock_statistics','stat_id'],
    array['fisheries_statistics','stat_id']
  ];
  c text[];
  seq text;
  maxid bigint;
begin
  foreach c slice 1 in array cols loop
    seq := pg_get_serial_sequence('public.' || c[1], c[2]);
    execute format('select max(%I) from public.%I', c[2], c[1]) into maxid;
    perform setval(seq, coalesce(maxid, 1), maxid is not null);
  end loop;
end $$;

grant execute on function public.resync_identity_sequences() to authenticated;

-- ============================================================================
-- AGRODATA - Aquaculture statistical summaries (migration 0012)
-- Additive: new table + policies, and re-creates resync to include it.
-- ============================================================================

create table if not exists public.aquaculture_statistics (
  stat_id          bigint generated by default as identity primary key,
  species_name     varchar(100) not null,
  site_type        aqua_site_type,
  unit             varchar(50) not null default 'kg',
  period_type      period_type not null,
  period_start     date not null,
  period_end       date not null,
  total_stocked    numeric(12,2),
  total_harvested  numeric(12,2),
  active_cycles    int,
  harvested_cycles int,
  lost_cycles      int,
  computed_at      timestamptz not null default now()
);

create index if not exists idx_aqua_stats_period  on public.aquaculture_statistics (period_start);
create index if not exists idx_aqua_stats_species on public.aquaculture_statistics (species_name);

alter table public.aquaculture_statistics enable row level security;

drop policy if exists "auth_read_aquaculture_statistics"   on public.aquaculture_statistics;
drop policy if exists "auth_insert_aquaculture_statistics" on public.aquaculture_statistics;
drop policy if exists "auth_update_aquaculture_statistics" on public.aquaculture_statistics;
drop policy if exists "auth_delete_aquaculture_statistics" on public.aquaculture_statistics;

create policy "auth_read_aquaculture_statistics"
  on public.aquaculture_statistics for select using (public.has_active_profile());
create policy "auth_insert_aquaculture_statistics"
  on public.aquaculture_statistics for insert with check (public.has_active_profile());
create policy "auth_update_aquaculture_statistics"
  on public.aquaculture_statistics for update using (public.has_active_profile());
create policy "auth_delete_aquaculture_statistics"
  on public.aquaculture_statistics for delete using (public.has_active_profile());

create or replace function public.resync_identity_sequences()
returns void language plpgsql security definer set search_path = public as $$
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
    array['yield_statistics','stat_id'],
    array['audit_logs','log_id'],
    array['livestock_species','species_id'],
    array['livestock_records','record_id'],
    array['fisherfolk','fisherfolk_id'],
    array['fish_catch','catch_id'],
    array['aquaculture_sites','site_id'],
    array['aquaculture_cycles','cycle_id'],
    array['livestock_statistics','stat_id'],
    array['fisheries_statistics','stat_id'],
    array['aquaculture_statistics','stat_id']
  ];
  c text[];
  seq text;
  maxid bigint;
begin
  foreach c slice 1 in array cols loop
    seq := pg_get_serial_sequence('public.' || c[1], c[2]);
    execute format('select max(%I) from public.%I', c[2], c[1]) into maxid;
    perform setval(seq, coalesce(maxid, 1), maxid is not null);
  end loop;
end $$;

grant execute on function public.resync_identity_sequences() to authenticated;

-- ============================================================================
-- AGRODATA - Transactional statistics recompute (migration 0013)
-- Deletes + re-inserts all four sectors' summaries for a period in one
-- transaction, so a failed recompute can never leave summaries partially wiped.
-- ============================================================================

create or replace function public.apply_sector_statistics(
  p_period_type period_type,
  p_yield       jsonb default '[]'::jsonb,
  p_livestock   jsonb default '[]'::jsonb,
  p_fisheries   jsonb default '[]'::jsonb,
  p_aquaculture jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  n_crops int;
  n_livestock int;
  n_fisheries int;
  n_aquaculture int;
begin
  if not public.is_admin() then
    raise exception 'Only the Municipal Agriculturalist may recompute statistics.'
      using errcode = '42501';
  end if;

  delete from public.yield_statistics where period_type = p_period_type;
  insert into public.yield_statistics
    (crop_id, barangay, period_type, period_start, period_end,
     total_area_planted, total_yield, average_yield_per_hectare, farmer_count)
  select crop_id, barangay, p_period_type, period_start, period_end,
         total_area_planted, total_yield, average_yield_per_hectare, farmer_count
  from jsonb_populate_recordset(null::public.yield_statistics, p_yield);
  get diagnostics n_crops = row_count;

  delete from public.livestock_statistics where period_type = p_period_type;
  insert into public.livestock_statistics
    (species_id, barangay, period_type, period_start, period_end,
     total_inventory, total_births, total_deaths, total_disposed, total_production)
  select species_id, barangay, p_period_type, period_start, period_end,
         total_inventory, total_births, total_deaths, total_disposed, total_production
  from jsonb_populate_recordset(null::public.livestock_statistics, p_livestock);
  get diagnostics n_livestock = row_count;

  delete from public.fisheries_statistics where period_type = p_period_type;
  insert into public.fisheries_statistics
    (subsector, species_name, unit, period_type, period_start, period_end,
     total_catch, catch_records)
  select subsector, species_name, coalesce(nullif(unit, ''), 'kg'), p_period_type,
         period_start, period_end, total_catch, catch_records
  from jsonb_populate_recordset(null::public.fisheries_statistics, p_fisheries);
  get diagnostics n_fisheries = row_count;

  delete from public.aquaculture_statistics where period_type = p_period_type;
  insert into public.aquaculture_statistics
    (species_name, site_type, unit, period_type, period_start, period_end,
     total_stocked, total_harvested, active_cycles, harvested_cycles, lost_cycles)
  select species_name, site_type, coalesce(nullif(unit, ''), 'kg'), p_period_type,
         period_start, period_end,
         total_stocked, total_harvested, active_cycles, harvested_cycles, lost_cycles
  from jsonb_populate_recordset(null::public.aquaculture_statistics, p_aquaculture);
  get diagnostics n_aquaculture = row_count;

  return jsonb_build_object(
    'crops', n_crops, 'livestock', n_livestock,
    'fisheries', n_fisheries, 'aquaculture', n_aquaculture
  );
end $$;

revoke all on function public.apply_sector_statistics(period_type, jsonb, jsonb, jsonb, jsonb)
  from public, anon;
grant execute on function public.apply_sector_statistics(period_type, jsonb, jsonb, jsonb, jsonb)
  to authenticated;

-- ============================================================================
-- AGRODATA - Reference catalogs: measurement units & aquatic species (0014)
-- Read: active OMA profile. Write: admin only. Includes seeds and extends the
-- sequence-resync helper (this is the final definition of the function).
-- ============================================================================

create table if not exists public.measurement_units (
  unit_id    bigint generated by default as identity primary key,
  unit_name  varchar(50) not null unique,
  dimension  varchar(20),
  active     boolean not null default true
);

create table if not exists public.aquatic_species (
  aqua_species_id bigint generated by default as identity primary key,
  common_name     varchar(100) not null unique,
  scientific_name varchar(150),
  active          boolean not null default true
);

create index if not exists idx_units_active   on public.measurement_units (active);
create index if not exists idx_aqua_sp_active on public.aquatic_species (active);

alter table public.measurement_units enable row level security;
alter table public.aquatic_species   enable row level security;

do $$
declare
  t text;
  ref_tables text[] := array['measurement_units', 'aquatic_species'];
begin
  foreach t in array ref_tables loop
    execute format('drop policy if exists "read_%1$s"   on public.%1$s;', t);
    execute format('drop policy if exists "admin_ins_%1$s" on public.%1$s;', t);
    execute format('drop policy if exists "admin_upd_%1$s" on public.%1$s;', t);
    execute format('drop policy if exists "admin_del_%1$s" on public.%1$s;', t);
    execute format('create policy "read_%1$s" on public.%1$s for select using (public.has_active_profile());', t);
    execute format('create policy "admin_ins_%1$s" on public.%1$s for insert with check (public.is_admin());', t);
    execute format('create policy "admin_upd_%1$s" on public.%1$s for update using (public.is_admin());', t);
    execute format('create policy "admin_del_%1$s" on public.%1$s for delete using (public.is_admin());', t);
  end loop;
end $$;

insert into public.measurement_units (unit_name, dimension) values
  ('kg', 'WEIGHT'), ('g', 'WEIGHT'), ('MT', 'WEIGHT'), ('sack', 'WEIGHT'),
  ('pcs', 'COUNT'), ('tray', 'COUNT'), ('head', 'COUNT'), ('bundle', 'COUNT'),
  ('L', 'VOLUME'), ('mL', 'VOLUME'),
  ('hectare', 'AREA')
on conflict (unit_name) do nothing;

insert into public.aquatic_species (common_name, scientific_name) values
  ('Tilapia', 'Oreochromis niloticus'),
  ('Milkfish (Bangus)', 'Chanos chanos'),
  ('Shrimp', null),
  ('Prawn', null),
  ('Mud Crab (Alimango)', 'Scylla serrata'),
  ('Blue Crab (Alimasag)', 'Portunus pelagicus'),
  ('Grouper (Lapu-lapu)', null),
  ('Tuna', null),
  ('Sardines (Tamban)', null),
  ('Mackerel (Alumahan)', null),
  ('Squid (Pusit)', null),
  ('Seaweed', null)
on conflict (common_name) do nothing;

create or replace function public.resync_identity_sequences()
returns void language plpgsql security definer set search_path = public as $$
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
    array['yield_statistics','stat_id'],
    array['audit_logs','log_id'],
    array['livestock_species','species_id'],
    array['livestock_records','record_id'],
    array['fisherfolk','fisherfolk_id'],
    array['fish_catch','catch_id'],
    array['aquaculture_sites','site_id'],
    array['aquaculture_cycles','cycle_id'],
    array['livestock_statistics','stat_id'],
    array['fisheries_statistics','stat_id'],
    array['aquaculture_statistics','stat_id'],
    array['measurement_units','unit_id'],
    array['aquatic_species','aqua_species_id']
  ];
  c text[];
  seq text;
  maxid bigint;
begin
  foreach c slice 1 in array cols loop
    seq := pg_get_serial_sequence('public.' || c[1], c[2]);
    execute format('select max(%I) from public.%I', c[2], c[1]) into maxid;
    perform setval(seq, coalesce(maxid, 1), maxid is not null);
  end loop;
end $$;

grant execute on function public.resync_identity_sequences() to authenticated;
