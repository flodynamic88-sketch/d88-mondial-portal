-- ============================================================================
-- flo (Mercury): backfill real Delivery/Pickup stock movements since Dec 1
-- ============================================================================
-- Context: migration 0104 permanently wiped flo.stock_movements and reset
-- every item's current_stock to its (initially zero) beginning_inventory, so
-- the client could set a clean, manual "Beginning Inventory" baseline for
-- each item instead of an opaque historical total.
--
-- Client's next request (Tagalog): "Dapat lagyan mo na ng database dun sa
-- mga na-deliver na sa may route plan. Dapat na binigyan mo ng data simula
-- December 1." -- i.e. the baseline alone isn't enough; the real
-- Deliveries/Pickups that actually left or returned to the warehouse from
-- December 1 onward (as they appear in the Mercury Deliveries / route plan
-- module) need to be re-entered into the ledger, so current_stock correctly
-- reflects beginning_inventory + real movement since Dec 1, going forward.
--
-- Source data for this is NOT lost: flo.delivery_headers / flo.delivery_lines
-- were explicitly excluded from the 0104 wipe (only the derived
-- stock_movements ledger was deleted). This migration re-derives the ledger
-- rows from that untouched source data, using the exact same "is stock
-- actually out of the warehouse" rule as the live trigger
-- (flo.trg_delivery_header_stock_effect, migration 0073):
--   (dispatched_at is not null or status in ('In-Transit','Delivered','Delivered-Late'))
--   and status not in ('Cancelled','Returned')
-- restricted to deliveries/pickups dated on or after 2026-12-01 (effective
-- date = dispatched_at, falling back to date_of_delivery, then created_at --
-- same fallback chain migration 0072's original backfill used).
--
-- Live scope confirmed before writing this migration (read-only diagnostic
-- query against production): 40 delivery_headers qualify (both dated on or
-- after Dec 1 and already in a "stock is out" state) --
--   33 'Delivery' headers, total qty -535 (stock OUT)
--   44 'Pickup' headers, total qty +75 (stock IN -- picked back up from a store)
-- 712 older delivery_headers (pre-Dec 1) are intentionally left out of the
-- ledger -- they're exactly what beginning_inventory (manually set by the
-- client per item) is meant to stand in for. Zero flo.stock_receipts rows
-- fall on/after Dec 1, so there is nothing to backfill on the receiving side
-- this round.
--
-- delivery_headers.stock_deducted is left untouched (it's already true for
-- all of these, which is correct and keeps the live trigger's future
-- transitions -- e.g. undoing a dispatch -- working exactly as before).
-- Idempotency guard: skips any delivery_line that already has a matching
-- stock_movements row, so re-running this migration is a no-op.
-- ============================================================================

do $$
declare
  r record;
  sign_mult numeric;
  effective_date timestamptz;
begin
  for r in
    select h.id, h.transaction_type, h.dispatched_at, h.date_of_delivery, h.created_at
    from flo.delivery_headers h
    where (h.dispatched_at is not null or h.status in ('In-Transit', 'Delivered', 'Delivered-Late'))
      and coalesce(h.status, '') not in ('Cancelled', 'Returned')
      and coalesce(h.dispatched_at, h.date_of_delivery::timestamptz, h.created_at) >= '2026-12-01'
  loop
    sign_mult := case when r.transaction_type = 'Pickup' then 1 else -1 end;
    effective_date := coalesce(r.dispatched_at, r.date_of_delivery::timestamptz, r.created_at);

    insert into flo.stock_movements (item_id, movement_type, qty, reference_type, reference_id, created_at)
    select dl.item_id, r.transaction_type, sign_mult * dl.qty, 'delivery_lines', dl.id, effective_date
    from flo.delivery_lines dl
    where dl.delivery_header_id = r.id
      and dl.item_id is not null
      and not exists (
        select 1 from flo.stock_movements sm
        where sm.reference_type = 'delivery_lines' and sm.reference_id = dl.id
      );

    update flo.items i
    set current_stock = i.current_stock + (sign_mult * dl_sum.total_qty), updated_at = now()
    from (
      select dl.item_id, sum(dl.qty) as total_qty
      from flo.delivery_lines dl
      where dl.delivery_header_id = r.id
        and dl.item_id is not null
        and exists (
          select 1 from flo.stock_movements sm
          where sm.reference_type = 'delivery_lines' and sm.reference_id = dl.id
            and sm.created_at = effective_date
        )
      group by dl.item_id
    ) dl_sum
    where i.id = dl_sum.item_id;
  end loop;
end $$;
