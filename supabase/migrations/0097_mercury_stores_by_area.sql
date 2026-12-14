-- ============================================================================
-- Mercury: "Stores by Area" view -- group delivered branches into 5 regions
-- (NCR / Luzon North / Luzon South / Visayas / Mindanao).
-- ============================================================================
-- User request: a separated module/tab inside Mercury showing store branches
-- that have ACTUALLY been delivered to, grouped by area, with delivery stats
-- (delivery count + most recent delivery date) per branch.
--
-- Design:
--   1. Add a constrained `area` column to flo.branches (NULL allowed -- not
--      every branch can be auto-classified from its free-text region/
--      province/city_municipality fields).
--   2. Best-effort backfill using Philippine region/province/city name
--      matching against the existing free-text columns. Anything that
--      doesn't match stays NULL for manual tagging via the Branches form.
--   3. A dropdown for `area` is added to the Branches page (separate code
--      change) so staff can set/correct it going forward.
--   4. flo.v_stores_by_area joins branches to delivery_headers, counting
--      only actual deliveries (status in Delivered/Delivered-Late -- same
--      semantics as DELIVERED_STATUSES in deliveries/[id]/page.tsx), and
--      only returns branches with at least one such delivery (per user:
--      "mga na-deliveran na lang").
-- ============================================================================

alter table flo.branches add column if not exists area text;

alter table flo.branches drop constraint if exists branches_area_check;
alter table flo.branches add constraint branches_area_check
  check (area is null or area in ('NCR', 'Luzon North', 'Luzon South', 'Visayas', 'Mindanao'));

-- ── Best-effort backfill ─────────────────────────────────────────────────
-- Matches against region / province / city_municipality (all free text),
-- case-insensitive. Only fills blanks -- never overwrites a value someone
-- already set by hand.
update flo.branches
set area = 'NCR'
where area is null
  and (
    region ~* 'ncr|metro ?manila|national capital'
    or city_municipality ~* 'manila|quezon city|makati|pasig|taguig|caloocan|pasay|para(ñ|n)aque|las pi(ñ|n)as|muntinlupa|marikina|valenzuela|malabon|navotas|san juan|mandaluyong|pateros'
    or province ~* 'metro ?manila|ncr'
  );

update flo.branches
set area = 'Luzon North'
where area is null
  and (
    region ~* 'region ?1|region ?i\b|ilocos|region ?2|region ?ii\b|cagayan valley|region ?3|region ?iii\b|central luzon|cordillera|\bcar\b'
    or province ~* 'ilocos norte|ilocos sur|la union|pangasinan|cagayan|isabela|nueva vizcaya|quirino|batanes|pampanga|tarlac|zambales|bataan|bulacan|nueva ecija|aurora|benguet|baguio|mountain province|ifugao|apayao|kalinga|abra'
  );

update flo.branches
set area = 'Luzon South'
where area is null
  and (
    region ~* 'region ?4-?a|calabarzon|region ?4-?b|mimaropa|region ?5|region ?v\b|bicol'
    or province ~* '\bcavite\b|\blaguna\b|batangas|\brizal\b|\bquezon\b|occidental mindoro|oriental mindoro|marinduque|romblon|palawan|camarines norte|camarines sur|\balbay\b|sorsogon|catanduanes|masbate'
  );

update flo.branches
set area = 'Visayas'
where area is null
  and (
    region ~* 'region ?6|region ?vi\b|western visayas|region ?7|region ?vii\b|central visayas|region ?8|region ?viii\b|eastern visayas|visayas'
    or province ~* '\baklan\b|antique|\bcapiz\b|iloilo|negros occidental|guimaras|\bcebu\b|\bbohol\b|negros oriental|siquijor|\bleyte\b|southern leyte|samar|biliran'
  );

update flo.branches
set area = 'Mindanao'
where area is null
  and (
    region ~* 'region ?9|region ?ix\b|zamboanga|region ?10|region ?x\b|northern mindanao|region ?11|region ?xi\b|davao|region ?12|region ?xii\b|soccsksargen|region ?13|region ?xiii\b|caraga|\bbarmm\b|mindanao'
    or province ~* 'zamboanga|misamis|bukidnon|lanao|\bdavao\b|cotabato|sultan kudarat|sarangani|agusan|surigao|dinagat|basilan|sulu|tawi-?tawi|maguindanao'
  );

-- ── Delivery stats view ──────────────────────────────────────────────────
-- Only branches with at least one actual delivery (Delivered / Delivered-
-- Late) show up here -- matches DELIVERED_STATUSES in the deliveries page.
create or replace view flo.v_stores_by_area
with (security_invoker = false) as
select
  b.id as branch_id,
  b.area,
  b.branch_code,
  b.retail_chain,
  b.branch_name,
  b.delivery_address,
  b.region,
  b.province,
  b.city_municipality,
  count(dh.id) as delivery_count,
  max(dh.date_of_delivery) as last_delivery_date
from flo.branches b
join flo.delivery_headers dh
  on dh.branch_id = b.id
  and dh.status in ('Delivered', 'Delivered-Late')
group by b.id, b.area, b.branch_code, b.retail_chain, b.branch_name,
         b.delivery_address, b.region, b.province, b.city_municipality
having count(dh.id) > 0;

grant select on flo.v_stores_by_area to authenticated;
