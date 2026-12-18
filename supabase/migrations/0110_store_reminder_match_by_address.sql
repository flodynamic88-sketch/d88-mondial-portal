-- 0110_store_reminder_match_by_address.sql
--
-- Fixes the "past store remarks reminder" feature (introduced in 0107) so a
-- reminder only resurfaces for the exact same store -- same company name AND
-- same delivery address/branch -- not for every branch that happens to share
-- a company name.
--
-- Concretely: remarks left while delivering to "Sanford Marketing
-- Corporation" at "SMC Portal GMA Cavite" must only resurface the next time
-- a route plan delivers to that same company at that same address, not when
-- delivering to a different Sanford Marketing Corporation branch, and never
-- based on drop position/number (drop_no was never part of the match key,
-- but the lack of an address check meant any branch of the same company
-- leaked the other's remarks).
--
-- v_store_delivery_remarks (0107) already carries store_address per remark
-- row, so no view change is needed -- only get_store_delivery_reminders()
-- needs the extra match condition. Adds a new trailing default parameter
-- (p_store_address), so no "drop function" is required.

begin;

-- The old 3-parameter signature must be dropped before creating the new
-- 4-parameter one: PostgREST calls this RPC with only 3 named args in most
-- existing callers (until TruckCard.tsx is updated to pass the new one), and
-- with both signatures present Postgres can no longer pick one unambiguously
-- (all of the new function's params would also match except the trailing
-- default) -- "function get_store_delivery_reminders(...) is not unique".
drop function if exists get_store_delivery_reminders(text, uuid, integer);

create or replace function get_store_delivery_reminders(
  p_store_name text,
  p_exclude_route_plan_truck_id uuid default null,
  p_limit integer default 5,
  p_store_address text default null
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
      and (
        -- No address supplied by the caller (or none recorded on the past
        -- remark) -- fall back to name-only matching so stores without a
        -- captured address still get reminders instead of none at all.
        nullif(btrim(p_store_address), '') is null
        or nullif(btrim(r.store_address), '') is null
        or upper(btrim(r.store_address)) = upper(btrim(p_store_address))
      )
      and (p_exclude_route_plan_truck_id is null or r.route_plan_truck_id <> p_exclude_route_plan_truck_id)
    order by r.route_date desc, r.updated_at desc
    limit greatest(p_limit, 1)
  ) x;
$function$;

grant execute on function get_store_delivery_reminders(text, uuid, integer, text) to authenticated;

commit;
