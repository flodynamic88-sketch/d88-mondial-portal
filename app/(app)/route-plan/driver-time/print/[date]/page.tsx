"use client";

/**
 * Printable Driver Time & Delivery Report -- one route date, every truck.
 *
 * Reached via the "Print Daily Report" link on each Daily Summary card in
 * app/(app)/route-plan/driver-time/page.tsx (/route-plan/driver-time/print/
 * YYYY-MM-DD). Consolidates everything office staff need to review a day's
 * deliveries in one printable sheet:
 *   - Per-truck per-store log (time in/out, dwell, travel, odometer, remarks --
 *     remarks are shown inline per drop row, no separate consolidated section)
 *   - Day summary (total km, avg dwell, total delivery time, slow stores)
 *   - Fuel/gas consumption: diesel price per liter is entered once for the
 *     day (shared across trucks, since it's one pump price), fuel efficiency
 *     (km/L) is editable per truck (defaults to 4 km/L, adjust per vehicle),
 *     and liters used + cost are computed from each truck's logged km. Both
 *     inputs are persisted (0111_fuel_settings_persist.sql) -- diesel price
 *     keyed by route_date (route_fuel_prices), fuel efficiency keyed by
 *     route_plan_truck_id (route_plan_truck_fuel_efficiency) -- loaded on
 *     page open and saved on blur, so the Monthly Driver Time & Delivery
 *     Report can compute a fuel-cost-per-day breakdown. Still editable fresh
 *     each time this report is printed, same as before.
 */

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { fetchAllRows } from "@/lib/fetchAllRows";
import type { VRoutePlanDropTimeFull } from "@/types/database";

const DEFAULT_KM_PER_LITER = "4";

function formatMinutes(mins: number | null): string {
  if (mins === null || mins === undefined || Number.isNaN(mins)) return "—";
  const total = Math.round(mins);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h <= 0) return `${m}m`;
  return `${h}h ${m}m`;
}

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

function formatKm(km: number | null): string {
  if (km === null || km === undefined || Number.isNaN(km)) return "—";
  return `${km.toLocaleString("en-PH", { maximumFractionDigits: 1 })} km`;
}

function formatLiters(l: number | null): string {
  if (l === null || l === undefined || Number.isNaN(l)) return "—";
  return `${l.toLocaleString("en-PH", { maximumFractionDigits: 2 })} L`;
}

function formatPeso(n: number | null): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return `₱${n.toLocaleString("en-PH", { maximumFractionDigits: 2 })}`;
}

interface TruckGroup {
  route_plan_truck_id: string;
  plate_number: string | null;
  driver_name: string | null;
  time_left_office: string | null;
  odometer_left_office: number | null;
  time_returned_to_office: string | null;
  odometer_returned_to_office: number | null;
  drops: VRoutePlanDropTimeFull[];
}

