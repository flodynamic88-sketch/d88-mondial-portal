-- 0106_driver_odometer_tracking.sql
--
-- Adds odometer ("auto"/km) tracking alongside the existing time in/out
-- capture on the Driver Time Log, so the portal can compute how many
-- kilometers were used per store stop (leg) and for the whole day.
--
-- Mirrors the existing time_left_office / time_in / time_out pattern:
--   - route_plan_trucks.odometer_left_office : odometer reading when the
--     truck left the main office -- baseline for the first office -> first
--     store leg, same role as time_left_office.
--   - route_plan_drop_times.odometer_in / odometer_out : odometer reading
--     when the driver arrived at / finished a store stop.
--   - v_route_plan_drop_times_full.km_traveled : kilometers covered to
--     reach this stop -- odometer_in minus the previous drop's odometer_out,
--     or minus odometer_left_office for the first drop on that truck.
--     Computed the same way as the existing travel_minutes column (lag()
--     window function over drop_no), just in km instead of minutes.
--
-- Touches: route_plan_trucks (new column + grant), route_plan_drop_times
-- (two new columns), v_route_plan_drop_times_full (new column), and the
-- three existing driver-time RPCs (get_driver_route_for_date,
-- get_route_trucks_for_date, submit_driver_drop_times) to carry the new
-- fields through their jsonb payloads.

begin;

-- ── route_plan_trucks: driver-entered odometer reading at departure ────────
alter table route_plan_trucks
  add column if not exists odometer_left_office numeric;

comment on column route_plan_trucks.odometer_left_office is
  'Driver-encoded odometer reading when the truck left the main office, entered via the Driver Time Log mobile form / portal manual entry. Baseline for the office -> first-store km_traveled leg. Independent from time_left_office.';

grant select (odometer_left_office) on route_plan_trucks to authenticated;

-- ── route_plan_drop_times: odometer reading at arrival / departure ─────────
alter table route_plan_drop_times
  add column if not exists odometer_in numeric;

alter table route_plan_drop_times
  add column if not exists odometer_out numeric;

comment on column route_plan_drop_times.odometer_in is
  'Odometer reading (km) when the driver arrived at this store stop.';
comment on column route_plan_drop_times.odometer_out is
  'Odometer reading (km) when the driver finished this store stop.';

