-- 0107_driver_time_store_remarks.sql
--
-- Adds a free-text "remarks" field per store stop on the Driver Time Log
-- (mobile form + portal manual entry), so the driver or staff can note
-- anything useful about that specific delivery (gate issues, contact
-- person, best time to deliver, etc). Those remarks are then surfaced back
-- on the Route Plan as a "reminder" whenever that same store appears again
-- on a later route plan, so planners/drivers can prepare before delivery.
--
-- Touches: route_plan_drop_times (new column), a new
-- v_store_delivery_remarks view (latest remarks per store, across all route
-- plans), and the three existing driver-time RPCs
-- (get_driver_route_for_date, get_route_trucks_for_date,
-- submit_driver_drop_times) to carry the new field through their jsonb
-- payloads. No existing function signatures change parameter count, so no
-- "drop function" is needed this time -- remarks travels inside the
-- p_drops jsonb array, same as time_in/time_out/odometer_in/odometer_out.

begin;

-- ── route_plan_drop_times: free-text remarks per store stop ───────────────
alter table route_plan_drop_times
  add column if not exists remarks text;

comment on column route_plan_drop_times.remarks is
  'Free-text remarks/notes entered by the driver or staff during this store stop (e.g. gate issues, contact person, special instructions). Surfaced on the Route Plan as a reminder the next time this store appears on a route plan -- see v_store_delivery_remarks.';

-- ── Summary view: latest remarks per store, across all route plans ────────
-- Keyed the same way the Route Plan already derives "store identity" (see
-- TruckCard.tsx) -- the invoice's company_name_raw as the store name, and
-- delivery_address (falling back to the invoice's branch_address) as the
-- store address. Only rows with non-blank remarks are included.
create or replace view v_store_delivery_remarks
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
)
select
  ds.store_name,
  ds.store_address,
  dt.route_plan_truck_id,
  t.plate_number,
  t.driver_name,
  rp.route_date,
  dt.drop_no,
  dt.remarks,
  dt.updated_at
from route_plan_drop_times dt
join drop_store ds
  on ds.route_plan_truck_id = dt.route_plan_truck_id and ds.drop_no = dt.drop_no
join route_plan_trucks t on t.id = dt.route_plan_truck_id
join route_plans rp on rp.id = t.route_plan_id
where dt.remarks is not null and btrim(dt.remarks) <> '';

grant select on v_store_delivery_remarks to authenticated;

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

-- ── RPC 3: driver/staff submits time + odometer + remarks per drop ─────────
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

grant execute on function submit_driver_drop_times(uuid, timestamptz, text, jsonb, numeric) to anon, authenticated;

-- ── RPC 4: look up past remarks for a store, for Route Plan reminders ──────
-- Matches on store name (case/whitespace-insensitive) since that's the
-- stable identifier TruckCard.tsx already uses to key a "store" -- address
-- text varies more (free-typed delivery_address overrides, etc). Excludes
-- the given route_plan_truck_id so a truck doesn't see its own not-yet-
-- final remarks reflected back as a "past" reminder. Returns the most
-- recent few so planners can see a short history, newest first.
create or replace function get_store_delivery_reminders(
  p_store_name text,
  p_exclude_route_plan_truck_id uuid default null,
  p_limit integer default 5
)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(x order by x.route_date desc, x.updated_at desc), '[]'::jsonb)
  from (
    select
      r.route_date,
      r.plate_number,
      r.driver_name,
      r.drop_no,
      r.remarks,
      r.updated_at
    from v_store_delivery_remarks r
    where upper(btrim(r.store_name)) = upper(btrim(p_store_name))
      and (p_exclude_route_plan_truck_id is null or r.route_plan_truck_id <> p_exclude_route_plan_truck_id)
    order by r.route_date desc, r.updated_at desc
    limit greatest(p_limit, 1)
  ) x;
$function$;

grant execute on function get_store_delivery_reminders(text, uuid, integer) to authenticated;

commit;
