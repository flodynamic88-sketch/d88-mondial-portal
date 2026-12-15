-- 0102_driver_time_route_list.sql
--
-- Adds get_route_trucks_for_date(): lists EVERY route_plan_trucks row for a
-- given route date (not just one matched by plate number), each with its
-- store stops (drops), whether or not any time has been logged yet.
--
-- This replaces manual plate-number typing with an auto-populated list:
--   - The no-login mobile form (public/driver-time-log/index.html) uses it
--     to show the driver a pick list of today's registered trucks/routes,
--     instead of asking them to type their plate number.
--   - The portal's Driver Time Log page uses the same RPC to let staff
--     manually encode time in/out for any truck on a given date directly
--     from the portal, without the driver needing to open the phone link.
--
-- Mirrors get_driver_route_for_date() from 0101_driver_time_tracking.sql,
-- but returns all trucks for the date instead of filtering to one plate,
-- and only includes trucks that actually have store stops assigned.
--
-- Touches: new RPC only (no schema changes).

begin;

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

commit;
