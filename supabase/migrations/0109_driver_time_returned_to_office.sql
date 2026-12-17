-- 0109_driver_time_returned_to_office.sql
--
-- Adds the symmetric counterpart to time_left_office / odometer_left_office:
-- the time (and odometer reading) when the truck got back to the main
-- office after finishing its deliveries for the day. Until now the Driver
-- Time Log only captured the departure baseline (time_left_office /
-- odometer_left_office); there was no way to record the full round trip.
--
-- Both new fields are truck-level, exactly like time_left_office /
-- odometer_left_office, and are entered at the end of the route (after the
-- last drop) rather than at the start. They follow the exact same
-- append-only pattern established in 0101/0106/0107/0108:
--   - new columns on route_plan_trucks, with comment + column grant
--   - appended (never reordered) at the end of v_route_plan_drop_times_full
--   - threaded through get_driver_route_for_date / get_route_trucks_for_date
--   - submit_driver_drop_times gains two new trailing parameters; since this
--     changes the function's argument list, the old 5-arg overload is
--     dropped first (same approach 0106 used when adding
--     p_odometer_left_office), to avoid an ambiguous-function-call error.
--
-- Touches: route_plan_trucks (new columns), v_route_plan_drop_times_full,
-- get_driver_route_for_date, get_route_trucks_for_date,
-- submit_driver_drop_times.

begin;

-- ── route_plan_trucks: driver-entered time / odometer back at the office ──
alter table route_plan_trucks
  add column if not exists time_returned_to_office timestamptz;

alter table route_plan_trucks
  add column if not exists odometer_returned_to_office numeric;

comment on column route_plan_trucks.time_returned_to_office is
  'Driver-encoded time the truck arrived back at the main office after finishing deliveries for the day, entered via the Driver Time Log mobile form / portal manual entry. Symmetric counterpart to time_left_office -- completes the full round trip.';
comment on column route_plan_trucks.odometer_returned_to_office is
  'Driver-encoded odometer reading when the truck arrived back at the main office. Symmetric counterpart to odometer_left_office.';

grant select (time_returned_to_office) on route_plan_trucks to authenticated;
grant select (odometer_returned_to_office) on route_plan_trucks to authenticated;

-- ── v_route_plan_drop_times_full: append the two new truck-level columns ──
-- "create or replace view" can only append new output columns, never
-- reorder or rename existing ones (Postgres error 42P16), so both go at the
-- very end, after remarks (0108).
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
  end as km_traveled,
  n.remarks,
  t.time_returned_to_office,
  t.odometer_returned_to_office
from numbered n
join route_plan_trucks t on t.id = n.route_plan_truck_id
join route_plans rp on rp.id = t.route_plan_id
left join drop_store ds
  on ds.route_plan_truck_id = n.route_plan_truck_id and ds.drop_no = n.drop_no
order by rp.route_date, t.plate_number, n.drop_no;

grant select on v_route_plan_drop_times_full to authenticated;

-- ── get_driver_route_for_date: surface the new truck-level fields ─────────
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
  select
    t.id, t.plate_number, t.driver_name, t.time_left_office, t.odometer_left_office,
    t.time_returned_to_office, t.odometer_returned_to_office,
    rp.route_date, rp.label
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
    'time_returned_to_office', v_truck.time_returned_to_office,
    'odometer_returned_to_office', v_truck.odometer_returned_to_office,
    'drops', coalesce((
      select jsonb_agg(jsonb_build_object(
        'drop_no', d.drop_no,
        'store_name', d.store_name,
        'store_address', d.store_address,
        'time_in', dt.time_in,
        'time_out', dt.time_out,
        'odometer_in', dt.odometer_in,
        'odometer_out', dt.odometer_out,
        'remarks', dt.remarks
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

-- ── get_route_trucks_for_date: surface the new truck-level fields ─────────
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
      'time_returned_to_office', t.time_returned_to_office,
      'odometer_returned_to_office', t.odometer_returned_to_office,
      'drops', coalesce((
        select jsonb_agg(jsonb_build_object(
          'drop_no', d.drop_no,
          'store_name', d.store_name,
          'store_address', d.store_address,
          'time_in', dt.time_in,
          'time_out', dt.time_out,
          'odometer_in', dt.odometer_in,
          'odometer_out', dt.odometer_out,
          'remarks', dt.remarks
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

-- ── submit_driver_drop_times: accept the two new trailing parameters ──────
-- Adding p_time_returned_to_office / p_odometer_returned_to_office changes
-- the function's signature, so "create or replace" alone would create a
-- second overload instead of replacing the original -- drop the old 5-arg
-- version first (same approach 0106 used for p_odometer_left_office).
drop function if exists submit_driver_drop_times(uuid, timestamptz, text, jsonb, numeric);

create or replace function submit_driver_drop_times(
  p_truck_id uuid,
  p_time_left_office timestamptz,
  p_recorded_by text,
  p_drops jsonb,
  p_odometer_left_office numeric default null,
  p_time_returned_to_office timestamptz default null,
  p_odometer_returned_to_office numeric default null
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
      odometer_left_office = coalesce(p_odometer_left_office, odometer_left_office),
      time_returned_to_office = coalesce(p_time_returned_to_office, time_returned_to_office),
      odometer_returned_to_office = coalesce(p_odometer_returned_to_office, odometer_returned_to_office)
  where id = p_truck_id;

  insert into route_plan_drop_times (
    route_plan_truck_id, drop_no, time_in, time_out, odometer_in, odometer_out, remarks, recorded_by
  )
  select
    p_truck_id,
    (d->>'drop_no')::integer,
    nullif(d->>'time_in', '')::timestamptz,
    nullif(d->>'time_out', '')::timestamptz,
    nullif(d->>'odometer_in', '')::numeric,
    nullif(d->>'odometer_out', '')::numeric,
    nullif(d->>'remarks', ''),
    p_recorded_by
  from jsonb_array_elements(p_drops) as d
  where (d->>'drop_no') is not null
  on conflict (route_plan_truck_id, drop_no) do update
    set time_in = coalesce(excluded.time_in, route_plan_drop_times.time_in),
        time_out = coalesce(excluded.time_out, route_plan_drop_times.time_out),
        odometer_in = coalesce(excluded.odometer_in, route_plan_drop_times.odometer_in),
        odometer_out = coalesce(excluded.odometer_out, route_plan_drop_times.odometer_out),
        remarks = coalesce(excluded.remarks, route_plan_drop_times.remarks),
        recorded_by = excluded.recorded_by,
        updated_at = now();

  select jsonb_build_object(
    'truck_id', t.id,
    'plate_number', t.plate_number,
    'driver_name', t.driver_name,
    'route_date', rp.route_date,
    'time_left_office', t.time_left_office,
    'odometer_left_office', t.odometer_left_office,
    'time_returned_to_office', t.time_returned_to_office,
    'odometer_returned_to_office', t.odometer_returned_to_office,
    'drops', coalesce((
      select jsonb_agg(jsonb_build_object(
        'drop_no', dt.drop_no,
        'time_in', dt.time_in,
        'time_out', dt.time_out,
        'odometer_in', dt.odometer_in,
        'odometer_out', dt.odometer_out,
        'remarks', dt.remarks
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

grant execute on function submit_driver_drop_times(uuid, timestamptz, text, jsonb, numeric, timestamptz, numeric) to anon, authenticated;

commit;
