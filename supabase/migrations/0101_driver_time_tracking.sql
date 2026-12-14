-- 0101_driver_time_tracking.sql
--
-- Driver time in/out tracking per Route Plan drop (store stop), filled out
-- by the driver through a no-login mobile form (same pattern as
-- /public/mobile-form/index.html for Store Visit), bound to the existing
-- Route Plan for that date via plate number + route date.
--
-- Adds:
--   - route_plan_trucks.time_left_office : manually encoded by the driver,
--     the baseline for the office -> first-store travel-time leg (per
--     explicit user choice -- NOT derived from dispatched_at).
--   - route_plan_drop_times : one row per (route_plan_truck_id, drop_no),
--     i.e. per physical store stop (drop_no groups 1+ invoices to the same
--     store, see 0044_route_plan_invoice_drop_no.sql), with time_in/time_out.
--   - v_route_plan_drop_times_full : per-drop dwell time (time_out - time_in)
--     and travel time (gap since the previous drop's time_out, or since
--     time_left_office for the first drop on that truck).
--   - get_driver_route_for_date() / submit_driver_drop_times() : the only
--     anon-accessible surface (SECURITY DEFINER RPCs), mirroring
--     flo.submit_store_visit()'s security model -- the raw tables stay
--     locked down from anon.
--
-- Touches: route_plan_trucks (new column + new column-level grant),
-- new table route_plan_drop_times, new view v_route_plan_drop_times_full,
-- two new RPCs.

begin;

-- ── route_plan_trucks: driver-entered "time left office" ───────────────────
alter table route_plan_trucks
  add column if not exists time_left_office timestamptz;

comment on column route_plan_trucks.time_left_office is
  'Driver-encoded time the truck left the main office, entered via the Driver Time Log mobile form. Baseline for the office -> first-store travel-time leg. Independent from dispatched_at.';

-- 0003_user_management.sql revoked table-wide select on route_plan_trucks
-- from authenticated and re-granted it column-by-column; extend that list
-- so the portal summary page can read the new column.
grant select (time_left_office) on route_plan_trucks to authenticated;

-- ── route_plan_drop_times: one row per store stop (drop_no) per truck ──────
create table if not exists route_plan_drop_times (
  id uuid primary key default gen_random_uuid(),
  route_plan_truck_id uuid not null references route_plan_trucks(id) on delete cascade,
  drop_no integer not null,
  time_in timestamptz,
  time_out timestamptz,
  recorded_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (route_plan_truck_id, drop_no)
);

create index if not exists idx_route_plan_drop_times_truck
  on route_plan_drop_times (route_plan_truck_id);

comment on table route_plan_drop_times is
  'Driver-filled time in / time out per store stop (drop_no) on a route plan truck, captured through the no-login Driver Time Log mobile form.';

drop trigger if exists trg_route_plan_drop_times_touch on route_plan_drop_times;
create trigger trg_route_plan_drop_times_touch
  before update on route_plan_drop_times
  for each row execute function public.touch_updated_at();

alter table route_plan_drop_times enable row level security;

-- Same convention as every other business table: anon has zero direct
-- access; the mobile form only ever goes through the SECURITY DEFINER RPCs
-- below, which run as the function owner and bypass RLS entirely.
revoke all on route_plan_drop_times from anon;

create policy "route_plan_drop_times select" on route_plan_drop_times
  for select to authenticated using (true);

-- ── Summary view: dwell time + travel time per drop ─────────────────────────
create or replace view v_route_plan_drop_times_full
with (security_invoker = true) as
with drop_store as (
  select distinct on (rpi.route_plan_truck_id, rpi.drop_no)
    rpi.route_plan_truck_id,
    rpi.drop_no,
    coalesce(rpi.delivery_address, i.branch_address) as store_address,
    i.company_name_raw as store_name
  from route_plan_invoices rpi
  join invoices i on i.id = rpi.invoice_id
  where rpi.drop_no is not null
    and rpi.superseded_at is null
  order by rpi.route_plan_truck_id, rpi.drop_no, rpi.created_at
),
numbered as (
  select
    dt.*,
    row_number() over w as drop_seq,
    lag(dt.time_out) over w as prev_time_out
  from route_plan_drop_times dt
  window w as (partition by dt.route_plan_truck_id order by dt.drop_no)
)
select
  n.id,
  n.route_plan_truck_id,
  t.route_plan_id,
  rp.route_date,
  t.plate_number,
  t.driver_name,
  t.time_left_office,
  n.drop_no,
  ds.store_name,
  ds.store_address,
  n.time_in,
  n.time_out,
  n.recorded_by,
  case
    when n.time_in is not null and n.time_out is not null
      then round(extract(epoch from (n.time_out - n.time_in)) / 60.0, 1)
    else null
  end as dwell_minutes,
  case
    when n.time_in is null then null
    when n.drop_seq = 1 and t.time_left_office is not null
      then round(extract(epoch from (n.time_in - t.time_left_office)) / 60.0, 1)
    when n.drop_seq > 1 and n.prev_time_out is not null
      then round(extract(epoch from (n.time_in - n.prev_time_out)) / 60.0, 1)
    else null
  end as travel_minutes,
  n.created_at,
  n.updated_at
