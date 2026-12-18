// TypeScript types mirroring supabase/migrations/0001_init.sql
// Keep field names in sync with the SQL schema exactly.

export type InvoiceCategory = "CONSIGNMENT" | "OUTRIGHT" | "MERCURY_DRUG" | "FLO_PRINCIPAL";
export type ZoneType = "NCR" | "FAR_NORTH_SOUTH" | "VIZMIN";
export type InvoiceStatus = "PENDING" | "DISPATCHED" | "DELIVERED" | "CANCELLED";
export type ReasonType = "DISCREPANCY" | "BACKLOAD";
export type ReturnedStatus = "RETURNED" | "NOT_RETURNED" | "PARTIAL";
export type TransmittalStatus = "PENDING" | "TRANSMITTED";
export type TruckingBillingStatus = "FOR_BILLING" | "BILLED" | "PAID";
export type UserRole =
  | "ADMIN"
  | "LOGISTICS_OFFICER"
  | "JMD_PLANNER"
  | "MONDIAL_TEAM"
  | "LOGISTICS_ASSOCIATE"
  | "GENERAL_MANAGER"
  | "INVOICING_TEAM"
  | "JMD_ADMIN"
  | "FLO_ASSOCIATE"
  | "MERCURY_ASSOCIATE"
  | "MERCURY_MERCHANDISER"
  | "VAS_MANAGER"
  | "VAS_OFFICER";

export interface UserProfile {
  id: string;
  username: string;
  full_name: string | null;
  role: UserRole;
  created_at: string | null;
  avatar_url: string | null;
  email: string | null;
}

export interface Company {
  id: string;
  name: string;
  created_at: string | null;
}

export interface BranchAddress {
  id: string;
  address: string;
  company_id: string | null;
  created_at: string | null;
}

export interface FeeRate {
  id: string;
  category: InvoiceCategory;
  zone: ZoneType | null;
  is_dc: boolean;
  rate_pct: number;
}

/** A client other than Mondial (e.g. Adesteck, Rodzon, Healthwellness) whose
 *  invoices are billed on a separate system. See migration 0047. */
export interface Principal {
  id: string;
  name: string;
  created_at: string | null;
}

/** Flat service rate for a FLO_PRINCIPAL invoice -- looked up by
 *  (principal_id, is_dc) instead of the zone-based fee_rates. */
export interface PrincipalRate {
  id: string;
  principal_id: string;
  is_dc: boolean;
  rate_pct: number;
}

export interface DeliveryReason {
  id: string;
  type: ReasonType;
  label: string;
  /** Backload only: this reason is Mondial's fault -- automatically produces
   *  a second billable line (the wasted attempt) in v_billing once the
   *  invoice is rescheduled for redelivery. See migration 0028. */
  chargeable_to_mondial: boolean;
  /** Backload only: this reason is D88's own mistake (not Mondial's, not
   *  billable twice) -- purely a reporting subcategory. See migration 0029. */
  is_d88_error: boolean;
}

