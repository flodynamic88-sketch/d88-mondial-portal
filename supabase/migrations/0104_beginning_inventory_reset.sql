-- ============================================================================
-- flo (Mercury): Beginning Inventory baseline + full ledger reset
-- ============================================================================
-- Request (Tagalog, from the client): "sobrang critical" na yung kasalukuyang
-- Mercury warehouse inventory numbers -- walang malinaw na pinagmulan ang
-- current_stock (pinagsama-samang resulta ng daan-daang stock_movements rows
-- mula pa noong hindi pa na-track ang flo schema sa repo, tapos nag-drift pa
-- dahil sa mga bug na na-ayos sa migrations 0073-0082). Gusto ng client:
--   1. Burahin na ang current inventory-for-dispatch data (permanent, as
--      explicitly confirmed by the user across 3 rounds of clarification).
--   2. Simula ngayon, bawat item ay dapat may "Beginning Inventory" na
--      pwedeng i-set/i-edit nang manual -- ito ang bagong, malinaw na
--      starting point.
--   3. Ang "quantity delivered" ay dapat mag-reflect lang sa petsa ng
--      aktwal na pag-alis/delivery (hindi sa oras ng pag-encode). The user
--      confirmed this part of the system (status-crossing-triggered
--      stock-out, dated by dispatched_at/date_of_delivery -- see migration
--      0072-0074) is NOT buggy; they just want a simpler, resettable
--      structure built around a manual Beginning Inventory baseline instead
--      of an opaque historical accumulation.
--
-- Design: rather than rip out the already-audited, already-bug-fixed
-- Receiving/Delivery trigger mechanism (migrations 0072-0082) and rebuild
-- v_inventory_status / v_stock_movement_ledger / get_inventory_report /
-- the Stock Movement History edit-delete UI from scratch, we keep that
-- mechanism entirely as-is (it already deducts/credits current_stock only
-- when a delivery actually leaves/returns to the warehouse, dated correctly
-- -- exactly what the client asked for) and simply give it a resettable
-- zero-point:
--   - flo.items.beginning_inventory (new column, manually editable per item)
--     is the new baseline. current_stock is reset to equal it.
--   - All historical flo.stock_movements rows are permanently deleted, per
--     the client's explicit confirmation -- "yung tab lang na inventory
--     (warehouse) for dispatch" is what gets wiped. Items master data,
--     delivery_headers/delivery_lines, and stock_receipt_lines (the
--     client's own confirmed exclusions) are untouched.
--   - A new trigger keeps current_stock in sync whenever beginning_inventory
--     is edited later (shifts current_stock by the delta), so re-baselining
--     an item never requires another full ledger wipe.
--   - v_inventory_status, v_stock_movement_ledger, get_inventory_report,
--     and add_manual_stock_movement are UNCHANGED -- they all read from
--     items.current_stock / stock_movements exactly as before, which is now
--     simply seeded from beginning_inventory instead of an untraceable
--     historical total.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. New manually-editable baseline column.
-- ----------------------------------------------------------------------------
alter table flo.items
  add column if not exists beginning_inventory numeric not null default 0;

comment on column flo.items.beginning_inventory is
  'Manually-set starting stock baseline. current_stock = beginning_inventory + all flo.stock_movements for this item since the baseline was last set. Editing this value shifts current_stock by the delta (see flo.trg_items_beginning_inventory_sync).';

-- ----------------------------------------------------------------------------
-- 2. Permanent wipe, as explicitly confirmed by the user: all stock_movements
--    history, and current_stock reset to the (initially zero) baseline.
--    delivery_headers.stock_deducted / stock_receipt_lines are left alone --
--    they are historical records, not part of the computation basis anymore
--    for *this* reset, and since their status/qty columns are not being
--    updated here, no trigger re-fires to recreate movements for them.
-- ----------------------------------------------------------------------------
delete from flo.stock_movements;

update flo.items set current_stock = beginning_inventory, updated_at = now();

-- ----------------------------------------------------------------------------
-- 3. Keep current_stock in sync going forward whenever beginning_inventory
--    is edited (e.g. user corrects a starting count after a physical count),
--    without needing another full wipe.
-- ----------------------------------------------------------------------------
create or replace function flo.trg_items_beginning_inventory_sync()
returns trigger
language plpgsql
security definer
set search_path = flo, public
as $$
begin
  if new.beginning_inventory is distinct from old.beginning_inventory then
    new.current_stock := new.current_stock + (new.beginning_inventory - old.beginning_inventory);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_items_beginning_inventory_sync on flo.items;
create trigger trg_items_beginning_inventory_sync
before update of beginning_inventory on flo.items
for each row execute function flo.trg_items_beginning_inventory_sync();

-- ----------------------------------------------------------------------------
-- 4. Surface the new baseline on the Inventory page's existing view, purely
--    additive (same filtering/columns as before, plus beginning_inventory) --
--    so users can see Beginning Inventory next to Current Stock without a
--    trip to the Items master page.
-- ----------------------------------------------------------------------------
create or replace view flo.v_inventory_status as
select
  i.id as item_id,
  i.item_code,
  i.item_description,
  i.category,
  i.unit,
  i.client_id,
  c.client_code,
  c.client_name,
  i.current_stock,
  i.unit_price,
  i.current_stock * i.unit_price as stock_value,
  i.reorder_pt,
  i.reorder_pt is not null and i.current_stock <= i.reorder_pt as is_low_stock,
  i.beginning_inventory
from flo.items i
join flo.clients c on c.id = i.client_id
where c.manages_inventory = true and i.status = 'Active'::text;
