-- 0108_fix_drop_times_view_remarks.sql
--
-- Bugfix: 0107_driver_time_store_remarks.sql added route_plan_drop_times.remarks
-- and correctly threaded it through the driver-time RPCs and the new
-- v_store_delivery_remarks view (used for Route Plan "past remarks"
-- reminders), but never added the column to v_route_plan_drop_times_full --
-- the view the Driver Time Log page (app/(app)/route-plan/driver-time) and
-- the printable daily report (.../driver-time/print/[date]) both actually
-- query. Remarks were being saved correctly by the mobile form / manual
-- entry RPC the whole time; they just never came back out through this
-- view, so they silently never appeared in the on-screen log or the daily
-- print report, no matter how many were entered.
--
-- Fix: append remarks to v_route_plan_drop_times_full, same pattern as the
-- odometer/km columns in 0106 -- "create or replace view" can only append
-- new output columns, it cannot reorder or rename ones that already exist
-- (Postgres error 42P16), so remarks goes at the very end.
--
-- Touches: v_route_plan_drop_times_full only. No table, RPC, or RLS change.

begin;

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
  n.remarks
from numbered n
join route_plan_trucks t on t.id = n.route_plan_truck_id
join route_plans rp on rp.id = t.route_plan_id
left join drop_store ds
  on ds.route_plan_truck_id = n.route_plan_truck_id and ds.drop_no = n.drop_no
order by rp.route_date, t.plate_number, n.drop_no;

grant select on v_route_plan_drop_times_full to authenticated;

commit;