export interface Invoice {
  id: string;
  document_no: string;
  /** Generated column: replace(document_no, '-', '_') -- normalizes the
   *  inconsistent '_'/'-' separator so ordering is always lowest -> highest
   *  numerically. Sort key only -- display document_no as-is. See migration 0030. */
  document_no_sort: string;
  category: InvoiceCategory;
  zone: ZoneType | null;
  is_dc: boolean;
  company_id: string | null;
  company_name_raw: string | null;
  branch_address: string | null;
  amount: number;
  plan_date: string | null;
  actual_delivery_date: string | null;
  posting_date: string | null;
  transmittal_received_date: string | null;
  billing_period: string | null;
  remarks: string | null;
  status: InvoiceStatus;
  transmittal_id: string | null;
  /** FLO_PRINCIPAL only -- which principal this invoice belongs to (drives
   *  its service rate via principal_rates instead of zone-based fee_rates).
   *  Null for the 3 Mondial categories. See migration 0047. */
  principal_id: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface RoutePlan {
  id: string;
  route_date: string;
  label: string | null;
  created_by: string | null;
  created_at: string | null;
  prepared_by: string | null;
  checked_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
}

export interface RoutePlanTruck {
  id: string;
  route_plan_id: string | null;
  plate_number: string | null;
  carrier: string | null;
  /** Auto-derived from destination + convoy status once destination is set (see trucking_rates). Masked to null for roles other than ADMIN/LOGISTICS_OFFICER. */
  truck_rate: number | null;
  is_convoy: boolean;
  main_truck_id: string | null;
  dispatched_at: string | null;
  created_at: string | null;
  driver_name: string | null;
  helper1_name: string | null;
  helper2_name: string | null;
  /** Delivery destination town/city; drives the automatic truck_rate lookup against trucking_rates. */
  destination: string | null;
  /** Editable contact number shown on the per-day Delivery Route report. Update restricted to ADMIN/JMD_PLANNER/LOGISTICS_OFFICER via RLS. */
  contact_number: string | null;
  /** When true, truck_rate is a manually-negotiated one-off amount and the destination-based rate card lookup is skipped. ADMIN/LOGISTICS_OFFICER only. */
  is_negotiated_rate: boolean;
  /** Looked up from trucking_rates.area via destination. View-only; masked to ADMIN/LOGISTICS_OFFICER/LOGISTICS_ASSOCIATE. */
  area?: string | null;
  /** True when this is a D88-owned in-house truck rather than an external carrier. ADMIN/LOGISTICS_OFFICER only. Masked to false for JMD_PLANNER/JMD_ADMIN, and route_plan_invoices rows linked to such a truck are hidden from those roles entirely -- see 0084_hide_inhouse_truck_from_jmd.sql. */
  is_inhouse: boolean;
  /** Driver-encoded time the truck left the main office, entered via the Driver Time Log mobile form (0101). Baseline for the office -> first-store travel-time leg. Independent from dispatched_at. */
  time_left_office: string | null;
  /** Driver-encoded time the truck arrived back at the main office after finishing deliveries for the day (0109). Symmetric counterpart to time_left_office. */
  time_returned_to_office: string | null;
  /** Driver-encoded odometer reading (km) when the truck arrived back at the main office (0109). Symmetric counterpart to odometer_left_office. */
  odometer_returned_to_office: number | null;
}

/**
 * Driver-filled time in / time out per store stop (drop_no) on a route plan
 * truck, captured through the no-login Driver Time Log mobile form (0101).
 * One row per (route_plan_truck_id, drop_no).
 */
export interface RoutePlanDropTime {
  id: string;
  route_plan_truck_id: string;
  drop_no: number;
  time_in: string | null;
  time_out: string | null;
  recorded_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/**
 * v_route_plan_drop_times_full (0101) -- per-drop dwell time (time spent at
 * the store) and travel time (gap since the previous drop's time_out, or
 * since time_left_office for the first drop on that truck), joined with the
 * store label from route_plan_invoices/invoices.
 */
export interface VRoutePlanDropTimeFull {
  id: string;
  route_plan_truck_id: string;
  route_plan_id: string | null;
  route_date: string;
  plate_number: string | null;
  driver_name: string | null;
  time_left_office: string | null;
  /** Odometer reading (km) when the truck left the main office -- baseline for this truck's first km_traveled leg (0106). */
  odometer_left_office: number | null;
  drop_no: number;
  store_name: string | null;
  store_address: string | null;
  time_in: string | null;
  time_out: string | null;
  /** Odometer reading (km) on arrival at this stop (0106). */
  odometer_in: number | null;
  /** Odometer reading (km) on departure from this stop (0106). */
  odometer_out: number | null;
  recorded_by: string | null;
  /** Minutes spent at the store (time_out - time_in). Null if either is missing. */
  dwell_minutes: number | null;
  /** Minutes traveled to reach this stop -- from the previous drop's time_out, or from time_left_office for the first drop. Null if inputs are missing. */
  travel_minutes: number | null;
  /** Kilometers traveled to reach this stop -- odometer_in minus the previous drop's odometer_out, or minus odometer_left_office for the first drop. Null if inputs are missing (0106). */
  km_traveled: number | null;
  /** Free-text remarks/notes entered by the driver or staff during this stop (0107). Surfaced on the Route Plan as a reminder next time this store appears. */
  remarks: string | null;
  created_at: string | null;
  updated_at: string | null;
  /** Driver-encoded time the truck arrived back at the main office after finishing deliveries for the day (0109). Symmetric counterpart to time_left_office. */
  time_returned_to_office: string | null;
  /** Driver-encoded odometer reading (km) when the truck arrived back at the main office (0109). Symmetric counterpart to odometer_left_office. */
  odometer_returned_to_office: number | null;
}

/**
 * One diesel price per liter per calendar day, entered by office staff on
 * the printable Driver Time & Delivery Report (0111). Keyed by route_date
 * directly (not route_plan_id) since a date can have multiple route_plans
 * rows.
 */
export interface RouteFuelPrice {
  route_date: string;
  diesel_price_per_liter: number | null;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * Fuel efficiency (km per liter) per route_plan_trucks row, entered/adjusted
 * by office staff on the printable Driver Time & Delivery Report (0111).
 * Separate table from route_plan_trucks so it isn't gated by that table's
 * ADMIN/JMD_PLANNER/LOGISTICS_OFFICER-only UPDATE policy.
 */
export interface RoutePlanTruckFuelEfficiency {
  route_plan_truck_id: string;
  km_per_liter: number | null;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * A single past remarks entry for a store, as returned by
 * get_store_delivery_reminders() -- used to show "reminders" on the Route
 * Plan when a store that was delivered before appears again (0107).
 */
export interface StoreDeliveryReminder {
  route_date: string;
  plate_number: string | null;
  driver_name: string | null;
  drop_no: number;
  remarks: string | null;
  updated_at: string | null;
}

/**
 * One store stop (drop) as returned inside get_route_trucks_for_date() /
 * get_driver_route_for_date()'s jsonb 'drops' array.
 */
export interface DriverRouteDrop {
  drop_no: number;
  store_name: string | null;
  store_address: string | null;
  time_in: string | null;
  time_out: string | null;
  /** Odometer reading (km) on arrival at this stop (0106). */
  odometer_in: number | null;
  /** Odometer reading (km) on departure from this stop (0106). */
  odometer_out: number | null;
  /** Free-text remarks/notes for this stop (0107). */
  remarks: string | null;
}

/**
 * One route_plan_trucks row as returned by get_route_trucks_for_date(),
 * used both by the no-login mobile form's auto truck-list and the portal's
 * manual-entry picker (see 0102_driver_time_route_list.sql).
 */
export interface DriverRouteTruck {
  truck_id: string;
  plate_number: string | null;
  driver_name: string | null;
  route_date: string;
  label: string | null;
  time_left_office: string | null;
  /** Odometer reading (km) when the truck left the main office (0106). */
  odometer_left_office: number | null;
  /** Driver-encoded time the truck arrived back at the main office after finishing deliveries for the day (0109). */
  time_returned_to_office: string | null;
  /** Driver-encoded odometer reading (km) when the truck arrived back at the main office (0109). */
  odometer_returned_to_office: number | null;
  drops: DriverRouteDrop[];
}

export interface TruckingRate {
  id: string;
  destination: string;
  area: string;
  /** Masked to null for roles other than ADMIN/LOGISTICS_OFFICER. */
  rate: number | null;
  /** Masked to null for roles other than ADMIN/LOGISTICS_OFFICER. */
  convoy_rate: number | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface RoutePlanInvoice {
  id: string;
  route_plan_truck_id: string | null;
  invoice_id: string | null;
  service_rate_pct: number | null;
  delivered_at: string | null;
  reason_id: string | null;
  created_at: string | null;
  /**
   * Set when this assignment has been rescheduled for redelivery elsewhere.
   * The row is kept (never deleted) so the original truck retains history,
   * but a superseded row no longer blocks the invoice from being assigned to
   * a new truck/date, and its amount is excluded from CTS once Backload is set.
   */
  superseded_at: string | null;
  /** Number of boxes for this invoice as loaded onto the truck. */
  qty_box: number | null;
  /** Manual drop/stop sequence number (1st drop, 2nd drop, ...) for this invoice on this truck. Null = no manual sequence set. */
  drop_no: number | null;
  /** Optional exact delivery address override for this invoice on this specific truck/route-plan assignment. Null = use invoices.branch_address as-is. */
  delivery_address: string | null;
  /** FK to merchandiser_schedules -- the diser (merchandiser) selected for this drop. Null = none picked yet. */
  merchandiser_schedule_id: string | null;
  /** Snapshot of merchandiser_schedules.merchandiser_name at selection time, so the itinerary print stays stable even if the master row changes later. */
  merchandiser_name_snapshot: string | null;
  /** Snapshot of the merchandiser's contact number at selection time (or filled in later directly on this row). */
  merchandiser_contact_snapshot: string | null;
}

/**
 * Master list of merchandisers ("diser") per store, imported from the
 * MERCHANDISER SCHEDULES AND PROPOSED DELIVERY SCHEDULE spreadsheet (DC sheet).
 * Schedules are recurring-weekday patterns (no calendar dates) -- schedule_days
 * holds 3-letter day codes (MON/TUE/.../SUN) and is_stationary means the
 * merchandiser visits daily / has no fixed weekday pattern.
 */
export interface MerchandiserSchedule {
  id: string;
  plan: string | null;
  portal_store_name: string | null;
  nav_store_name: string | null;
  banner: string | null;
  store_code: string | null;
  nav_code: string | null;
  so_frequency: string | null;
  merchandiser_name: string | null;
  /** ASSIGNED | NO_CONSORTIUM | VACANT | FOR_POOLING */
  merchandiser_status: string | null;
  /** Left blank on import per business decision -- filled in later directly in the app. */
  merchandiser_contact: string | null;
  /** Original free-text schedule value from the source sheet (e.g. "Thu/Sun", "STATIONARY"). */
  schedule_raw: string | null;
  /** Normalized 3-letter weekday codes parsed from schedule_raw. Empty when is_stationary or unassigned. */
  schedule_days: string[] | null;
  /** True when schedule_raw was "STATIONARY" -- merchandiser has no fixed weekday pattern (daily/on-site). */
  is_stationary: boolean;
  visit_time_window: string | null;
  day_off: string | null;
  company: string | null;
  delivery_window_time: string | null;
  sales_officer_name: string | null;
  sales_officer_contact: string | null;
  area_head_name: string | null;
  area_head_contact: string | null;
  region: string | null;
  address: string | null;
  delivery_schedule_1: string | null;
  delivery_schedule_2: string | null;
  area: string | null;
  location: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface MondialConfirmation {
  id: string;
  invoice_id: string | null;
  /** The specific v_billing line this confirmation covers -- matches that
   *  line's own delivered_at (rpi.delivered_at / rpi.superseded_at /
   *  actual_delivery_date depending on branch). Paired with invoice_id as
   *  the real unique key, so a backload line on an already-confirmed
   *  invoice needs its own explicit confirmation instead of silently
   *  inheriting the invoice's old one. See migration 0081. */
  delivered_at: string | null;
  confirmed: boolean;
  confirmed_at: string | null;
  confirmed_by: string | null;
  created_at: string | null;
}

export interface DeliveryVarianceLog {
  id: string;
  series_seq: number;
  series_no: string;
  invoice_id: string | null;
  route_plan_invoice_id: string | null;
  reason_id: string | null;
  log_date: string;
  prepared_by: string | null;
  checked_by: string | null;
  received_by_1: string | null;
  received_by_2: string | null;
  remarks: string | null;
  /** Optional lump-sum total for BACKLOAD logs when the receipt isn't
   *  itemized -- when set, this overrides the sum of delivery_variance_log_items
   *  as the log's total (see v_delivery_variance_logs.total_amount). */
  backload_total_amount: number | null;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface DeliveryVarianceLogItem {
  id: string;
  log_id: string;
  item_description: string;
  qty: number;
  unit: string | null;
  unit_price: number;
  amount: number;
  returned_status: ReturnedStatus;
  remarks: string | null;
  created_at: string | null;
}

export interface AppSetting {
  key: string;
  value: string | null;
  updated_at: string | null;
}

export interface Transmittal {
  id: string;
  transmittal_no: string | null;
  category: InvoiceCategory;
  delivery_date: string;
  date_transmitted: string;
  status: TransmittalStatus;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface TransmittalItem {
  id: string;
  transmittal_id: string;
  invoice_id: string;
  remarks: string | null;
  created_at: string | null;
}

export interface TruckingBillingStatement {
  id: string;
  route_plan_truck_id: string;
  series_seq: number;
  series_no: string;
  waybill_no: string | null;
  /** Waybill # of the paired convoy truck, when this truck has one (see has_convoy on the view). */
  convoy_waybill_no: string | null;
  /** Vendor-supplied delivery zone/area for the whole truck (e.g. "PARANAQUE"). */
  area: string | null;
  /** Vendor-supplied vehicle classification (e.g. "4W", "6W"). */
  truck_type: string | null;
  status: TruckingBillingStatus;
  billed_at: string | null;
  paid_at: string | null;
  prepared_by: string | null;
  approved_by: string | null;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/** One row per convoy sub-truck riding on a main truck's billing statement --
 *  lets a main truck with N convoy sub-trucks carry N separate waybill #s
 *  (the old single convoy_waybill_no column on trucking_billing_statements
 *  could only ever hold one). See migration 0058. */
export interface TruckingBillingConvoyWaybill {
  id: string;
  statement_id: string;
  route_plan_truck_id: string;
  waybill_no: string | null;
  created_at: string | null;
  updated_at: string | null;
}

// Views

export interface VFulfillmentSummary {
  delivered_count: number;
  discrepancy_count: number;
  backload_count: number;
  total_assigned: number;
  fulfillment_rate_pct: number | null;
}

export interface VTruckCts {
  truck_id: string;
  route_plan_id: string | null;
  plate_number: string | null;
  truck_rate: number | null;
  /** Same value as truck_rate but with a null (in-house, no rate) coalesced
   * to 0 -- use this (not truck_rate) when pooling/averaging CTS cost across
   * multiple trucks, so an in-house truck contributes 0 cost instead of
   * being silently dropped from the aggregate. Masked the same as
   * truck_rate for non-Admin/Logistics-Officer roles. */
  truck_rate_for_cts: number | null;
  total_invoice_amount: number | null;
  cts_pct: number | null;
  /** true = passing (<=5%), false = over threshold (flag red), null = no data yet */
  cts_pass: boolean | null;
}

export interface VBilling {
  invoice_id: string;
  document_no: string;
  category: InvoiceCategory;
  zone: ZoneType;
  is_dc: boolean;
  amount: number;
  /** Set once THIS SPECIFIC LINE (invoice_id + delivered_at) has been rolled
   *  into a generated Mondial Billing SOA -- see migration 0070, re-keyed
   *  per-line in 0081 (via mondial_billing_lines) so that a backload line no
   *  longer inherits its invoice's other lines' billed status. Null means
   *  still pending / eligible for the next Generate. Once set it is never
   *  re-set, so a late invoice whose delivered_at falls inside an
   *  already-billed period is simply picked up by the next Generate run
   *  instead of retroactively joining the old SOA. */
  billing_statement_id: string | null;
  company_name: string | null;
  branch_address: string | null;
  plan_date: string | null;
  posting_date: string | null;
  transmittal_received_date: string | null;
  /** Set once this invoice has been batched into a printed Transmittal --
   *  see migration 0012. Non-null here auto-confirms the row for Final
   *  Billing purposes (alongside the existing manual mondial_confirmations
   *  path) -- see migration 0049. */
  transmittal_id: string | null;
  billing_period: string | null;
  delivered_at: string | null;
  service_rate_pct: number | null;
  service_fee: number | null;
  /** true = this line is the automatic "failed attempt" charge for a
   *  Backload reason flagged chargeable_to_mondial -- a second, separate
   *  billable line for the same document_no alongside its normal delivered
   *  line. See migration 0028. */
  is_mondial_fault_charge: boolean;
  /** The Backload reason's own label (e.g. "Wrong Contact Info Given") when
   *  is_mondial_fault_charge is true -- explains why this document_no is
   *  billed a second time. Always null on the normal branch. See migration
   *  0039. */
  reason_label: string | null;
}

export interface VFinalBilling extends VBilling {
  confirmed: boolean;
  confirmed_at: string | null;
}

// See migration 0070 -- one row per Final Billing "Generate" click, grouping
// every matched invoice into a single Mondial SOA for that period.
export interface MondialBillingStatement {
  id: string;
  series_seq: number;
  series_no: string;
  period_start: string;
  period_end: string;
  generated_by: string | null;
  generated_at: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface VMondialBillingStatement {
  id: string;
  series_no: string;
  period_start: string;
  period_end: string;
  generated_by: string | null;
  generated_by_name: string | null;
  generated_at: string;
  line_count: number;
  total_amount: number;
  total_fee: number;
}

export interface VDeliveryVarianceLog {
  id: string;
  series_no: string;
  invoice_id: string | null;
  document_no: string | null;
  retail_chain: string | null;
  branch_address: string | null;
  category: InvoiceCategory | null;
  route_plan_invoice_id: string | null;
  reason_id: string | null;
  reason_type: ReasonType | null;
  reason_label: string | null;
  log_date: string;
  prepared_by: string | null;
  checked_by: string | null;
  received_by_1: string | null;
  received_by_2: string | null;
  remarks: string | null;
  created_at: string | null;
  updated_at: string | null;
  item_count: number;
  total_amount: number;
  /** Route plan this variance traces back to, via route_plan_invoice_id ->
   *  route_plan_trucks -> route_plans. Null for manually-created logs with
   *  no route plan link (see handleCreateLog in delivery-variance/page.tsx). */
  route_plan_id: string | null;
  /** The route plan's route_date -- the actual day the discrepancy/backload
   *  occurred (matches log_date for auto-linked rows going forward). */
  route_date: string | null;
  /** e.g. "Truck 2" or "Truck 2 · Convoy 1" -- same numbering as the Route
   *  Plan board (RoutePlanBoard.tsx), reproduced server-side via window
   *  functions in v_delivery_variance_logs. Null for manually-created logs. */
  truck_label: string | null;
  /** Optional lump-sum total for BACKLOAD logs when the receipt isn't
   *  itemized. When set, total_amount above reflects this value instead of
   *  the sum of items. */
  backload_total_amount: number | null;
  /** Set via a checkbox in the UI once the printed form has been filed --
   *  moves the row from the "Active" sub-tab to the "Printed" sub-tab. */
  printed: boolean;
}

export interface VDeliveryVarianceReasonSummary {
  reason_id: string;
  reason_type: ReasonType;
  reason_label: string;
  log_count: number;
}

export interface VTransmittal {
  id: string;
  transmittal_no: string | null;
  category: InvoiceCategory;
  delivery_date: string;
  date_transmitted: string;
  status: TransmittalStatus;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  item_count: number;
  amount: number;
  first_document_no: string | null;
  last_document_no: string | null;
  /** Prefix-grouped range, e.g. "BR_0013335 - BR_0013348, PSI-0065801 - PSI-0065812".
   * Use this for display instead of first_document_no/last_document_no, which span
   * across document-number prefixes within a batch and can misleadingly suggest a
   * contiguous range that was never actually transmitted (see migration 0056). */
  document_ranges: string | null;
}

/** Distinct (category, store name, address) reference list, deduplicated
 *  from invoices -- see migration 0086. CONSIGNMENT/OUTRIGHT/MERCURY_DRUG
 *  only (FLO_PRINCIPAL excluded, separate billing system). */
export interface VInvoiceStoreReference {
  category: InvoiceCategory;
  store_name: string;
  branch_address: string | null;
}

export interface VTransmittalItem {
  id: string;
  transmittal_id: string;
  invoice_id: string;
  remarks: string | null;
  document_no: string;
  document_no_sort: string;
  category: InvoiceCategory;
  actual_delivery_date: string | null;
  billing_period: string | null;
  posting_date: string | null;
  company_name_raw: string | null;
  branch_address: string | null;
  amount: number;
}

export interface VTruckingBillingStatement {
  id: string;
  route_plan_truck_id: string;
  series_no: string;
  waybill_no: string | null;
  status: TruckingBillingStatus;
  billed_at: string | null;
  paid_at: string | null;
  prepared_by: string | null;
  approved_by: string | null;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  plate_number: string | null;
  carrier: string | null;
  driver_name: string | null;
  helper1_name: string | null;
  helper2_name: string | null;
  /** Masked to null for roles other than ADMIN/LOGISTICS_OFFICER. */
  truck_rate: number | null;
  route_plan_id: string | null;
  route_date: string | null;
  route_plan_label: string | null;
  item_count: number;
  total_boxes: number;
  total_amount: number;
  /** The truck's Route Plan Destination (e.g. "CALAMBA") -- shown as-is, matching what's set in Route Plan. See migration 0057. */
  area: string | null;
  /** Vendor-supplied vehicle classification (e.g. "4W", "6W"). */
  truck_type: string | null;
  /** Legacy single convoy waybill # -- superseded by `convoys` (migration 0058), kept for any code not yet migrated off it. */
  convoy_waybill_no: string | null;
  /** True when a route_plan_trucks row exists with main_truck_id = this truck's id. */
  has_convoy: boolean;
  /** Delivery destination town/city of the truck (see route_plan_trucks.destination). */
  destination: string | null;
  /** True when truck_rate is a manually-negotiated one-off amount (destination rate card lookup was skipped). */
  is_negotiated_rate: boolean;
  /** Manual override for the Delivery Report's merged Boxes total. Null = total_boxes is the live-computed sum. */
  total_boxes_override: number | null;
  /** The truck's own route_plan_trucks.created_at -- same field RoutePlanBoard uses to derive "Truck 1, 2, 3" order. Used to sort the Excel export's sheets. */
  truck_created_at: string | null;
  /** One entry per ACTUAL convoy sub-truck on this main truck, each with its own waybill #, ordered by the convoy truck's created_at ("Truck 1, 2, ..." order). See migration 0058. */
  convoys: VTruckingBillingConvoy[];
}

/** One element of VTruckingBillingStatement.convoys. */
export interface VTruckingBillingConvoy {
  route_plan_truck_id: string;
  plate_number: string | null;
  waybill_no: string | null;
  driver_name: string | null;
}

export interface VTruckingBillingStatementItem {
  statement_id: string;
  route_plan_invoice_id: string;
  invoice_id: string;
  document_no: string;
  category: InvoiceCategory;
  company_name_raw: string | null;
  branch_address: string | null;
  declared_value: number;
  qty_box: number | null;
  actual_delivery_date: string | null;
  posting_date: string | null;
  /** Manual drop/stop sequence number this item's order now follows (nulls sort last). */
  drop_no: number | null;
  /** True when this row is a truck's own kept-for-history backload attempt (superseded, Backload reason) -- shown on that truck's own report, tagged BACKLOAD. */
  is_backload: boolean;
  /** True when this row is the active delivery of an invoice that was previously backloaded on a different truck -- shown on this truck's report, tagged REDELIVER. */
  is_redeliver: boolean;
  /** Optional exact delivery address override for this assignment. Null = use branch_address as-is. */
  delivery_address: string | null;
}

export interface VTruckingBillingCandidate {
  route_plan_truck_id: string;
  plate_number: string | null;
  carrier: string | null;
  driver_name: string | null;
  /** Masked to null for roles other than ADMIN/LOGISTICS_OFFICER. */
  truck_rate: number | null;
  route_plan_id: string;
  route_date: string;
  route_plan_label: string | null;
  item_count: number;
  total_boxes: number;
  total_amount: number;
  /** True when a route_plan_trucks row exists with main_truck_id = this truck's id. */
  has_convoy: boolean;
  /** Delivery destination town/city of the truck (see route_plan_trucks.destination). */
  destination: string | null;
  /** Looked up from trucking_rates.area via destination. Masked to ADMIN/LOGISTICS_OFFICER/LOGISTICS_ASSOCIATE. */
  area: string | null;
  /** True when truck_rate is a manually-negotiated one-off amount (destination rate card lookup was skipped). */
  is_negotiated_rate: boolean;
  /** The truck's own created_at -- used to sort candidates in the same Truck 1, 2, 3... order as the Route Plan board. */
  truck_created_at: string | null;
}

export interface Database {
  public: {
    Tables: {
      companies: {
        Row: Company;
        Insert: Partial<Company> & { name: string };
        Update: Partial<Company>;
        Relationships: [];
      };
      branch_addresses: {
        Row: BranchAddress;
        Insert: Partial<BranchAddress> & { address: string };
        Update: Partial<BranchAddress>;
        Relationships: [];
      };
      fee_rates: {
        Row: FeeRate;
        Insert: Partial<FeeRate>;
        Update: Partial<FeeRate>;
        Relationships: [];
      };
      principals: {
        Row: Principal;
        Insert: Partial<Principal> & { name: string };
        Update: Partial<Principal>;
        Relationships: [];
      };
      principal_rates: {
        Row: PrincipalRate;
        Insert: Partial<PrincipalRate> & { principal_id: string; rate_pct: number };
        Update: Partial<PrincipalRate>;
        Relationships: [];
      };
      delivery_reasons: {
        Row: DeliveryReason;
        Insert: Partial<DeliveryReason>;
        Update: Partial<DeliveryReason>;
        Relationships: [];
      };
      invoices: {
        Row: Invoice;
        Insert: Partial<Invoice> & {
          document_no: string;
          category: InvoiceCategory;
          zone: ZoneType;
          amount: number;
        };
        Update: Partial<Invoice>;
        Relationships: [];
      };
      route_plans: {
        Row: RoutePlan;
        Insert: Partial<RoutePlan> & { route_date: string };
        Update: Partial<RoutePlan>;
        Relationships: [];
      };
      route_plan_trucks: {
        Row: RoutePlanTruck;
        Insert: Partial<RoutePlanTruck>;
        Update: Partial<RoutePlanTruck>;
        Relationships: [];
      };
      route_plan_invoices: {
        Row: RoutePlanInvoice;
        Insert: Partial<RoutePlanInvoice>;
        Update: Partial<RoutePlanInvoice>;
        Relationships: [];
      };
      route_fuel_prices: {
        Row: RouteFuelPrice;
        Insert: Partial<RouteFuelPrice> & { route_date: string };
        Update: Partial<RouteFuelPrice>;
        Relationships: [];
      };
      route_plan_truck_fuel_efficiency: {
        Row: RoutePlanTruckFuelEfficiency;
        Insert: Partial<RoutePlanTruckFuelEfficiency> & { route_plan_truck_id: string };
        Update: Partial<RoutePlanTruckFuelEfficiency>;
        Relationships: [];
      };
      merchandiser_schedules: {
        Row: MerchandiserSchedule;
        Insert: Partial<MerchandiserSchedule>;
        Update: Partial<MerchandiserSchedule>;
        Relationships: [];
      };
      mondial_confirmations: {
        Row: MondialConfirmation;
        Insert: Partial<MondialConfirmation>;
        Update: Partial<MondialConfirmation>;
        Relationships: [];
      };
      delivery_variance_logs: {
        Row: DeliveryVarianceLog;
        Insert: Partial<DeliveryVarianceLog>;
        Update: Partial<DeliveryVarianceLog>;
        Relationships: [];
      };
      delivery_variance_log_items: {
        Row: DeliveryVarianceLogItem;
        Insert: Partial<DeliveryVarianceLogItem> & { log_id: string; item_description: string };
        Update: Partial<DeliveryVarianceLogItem>;
        Relationships: [];
      };
      app_settings: {
        Row: AppSetting;
        Insert: Partial<AppSetting> & { key: string };
        Update: Partial<AppSetting>;
        Relationships: [];
      };
      user_profiles: {
        Row: UserProfile;
        Insert: Partial<UserProfile> & { id: string; username: string; role: UserRole };
        Update: Partial<UserProfile>;
        Relationships: [];
      };
      transmittals: {
        Row: Transmittal;
        Insert: Partial<Transmittal> & { category: InvoiceCategory; delivery_date: string };
        Update: Partial<Transmittal>;
        Relationships: [];
      };
      transmittal_items: {
        Row: TransmittalItem;
        Insert: Partial<TransmittalItem> & { transmittal_id: string; invoice_id: string };
        Update: Partial<TransmittalItem>;
        Relationships: [];
      };
      trucking_billing_statements: {
        Row: TruckingBillingStatement;
        Insert: Partial<TruckingBillingStatement> & { route_plan_truck_id: string };
        Update: Partial<TruckingBillingStatement>;
        Relationships: [];
      };
      trucking_rates: {
        Row: TruckingRate;
        Insert: Partial<TruckingRate> & { destination: string; area: string; rate: number; convoy_rate: number };
        Update: Partial<TruckingRate>;
        Relationships: [];
      };
      trucking_billing_convoy_waybills: {
        Row: TruckingBillingConvoyWaybill;
        Insert: Partial<TruckingBillingConvoyWaybill> & { statement_id: string; route_plan_truck_id: string };
        Update: Partial<TruckingBillingConvoyWaybill>;
        Relationships: [];
      };
      mondial_billing_statements: {
        Row: MondialBillingStatement;
        Insert: Partial<MondialBillingStatement> & { period_start: string; period_end: string };
        Update: Partial<MondialBillingStatement>;
        Relationships: [];
      };
    };
    Views: {
      v_fulfillment_summary: { Row: VFulfillmentSummary; Relationships: [] };
      v_truck_cts: { Row: VTruckCts; Relationships: [] };
      v_billing: { Row: VBilling; Relationships: [] };
      v_final_billing: { Row: VFinalBilling; Relationships: [] };
      v_route_plan_trucks: { Row: RoutePlanTruck; Relationships: [] };
      v_delivery_variance_logs: { Row: VDeliveryVarianceLog; Relationships: [] };
      v_delivery_variance_reason_summary: { Row: VDeliveryVarianceReasonSummary; Relationships: [] };
      v_transmittals: { Row: VTransmittal; Relationships: [] };
      v_transmittal_items: { Row: VTransmittalItem; Relationships: [] };
      v_trucking_billing_statements: { Row: VTruckingBillingStatement; Relationships: [] };
      v_trucking_billing_statement_items: { Row: VTruckingBillingStatementItem; Relationships: [] };
      v_trucking_billing_candidates: { Row: VTruckingBillingCandidate; Relationships: [] };
      v_trucking_rates: { Row: TruckingRate; Relationships: [] };
      v_invoices_with_assignment: { Row: Invoice & { is_assigned: boolean }; Relationships: [] };
      v_mondial_billing_statements: { Row: VMondialBillingStatement; Relationships: [] };
      v_route_plan_drop_times_full: { Row: VRoutePlanDropTimeFull; Relationships: [] };
      v_store_delivery_remarks: {
        Row: {
          store_name: string | null;
          store_address: string | null;
          route_plan_truck_id: string;
          plate_number: string | null;
          driver_name: string | null;
          route_date: string;
          drop_no: number;
          remarks: string | null;
          updated_at: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      generate_mondial_billing_statement: {
        Args: { p_period_start: string; p_period_end: string };
        Returns: string;
      };
      get_route_trucks_for_date: {
        Args: { p_route_date: string };
        Returns: DriverRouteTruck[];
      };
      submit_driver_drop_times: {
        Args: {
          p_truck_id: string;
          p_time_left_office: string | null;
          p_recorded_by: string | null;
          p_drops: {
            drop_no: number;
            time_in: string | null;
            time_out: string | null;
            odometer_in?: number | null;
            odometer_out?: number | null;
            remarks?: string | null;
          }[];
          p_odometer_left_office?: number | null;
          p_time_returned_to_office?: string | null;
          p_odometer_returned_to_office?: number | null;
        };
        Returns: {
          truck_id: string;
          plate_number: string | null;
          driver_name: string | null;
          route_date: string;
          time_left_office: string | null;
          odometer_left_office: number | null;
          time_returned_to_office: string | null;
          odometer_returned_to_office: number | null;
          drops: {
            drop_no: number;
            time_in: string | null;
            time_out: string | null;
            odometer_in: number | null;
            odometer_out: number | null;
            remarks: string | null;
          }[];
        };
      };
      get_store_delivery_reminders: {
        Args: {
          p_store_name: string;
          p_exclude_route_plan_truck_id?: string | null;
          p_limit?: number;
          p_store_address?: string | null;
        };
        Returns: StoreDeliveryReminder[];
      };
      get_flo_principal_delivery_lookup: {
        Args: { p_document_no: string };
        Returns: {
          invoice_number: string;
          retail_chain_account: string;
          branch_address: string | null;
          total_amount: number;
        }[];
      };
    };
  };
}
