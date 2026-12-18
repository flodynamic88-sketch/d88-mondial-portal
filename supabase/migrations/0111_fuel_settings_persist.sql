-- 0111_fuel_settings_persist.sql
--
-- Persists the two fuel-cost inputs on the printable Driver Time & Delivery
-- Report (app/(app)/route-plan/driver-time/print/[date]/page.tsx) that were
-- previously pure in-memory UI state ("intentionally NOT persisted to the
-- database" per that file's own header comment):
--   - diesel price per liter -- one shared value per calendar day (the pump
--     price that day), entered by office staff when printing the report.
--   - fuel efficiency (km/L) -- one value per truck instance on a route plan.
--
-- Needed so the new Monthly Driver Time & Delivery Report can compute a
-- fuel-cost-per-day breakdown across a whole month, not just whatever was
-- typed in during one print session.
--
-- Per explicit user decision: persist going forward only. Days before this
-- migration (e.g. Dec 1-16) will have no row here, so the monthly report's
-- fuel cost column will read blank/zero for those days -- every other
-- monthly column (km, drops, dwell time, total time, etc.) is unaffected,
-- since it's derived from v_route_plan_drop_times_full, which has always
-- recorded that data.
--
-- Design notes:
--   - Diesel price is day-level, but route_plans has NO unique constraint on
--     route_date (0001_init.sql) -- multiple route_plans rows (different
--     "label") can share one date. So the price can't simply live as a
--     column on route_plans; it needs its own table keyed uniquely by
--     route_date.
--   - Fuel efficiency is per truck instance, matching the print page's
--     existing route_plan_truck_id-keyed UI state (efficiencyOverrides). It
--     gets its own table (rather than a new column on route_plan_trucks) so
--     it isn't subject to that table's existing restrictive UPDATE policy
--     (0003_user_management.sql -- ADMIN/JMD_PLANNER/LOGISTICS_OFFICER
--     only), since any office staff reviewing/printing this report should be
--     able to type in a diesel price or adjust a truck's km/L.
--   - Both tables follow the same anon-locked-down / authenticated-can-use
--     convention as the rest of the app, but with a permissive authenticated
--     policy (not role-restricted) since this is low-stakes operational
--     input, same trust level as per-drop remarks.

begin;

-- ── Day-level diesel price ──────────────────────────────────────────────
create table if not exists route_fuel_prices (
  route_date date primary key,
  diesel_price_per_liter numeric,
  updated_at timestamptz not null default now(),
  updated_by text
);

comment on table route_fuel_prices is
  'One diesel price per liter per calendar day, entered by office staff on the printable Driver Time & Delivery Report. Keyed by route_date directly (not route_plan_id) since a date can have multiple route_plans rows.';

drop trigger if exists trg_route_fuel_prices_touch on route_fuel_prices;
create trigger trg_route_fuel_prices_touch
  before update on route_fuel_prices
  for each row execute function public.touch_updated_at();

alter table route_fuel_prices enable row level security;
revoke all on route_fuel_prices from anon;

create policy "route_fuel_prices select" on route_fuel_prices
  for select to authenticated using (true);
create policy "route_fuel_prices insert" on route_fuel_prices
  for insert to authenticated with check (true);
create policy "route_fuel_prices update" on route_fuel_prices
  for update to authenticated using (true) with check (true);

grant select, insert, update on route_fuel_prices to authenticated;

-- ── Per-truck fuel efficiency (km/L) ────────────────────────────────────
create table if not exists route_plan_truck_fuel_efficiency (
  route_plan_truck_id uuid primary key references route_plan_trucks(id) on delete cascade,
  km_per_liter numeric,
  updated_at timestamptz not null default now(),
  updated_by text
);

comment on table route_plan_truck_fuel_efficiency is
  'Fuel efficiency (km per liter) per route_plan_trucks row, entered/adjusted by office staff on the printable Driver Time & Delivery Report. Separate table (rather than a column on route_plan_trucks) so it is not gated by that table''s ADMIN/JMD_PLANNER/LOGISTICS_OFFICER-only UPDATE policy.';

drop trigger if exists trg_route_plan_truck_fuel_efficiency_touch on route_plan_truck_fuel_efficiency;
create trigger trg_route_plan_truck_fuel_efficiency_touch
  before update on route_plan_truck_fuel_efficiency
  for each row execute function public.touch_updated_at();

alter table route_plan_truck_fuel_efficiency enable row level security;
revoke all on route_plan_truck_fuel_efficiency from anon;

create policy "route_plan_truck_fuel_efficiency select" on route_plan_truck_fuel_efficiency
  for select to authenticated using (true);
create policy "route_plan_truck_fuel_efficiency insert" on route_plan_truck_fuel_efficiency
  for insert to authenticated with check (true);
create policy "route_plan_truck_fuel_efficiency update" on route_plan_truck_fuel_efficiency
  for update to authenticated using (true) with check (true);

grant select, insert, update on route_plan_truck_fuel_efficiency to authenticated;

commit;
