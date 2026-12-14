-- 0100_store_visit_soh_so.sql
--
-- Split the single "qty" (counted) field on Store Visit / Field Inventory
-- lines into two distinct quantities:
--   - qty_soh : Stock On Hand (renamed from the old "qty"/"counted" field)
--   - qty_so  : Suggested Order (new field — recommended reorder qty)
--
-- Touches: flo.store_visit_lines (rename qty -> qty_soh, add qty_so),
-- flo.v_store_visit_lines_full, flo.v_store_visit_headers_full,
-- flo.submit_store_visit() RPC. flo.get_store_visit_form_data() is
-- unrelated to qty and is left unchanged.

begin;

-- Views depend on the "qty" column name/shape, so they must be dropped
-- before the rename and recreated afterwards (CREATE OR REPLACE can't
-- rename/remove an existing output column).
drop view if exists flo.v_store_visit_lines_full;
drop view if exists flo.v_store_visit_headers_full;

alter table flo.store_visit_lines rename column qty to qty_soh;
alter table flo.store_visit_lines add column qty_so numeric;

create view flo.v_store_visit_lines_full as
select
  l.id,
  l.store_visit_header_id,
  l.client_id,
  l.item_id,
  l.client_code,
  l.client_name,
  l.item_code,
  l.item_description,
  l.qty_soh,
  l.qty_so,
  l.created_at,
  h.sales_coordinator_name,
  h.visit_date,
  h.time_in,
  h.branch_id,
  h.branch_code,
  h.branch_name,
  h.address,
  h.store_hours,
  h.contact_no,
  h.submitted_via
from flo.store_visit_lines l
join flo.store_visit_headers h on h.id = l.store_visit_header_id;

create view flo.v_store_visit_headers_full as
select
  h.id,
  h.sales_coordinator_name,
  h.visit_date,
  h.time_in,
  h.branch_id,
  h.branch_code,
  h.branch_name,
  h.address,
  h.store_hours,
  h.contact_no,
  h.submitted_via,
  h.notes,
  h.created_by,
  h.created_at,
  h.updated_at,
  b.branch_code as branch_code_current,
  b.branch_name as branch_name_current,
  coalesce(count(l.id), 0::bigint) as line_count,
  coalesce(sum(l.qty_soh), 0::numeric) as total_qty_soh,
  coalesce(sum(l.qty_so), 0::numeric) as total_qty_so
from flo.store_visit_headers h
left join flo.branches b on b.id = h.branch_id
left join flo.store_visit_lines l on l.store_visit_header_id = h.id
group by h.id, b.branch_code, b.branch_name;

create or replace function flo.submit_store_visit(header jsonb, lines jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  new_header_id uuid;
  result jsonb;
begin
  insert into flo.store_visit_headers (
    sales_coordinator_name, visit_date, time_in, branch_id, branch_code,
    branch_name, address, store_hours, contact_no, submitted_via, notes
  ) values (
    header->>'sales_coordinator_name',
    coalesce((header->>'visit_date')::date, (now() at time zone 'Asia/Manila')::date),
    header->>'time_in',
    nullif(header->>'branch_id', '')::uuid,
    header->>'branch_code',
    header->>'branch_name',
    header->>'address',
    header->>'store_hours',
    header->>'contact_no',
    coalesce(header->>'submitted_via', 'mobile_form'),
    header->>'notes'
  ) returning id into new_header_id;

  insert into flo.store_visit_lines (
    store_visit_header_id, client_id, item_id, client_code, client_name,
    item_code, item_description, qty_soh, qty_so
  )
  select
    new_header_id,
    nullif(l->>'client_id', '')::uuid,
    nullif(l->>'item_id', '')::uuid,
    l->>'client_code',
    l->>'client_name',
    l->>'item_code',
    l->>'item_description',
    coalesce((l->>'qty_soh')::numeric, 0),
    nullif(l->>'qty_so', '')::numeric
  from jsonb_array_elements(lines) as l
  -- Keep a line if either SOH or SO was actually sent (key present + a
  -- valid, non-negative number) — mirrors the 2026-07-31 fix that
  -- preserves explicit zero counts instead of dropping them.
  where (
    ((l->>'qty_soh') is not null and (l->>'qty_soh') <> '' and (l->>'qty_soh')::numeric >= 0)
    or
    ((l->>'qty_so') is not null and (l->>'qty_so') <> '' and (l->>'qty_so')::numeric >= 0)
  );

  select jsonb_build_object(
    'header_id', new_header_id,
    'sales_coordinator_name', h.sales_coordinator_name,
    'visit_date', h.visit_date,
    'time_in', h.time_in,
    'branch_code', h.branch_code,
    'branch_name', h.branch_name,
    'address', h.address,
    'store_hours', h.store_hours,
    'contact_no', h.contact_no,
    'submitted_at', h.created_at,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'client_name', sl.client_name,
        'item_code', sl.item_code,
        'item_description', sl.item_description,
        'qty_soh', sl.qty_soh,
        'qty_so', sl.qty_so
      ) order by sl.client_name, sl.item_description)
      from flo.store_visit_lines sl
      where sl.store_visit_header_id = new_header_id
    ), '[]'::jsonb)
  )
  into result
  from flo.store_visit_headers h
  where h.id = new_header_id;

  return result;
end;
$function$;

commit;