export default function PrintDriverTimeDailyReportPage() {
  const params = useParams();
  const date = typeof params?.date === "string" ? params.date : "";

  const [rows, setRows] = useState<VRoutePlanDropTimeFull[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Day-level gas price (shared), and per-truck fuel efficiency overrides --
  // persisted to route_fuel_prices / route_plan_truck_fuel_efficiency (0111),
  // seeded below and saved on blur.
  const [dieselPrice, setDieselPrice] = useState("");
  const [efficiencyOverrides, setEfficiencyOverrides] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!date) return;
    (async () => {
      setLoading(true);
      setErrorMsg(null);
      const supabase = createClient();
      const { data, error } = await fetchAllRows<VRoutePlanDropTimeFull>((from, to) =>
        supabase
          .from("v_route_plan_drop_times_full")
          .select("*")
          .eq("route_date", date)
          .order("plate_number", { ascending: true })
          .order("drop_no", { ascending: true })
          .range(from, to)
      );
      if (error) {
        setErrorMsg(error.message);
        setRows([]);
      } else {
        setRows(data || []);
      }
      setLoading(false);
    })();
  }, [date]);

  // Seed the day's diesel price from a previously saved value, if any (0111).
  useEffect(() => {
    if (!date) return;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase
        .from("route_fuel_prices")
        .select("diesel_price_per_liter")
        .eq("route_date", date)
        .maybeSingle();
      if (data && data.diesel_price_per_liter !== null && data.diesel_price_per_liter !== undefined) {
        setDieselPrice(String(data.diesel_price_per_liter));
      }
    })();
  }, [date]);

  // Seed per-truck fuel efficiency from previously saved values, if any
  // (0111). Runs once the truck ids for this date are known from rows.
  useEffect(() => {
    const truckIds = Array.from(new Set(rows.map((r) => r.route_plan_truck_id)));
    if (truckIds.length === 0) return;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase
        .from("route_plan_truck_fuel_efficiency")
        .select("route_plan_truck_id, km_per_liter")
        .in("route_plan_truck_id", truckIds);
      if (!data || data.length === 0) return;
      setEfficiencyOverrides((prev) => {
        const next = { ...prev };
        data.forEach((row) => {
          if (
            row.km_per_liter !== null &&
            row.km_per_liter !== undefined &&
            next[row.route_plan_truck_id] === undefined
          ) {
            next[row.route_plan_truck_id] = String(row.km_per_liter);
          }
        });
        return next;
      });
    })();
  }, [rows]);

  // Persist the day's diesel price on blur (0111).
  async function persistDieselPrice(value: string) {
    if (!date) return;
    const supabase = createClient();
    const num = parseFloat(value);
    await supabase
      .from("route_fuel_prices")
      .upsert(
        { route_date: date, diesel_price_per_liter: Number.isFinite(num) ? num : null },
        { onConflict: "route_date" }
      );
  }

  // Persist a truck's fuel efficiency (km/L) on blur (0111).
  async function persistEfficiency(truckId: string, value: string) {
    const supabase = createClient();
    const num = parseFloat(value);
    await supabase
      .from("route_plan_truck_fuel_efficiency")
      .upsert(
        { route_plan_truck_id: truckId, km_per_liter: Number.isFinite(num) ? num : null },
        { onConflict: "route_plan_truck_id" }
      );
  }

  const groups = useMemo<TruckGroup[]>(() => {
    const byTruck = new Map<string, TruckGroup>();
    rows.forEach((r) => {
      const existing = byTruck.get(r.route_plan_truck_id);
      if (existing) {
        existing.drops.push(r);
      } else {
        byTruck.set(r.route_plan_truck_id, {
          route_plan_truck_id: r.route_plan_truck_id,
          plate_number: r.plate_number,
          driver_name: r.driver_name,
          time_left_office: r.time_left_office,
          odometer_left_office: r.odometer_left_office,
          time_returned_to_office: r.time_returned_to_office,
          odometer_returned_to_office: r.odometer_returned_to_office,
          drops: [r],
        });
      }
    });
    return Array.from(byTruck.values()).sort((a, b) =>
      (a.plate_number || "").localeCompare(b.plate_number || "")
    );
  }, [rows]);

  // Per-truck total km, fuel liters used, and fuel cost -- the latter two
  // computed live from the editable inputs above.
  const truckFuel = useMemo(() => {
    const map = new Map<
      string,
      { totalKm: number | null; efficiency: number | null; liters: number | null; cost: number | null }
    >();
    const price = parseFloat(dieselPrice);
    const priceNum = Number.isFinite(price) && price > 0 ? price : null;

    groups.forEach((g) => {
      const kmValues = g.drops.map((d) => d.km_traveled).filter((v): v is number => v !== null);
      const totalKm = kmValues.length === 0 ? null : kmValues.reduce((a, b) => a + b, 0);

      const effRaw = efficiencyOverrides[g.route_plan_truck_id] ?? DEFAULT_KM_PER_LITER;
      const eff = parseFloat(effRaw);
      const efficiency = Number.isFinite(eff) && eff > 0 ? eff : null;

      const liters = totalKm !== null && efficiency !== null ? totalKm / efficiency : null;
      const cost = liters !== null && priceNum !== null ? liters * priceNum : null;

      map.set(g.route_plan_truck_id, { totalKm, efficiency, liters, cost });
    });
    return map;
  }, [groups, efficiencyOverrides, dieselPrice]);

  const dayFuelTotals = useMemo(() => {
    let totalKm = 0;
    let totalLiters = 0;
    let totalCost = 0;
    let anyKm = false;
    let anyLiters = false;
    let anyCost = false;
    truckFuel.forEach((v) => {
      if (v.totalKm !== null) {
        totalKm += v.totalKm;
        anyKm = true;
      }
      if (v.liters !== null) {
        totalLiters += v.liters;
        anyLiters = true;
      }
      if (v.cost !== null) {
        totalCost += v.cost;
        anyCost = true;
      }
    });
    return {
      totalKm: anyKm ? totalKm : null,
      totalLiters: anyLiters ? totalLiters : null,
      totalCost: anyCost ? totalCost : null,
    };
  }, [truckFuel]);

  // Day summary: total km, avg dwell, total delivery time, flagged slow stops.
  const daySummary = useMemo(() => {
    const allDrops = groups.flatMap((g) => g.drops);

    const kmValues = allDrops.map((d) => d.km_traveled).filter((v): v is number => v !== null);
    const totalKm = kmValues.length === 0 ? null : kmValues.reduce((a, b) => a + b, 0);

    const dwellValues = allDrops.map((d) => d.dwell_minutes).filter((v): v is number => v !== null);
    const avgDwell =
      dwellValues.length === 0 ? null : dwellValues.reduce((a, b) => a + b, 0) / dwellValues.length;

    const outliers =
      avgDwell === null
        ? []
        : allDrops
            .filter((d) => d.dwell_minutes !== null && d.dwell_minutes > avgDwell * 1.5)
            .map((d) => ({
              plate_number: d.plate_number,
              store_name: d.store_name,
              drop_no: d.drop_no,
              dwell_minutes: d.dwell_minutes as number,
            }))
            .sort((a, b) => b.dwell_minutes - a.dwell_minutes);

    let totalElapsedMinutes: number | null = null;
    let trucksWithElapsed = 0;
    groups.forEach((g) => {
      if (!g.time_left_office) return;
      const lastOut = g.drops
        .map((d) => d.time_out)
        .filter((v): v is string => v !== null)
        .sort()
        .pop();
      if (!lastOut) return;
      const start = new Date(g.time_left_office).getTime();
      const end = new Date(lastOut).getTime();
      if (Number.isNaN(start) || Number.isNaN(end) || end < start) return;
      totalElapsedMinutes = (totalElapsedMinutes ?? 0) + (end - start) / 60000;
      trucksWithElapsed += 1;
    });

    // Total Time (Office to Office): time left office -> time returned to
    // office, summed across trucks that have both timestamps logged (0109).
    let totalRoundTripMinutes: number | null = null;
    let trucksWithRoundTrip = 0;
    groups.forEach((g) => {
      if (!g.time_left_office || !g.time_returned_to_office) return;
      const start = new Date(g.time_left_office).getTime();
      const end = new Date(g.time_returned_to_office).getTime();
      if (Number.isNaN(start) || Number.isNaN(end) || end < start) return;
      totalRoundTripMinutes = (totalRoundTripMinutes ?? 0) + (end - start) / 60000;
      trucksWithRoundTrip += 1;
    });

    return {
      totalKm,
      stopsWithKm: kmValues.length,
      avgDwell,
      totalElapsedMinutes,
      trucksWithElapsed,
      totalRoundTripMinutes,
      trucksWithRoundTrip,
      truckCount: groups.length,
      stopCount: allDrops.length,
      outliers,
    };
  }, [groups]);

  const formattedDate = date
    ? new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : "";

  return (
    <div className="pb-16">
      <div className="no-print mx-auto mb-4 flex max-w-5xl items-center justify-between">
        <p className="text-sm text-gray-500">
          {groups.length} truck{groups.length === 1 ? "" : "s"} logged on this date
        </p>
        <button type="button" className="btn-primary" onClick={() => window.print()}>
          Print / Save as PDF
        </button>
      </div>
      {errorMsg && <p className="no-print mx-auto mb-4 max-w-5xl text-sm text-red-600">{errorMsg}</p>}
      {loading && <p className="no-print mx-auto mb-4 max-w-5xl text-sm text-gray-400">Loading…</p>}

      <style>{`
        @media print {
          @page { size: portrait; margin: 8mm; }
        }
      `}</style>

      <div className="printable-area mx-auto max-w-5xl overflow-hidden rounded-2xl border border-gray-200 bg-white p-8 shadow-panel print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:p-4 print:shadow-none">
        {/* Letterhead */}
        <div className="flex items-start justify-between gap-6 border-b-2 border-brand-600 pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-gray-400">
              Dynamic88 Solutions
            </p>
            <h1 className="mt-1 text-2xl font-bold uppercase leading-tight tracking-wide text-gray-900">
              Driver Time &amp; Delivery Report
            </h1>
          </div>
          <div className="text-right">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gray-400">Date</p>
            <p className="mt-1 text-lg font-bold leading-tight text-gray-900">{formattedDate}</p>
          </div>
        </div>

        {!loading && !errorMsg && groups.length === 0 && (
          <p className="mt-6 text-sm text-gray-400">No driver time log entries for this date.</p>
        )}

        {/* Day Summary */}
        {!loading && groups.length > 0 && (
          <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5 print:break-inside-avoid">
            <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
              <p className="text-[10px] font-semibold uppercase text-gray-500">Total KM Used</p>
              <p className="mt-1 text-xl font-bold text-emerald-700">{formatKm(daySummary.totalKm)}</p>
            </div>
            <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
              <p className="text-[10px] font-semibold uppercase text-gray-500">Avg. Dwell / Store</p>
              <p className="mt-1 text-xl font-bold text-amber-700">{formatMinutes(daySummary.avgDwell)}</p>
            </div>
            <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
              <p className="text-[10px] font-semibold uppercase text-gray-500">Total Delivery Time</p>
              <p className="mt-1 text-xl font-bold text-blue-700">
                {formatMinutes(daySummary.totalElapsedMinutes)}
              </p>
            </div>
            <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
              <p className="text-[10px] font-semibold uppercase text-gray-500">
                Total Time (Office to Office)
              </p>
              <p className="mt-1 text-xl font-bold text-indigo-700">
                {formatMinutes(daySummary.totalRoundTripMinutes)}
              </p>
            </div>
            <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
              <p className="text-[10px] font-semibold uppercase text-gray-500">Stores Flagged (slow)</p>
              <p className="mt-1 text-xl font-bold text-red-700">{daySummary.outliers.length}</p>
            </div>
          </div>
        )}

        {!loading && daySummary.outliers.length > 0 && (
          <div className="mt-4 print:break-inside-avoid">
            <p className="text-xs font-semibold uppercase text-gray-500">Longer-than-usual Stops</p>
            <ul className="mt-2 flex flex-col gap-1">
              {daySummary.outliers.map((o, idx) => (
                <li
                  key={idx}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-red-50 px-3 py-1.5 text-xs"
                >
                  <span className="text-gray-700">
                    <span className="font-medium text-gray-800">{o.store_name || `Drop ${o.drop_no}`}</span>{" "}
                    <span className="text-gray-400">· {o.plate_number || "—"}</span>
                  </span>
                  <span className="font-semibold text-red-700">{formatMinutes(o.dwell_minutes)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Fuel / Gas Consumption */}
        {!loading && groups.length > 0 && (
          <div className="mt-6 print:break-inside-avoid">
            <p className="text-sm font-semibold text-gray-800">Fuel / Gas Consumption</p>
            <p className="text-[11px] text-gray-500">
              Enter today&apos;s diesel price per liter -- liters used and total cost per truck are
              computed from each truck&apos;s logged km and its fuel efficiency (adjust per vehicle
              if needed).
            </p>

            <div className="no-print mt-2 flex items-end gap-3">
              <div>
                <label className="label" htmlFor="dieselPrice">
                  Diesel Price (₱ / liter)
                </label>
                <input
                  id="dieselPrice"
                  type="number"
                  step="0.01"
                  min="0"
                  className="input max-w-[160px]"
                  placeholder="e.g. 60.50"
                  value={dieselPrice}
                  onChange={(e) => setDieselPrice(e.target.value)}
                  onBlur={(e) => {
                    void persistDieselPrice(e.target.value);
                  }}
                />
              </div>
            </div>
            <p className="mt-1 hidden text-sm font-semibold text-gray-800 print:block">
              Diesel Price Used: {dieselPrice ? `₱${dieselPrice} / liter` : "—"}
            </p>

            <table className="mt-3 w-full border-collapse text-xs">
              <thead>
                <tr className="bg-gray-50 text-left uppercase text-[10px] text-gray-500">
                  <th className="border border-gray-200 px-2 py-1">Truck</th>
                  <th className="border border-gray-200 px-2 py-1">Total KM</th>
                  <th className="border border-gray-200 px-2 py-1">Fuel Efficiency (km/L)</th>
                  <th className="border border-gray-200 px-2 py-1">Liters Used</th>
                  <th className="border border-gray-200 px-2 py-1">Fuel Cost</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => {
                  const fuel = truckFuel.get(g.route_plan_truck_id);
                  const effValue = efficiencyOverrides[g.route_plan_truck_id] ?? DEFAULT_KM_PER_LITER;
                  return (
                    <tr key={g.route_plan_truck_id}>
                      <td className="border border-gray-200 px-2 py-1 font-medium">
                        {g.plate_number || "—"}
                        <div className="text-[10px] font-normal text-gray-400">
                          {g.driver_name || ""}
                        </div>
                      </td>
                      <td className="border border-gray-200 px-2 py-1">{formatKm(fuel?.totalKm ?? null)}</td>
                      <td className="border border-gray-200 px-2 py-1">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          className="no-print w-20 rounded border border-gray-200 px-1 py-0.5 text-xs"
                          value={effValue}
                          onChange={(e) =>
                            setEfficiencyOverrides((prev) => ({
                              ...prev,
                              [g.route_plan_truck_id]: e.target.value,
                            }))
                          }
                          onBlur={(e) => {
                            void persistEfficiency(g.route_plan_truck_id, e.target.value);
                          }}
                        />
                        <span className="hidden print:inline">{effValue} km/L</span>
                      </td>
                      <td className="border border-gray-200 px-2 py-1">{formatLiters(fuel?.liters ?? null)}</td>
                      <td className="border border-gray-200 px-2 py-1 font-semibold">
                        {formatPeso(fuel?.cost ?? null)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-gray-50 font-semibold">
                  <td className="border border-gray-200 px-2 py-1 text-right" colSpan={2}>
                    Day Total
                  </td>
                  <td className="border border-gray-200 px-2 py-1"></td>
                  <td className="border border-gray-200 px-2 py-1">
                    {formatLiters(dayFuelTotals.totalLiters)}
                  </td>
                  <td className="border border-gray-200 px-2 py-1">{formatPeso(dayFuelTotals.totalCost)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* Per-truck per-store log */}
        {!loading &&
          groups.map((g) => (
            <div key={g.route_plan_truck_id} className="mt-6 print:break-inside-avoid">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-1">
                <p className="text-sm font-semibold text-gray-800">
                  {g.plate_number || "—"}{" "}
                  <span className="font-normal text-gray-500">
                    · {g.driver_name || "No driver name on file"}
                  </span>
                </p>
                <p className="text-[11px] text-gray-500">
                  Left Office: {formatTime(g.time_left_office)} · Odo:{" "}
                  {formatKm(g.odometer_left_office)}
                  <br />
                  Returned: {formatTime(g.time_returned_to_office)} · Odo:{" "}
                  {formatKm(g.odometer_returned_to_office)}
                </p>
              </div>

              <table className="mt-2 w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-gray-50 text-left uppercase text-[9px] text-gray-500">
                    <th className="border border-gray-200 px-1.5 py-1">Drop</th>
                    <th className="border border-gray-200 px-1.5 py-1">Store</th>
                    <th className="border border-gray-200 px-1.5 py-1">Time In</th>
                    <th className="border border-gray-200 px-1.5 py-1">Time Out</th>
                    <th className="border border-gray-200 px-1.5 py-1">Dwell</th>
                    <th className="border border-gray-200 px-1.5 py-1">Travel</th>
                    <th className="border border-gray-200 px-1.5 py-1">Odo In</th>
                    <th className="border border-gray-200 px-1.5 py-1">Odo Out</th>
                    <th className="border border-gray-200 px-1.5 py-1">KM</th>
                    <th className="border border-gray-200 px-1.5 py-1">Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {g.drops
                    .slice()
                    .sort((a, b) => a.drop_no - b.drop_no)
                    .map((d) => (
                      <tr key={`${d.route_plan_truck_id}-${d.drop_no}`}>
                        <td className="border border-gray-200 px-1.5 py-1 font-medium">{d.drop_no}</td>
                        <td className="border border-gray-200 px-1.5 py-1">
                          <div className="font-medium text-gray-800">{d.store_name || "—"}</div>
                          <div className="text-[9px] text-gray-400">{d.store_address || ""}</div>
                        </td>
                        <td className="border border-gray-200 px-1.5 py-1">{formatTime(d.time_in)}</td>
                        <td className="border border-gray-200 px-1.5 py-1">{formatTime(d.time_out)}</td>
                        <td className="border border-gray-200 px-1.5 py-1">{formatMinutes(d.dwell_minutes)}</td>
                        <td className="border border-gray-200 px-1.5 py-1">{formatMinutes(d.travel_minutes)}</td>
                        <td className="border border-gray-200 px-1.5 py-1">{d.odometer_in ?? "—"}</td>
                        <td className="border border-gray-200 px-1.5 py-1">{d.odometer_out ?? "—"}</td>
                        <td className="border border-gray-200 px-1.5 py-1">{formatKm(d.km_traveled)}</td>
                        <td
                          className={`border border-gray-200 px-1.5 py-1 whitespace-pre-wrap ${
                            d.remarks && d.remarks.trim() !== ""
                              ? "bg-amber-50 font-medium italic text-gray-800"
                              : "text-gray-400"
                          }`}
                        >
                          {d.remarks && d.remarks.trim() !== "" ? d.remarks : "—"}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ))}

        {/* Signature block */}
        {!loading && groups.length > 0 && (
          <div className="mt-12 grid grid-cols-2 gap-8 text-xs print:break-inside-avoid">
            <div className="flex flex-col justify-end">
              <div>&nbsp;</div>
              <div className="mt-1 border-t border-gray-300 pt-1 text-gray-500">
                Prepared By (Logistics) / Date
              </div>
            </div>
            <div className="flex flex-col justify-end">
              <div>&nbsp;</div>
              <div className="mt-1 border-t border-gray-300 pt-1 text-gray-500">
                Noted By / Date
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