from numbered n
join route_plan_trucks t on t.id = n.route_plan_truck_id
join route_plans rp on rp.id = t.route_plan_id
left join drop_store ds
  on ds.route_plan_truck_id = n.route_plan_truck_id and ds.drop_no = n.drop_no
order by rp.route_date, t.plate_number, n.drop_no;

grant select on v_route_plan_drop_times_full to authenticated;

-- ── RPC 1: driver loads their route for a date + plate number ──────────────
create or replace function get_driver_route_for_date(p_route_date date, p_plate_number text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_truck record;
  result jsonb;
begin
  select t.id, t.plate_number, t.driver_name, t.time_left_office, rp.route_date, rp.label
  into v_truck
  from route_plan_trucks t
  join route_plans rp on rp.id = t.route_plan_id
  where rp.route_date = p_route_date
    and upper(trim(t.plate_number)) = upper(trim(p_plate_number))
  order by t.created_at desc
  limit 1;

  if v_truck.id is null then
    return jsonb_build_object('found', false);
  end if;

  select jsonb_build_object(
    'found', true,
    'truck_id', v_truck.id,
    'plate_number', v_truck.plate_number,
    'driver_name', v_truck.driver_name,
    'route_date', v_truck.route_date,
    'label', v_truck.label,
    'time_left_office', v_truck.time_left_office,
    'drops', coalesce((
      select jsonb_agg(jsonb_build_object(
        'drop_no', d.drop_no,
        'store_name', d.store_name,
        'store_address', d.store_address,
        'time_in', dt.time_in,
        'time_out', dt.time_out
      ) order by d.drop_no)
      from (
        select distinct on (rpi.drop_no)
          rpi.drop_no,
          coalesce(rpi.delivery_address, i.branch_address) as store_address,
          i.company_name_raw as store_name
        from route_plan_invoices rpi
        join invoices i on i.id = rpi.invoice_id
        where rpi.route_plan_truck_id = v_truck.id
          and rpi.drop_no is not null
          and rpi.superseded_at is null
        order by rpi.drop_no, rpi.created_at
      ) d
      left join route_plan_drop_times dt
        on dt.route_plan_truck_id = v_truck.id and dt.drop_no = d.drop_no
    ), '[]'::jsonb)
  )
  into result;

  return result;
end;
$function$;

grant execute on function get_driver_route_for_date(date, text) to anon, authenticated;

-- ── RPC 2: driver submits time left office + per-drop time in/out ──────────
create or replace function submit_driver_drop_times(
  p_truck_id uuid,
  p_time_left_office timestamptz,
  p_recorded_by text,
  p_drops jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  result jsonb;
begin
  if p_truck_id is null then
    raise exception 'Truck not specified.';
  end if;

  if not exists (select 1 from route_plan_trucks where id = p_truck_id) then
    raise exception 'Route plan truck not found.';
  end if;

  update route_plan_trucks
  set time_left_office = coalesce(p_time_left_office, time_left_office)
  where id = p_truck_id;

  insert into route_plan_drop_times (route_plan_truck_id, drop_no, time_in, time_out, recorded_by)
  select
    p_truck_id,
    (d->>'drop_no')::integer,
    nullif(d->>'time_in', '')::timestamptz,
    nullif(d->>'time_out', '')::timestamptz,
    p_recorded_by
  from jsonb_array_elements(p_drops) as d
  where (d->>'drop_no') is not null
  on conflict (route_plan_truck_id, drop_no) do update
    set time_in = coalesce(excluded.time_in, route_plan_drop_times.time_in),
        time_out = coalesce(excluded.time_out, route_plan_drop_times.time_out),
        recorded_by = excluded.recorded_by,
        updated_at = now();

  select jsonb_build_object(
    'truck_id', t.id,
    'plate_number', t.plate_number,
    'driver_name', t.driver_name,
    'route_date', rp.route_date,
    'time_left_office', t.time_left_office,
    'drops', coalesce((
      select jsonb_agg(jsonb_build_object(
        'drop_no', dt.drop_no,
        'time_in', dt.time_in,
        'time_out', dt.time_out
      ) order by dt.drop_no)
      from route_plan_drop_times dt
      where dt.route_plan_truck_id = t.id
    ), '[]'::jsonb)
  )
  into result
  from route_plan_trucks t
  join route_plans rp on rp.id = t.route_plan_id
  where t.id = p_truck_id;

  return result;
end;
$function$;

grant execute on function submit_driver_drop_times(uuid, timestamptz, text, jsonb) to anon, authenticated;

commit;