-- ── Summary view: add km_traveled per drop, same shape as travel_minutes ───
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
    lag(dt.time_out) over w as prev_time_out,
    lag(dt.odometer_out) over w as prev_odometer_out
  from route_plan_drop_times dt
  window w as (partition by dt.route_plan_truck_id order by dt.drop_no)
)
-- Column order below intentionally mirrors the view's existing live layout
-- (id..updated_at) with the new odometer/km columns appended at the very
-- end -- "create or replace view" can only append new output columns, it
-- cannot reorder or rename ones that already exist (Postgres error 42P16).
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
  n.updated_at,
  t.odometer_left_office,
  n.odometer_in,
  n.odometer_out,
  case
    when n.odometer_in is null then null
    when n.drop_seq = 1 and t.odometer_left_office is not null
      then round(n.odometer_in - t.odometer_left_office, 1)
    when n.drop_seq > 1 and n.prev_odometer_out is not null
      then round(n.odometer_in - n.prev_odometer_out, 1)
    else null
  end as km_traveled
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
  select t.id, t.plate_number, t.driver_name, t.time_left_office, t.odometer_left_office, rp.route_date, rp.label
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
    'odometer_left_office', v_truck.odometer_left_office,
    'drops', coalesce((
      select jsonb_agg(jsonb_build_object(
        'drop_no', d.drop_no,
        'store_name', d.store_name,
        'store_address', d.store_address,
        'time_in', dt.time_in,
        'time_out', dt.time_out,
        'odometer_in', dt.odometer_in,
        'odometer_out', dt.odometer_out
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

-- ── RPC 2: lists every route_plan_trucks row for a given route date ────────
create or replace function get_route_trucks_for_date(p_route_date date)
returns jsonb
language sql
security definer
set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'truck_id', t.id,
      'plate_number', t.plate_number,
      'driver_name', t.driver_name,
      'route_date', rp.route_date,
      'label', rp.label,
      'time_left_office', t.time_left_office,
      'odometer_left_office', t.odometer_left_office,
      'drops', coalesce((
        select jsonb_agg(jsonb_build_object(
          'drop_no', d.drop_no,
          'store_name', d.store_name,
          'store_address', d.store_address,
          'time_in', dt.time_in,
          'time_out', dt.time_out,
          'odometer_in', dt.odometer_in,
          'odometer_out', dt.odometer_out
        ) order by d.drop_no)
        from (
          select distinct on (rpi.drop_no)
            rpi.drop_no,
            coalesce(rpi.delivery_address, i.branch_address) as store_address,
            i.company_name_raw as store_name
          from route_plan_invoices rpi
          join invoices i on i.id = rpi.invoice_id
          where rpi.route_plan_truck_id = t.id
            and rpi.drop_no is not null
            and rpi.superseded_at is null
          order by rpi.drop_no, rpi.created_at
        ) d
        left join route_plan_drop_times dt
          on dt.route_plan_truck_id = t.id and dt.drop_no = d.drop_no
      ), '[]'::jsonb)
    )
    order by t.plate_number
  ), '[]'::jsonb)
  from route_plan_trucks t
  join route_plans rp on rp.id = t.route_plan_id
  where rp.route_date = p_route_date
    and exists (
      select 1 from route_plan_invoices rpi
      where rpi.route_plan_truck_id = t.id
        and rpi.drop_no is not null
        and rpi.superseded_at is null
    );
$function$;

grant execute on function get_route_trucks_for_date(date) to anon, authenticated;

-- ── RPC 3: driver/staff submits time + odometer left office + per-drop ─────
-- Adding p_odometer_left_office as a 5th parameter changes the function's
-- signature, so "create or replace" would create a second overload instead
-- of replacing the original -- drop the old 4-arg version first to avoid an
-- "ambiguous function call" error on every future invocation.
drop function if exists submit_driver_drop_times(uuid, timestamptz, text, jsonb);

create or replace function submit_driver_drop_times(
  p_truck_id uuid,
  p_time_left_office timestamptz,
  p_recorded_by text,
  p_drops jsonb,
  p_odometer_left_office numeric default null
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
  set time_left_office = coalesce(p_time_left_office, time_left_office),
      odometer_left_office = coalesce(p_odometer_left_office, odometer_left_office)
  where id = p_truck_id;

  insert into route_plan_drop_times (route_plan_truck_id, drop_no, time_in, time_out, odometer_in, odometer_out, recorded_by)
  select
    p_truck_id,
    (d->>'drop_no')::integer,
    nullif(d->>'time_in', '')::timestamptz,
    nullif(d->>'time_out', '')::timestamptz,
    nullif(d->>'odometer_in', '')::numeric,
    nullif(d->>'odometer_out', '')::numeric,
    p_recorded_by
  from jsonb_array_elements(p_drops) as d
  where (d->>'drop_no') is not null
  on conflict (route_plan_truck_id, drop_no) do update
    set time_in = coalesce(excluded.time_in, route_plan_drop_times.time_in),
        time_out = coalesce(excluded.time_out, route_plan_drop_times.time_out),
        odometer_in = coalesce(excluded.odometer_in, route_plan_drop_times.odometer_in),
        odometer_out = coalesce(excluded.odometer_out, route_plan_drop_times.odometer_out),
        recorded_by = excluded.recorded_by,
        updated_at = now();

  select jsonb_build_object(
    'truck_id', t.id,
    'plate_number', t.plate_number,
    'driver_name', t.driver_name,
    'route_date', rp.route_date,
    'time_left_office', t.time_left_office,
    'odometer_left_office', t.odometer_left_office,
    'drops', coalesce((
      select jsonb_agg(jsonb_build_object(
        'drop_no', dt.drop_no,
        'time_in', dt.time_in,
        'time_out', dt.time_out,
        'odometer_in', dt.odometer_in,
        'odometer_out', dt.odometer_out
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

grant execute on function submit_driver_drop_times(uuid, timestamptz, text, jsonb, numeric) to anon, authenticated;

commit;
