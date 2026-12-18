"use client";

/**
 * Monthly Driver Time & Delivery Report -- full calendar month, one row per
 * day (every day in the month, including days with zero route-plan
 * activity), reached via the "Monthly Report" month-picker on
 * app/(app)/route-plan/driver-time/page.tsx
 * (/route-plan/driver-time/monthly/YYYY-MM).
 *
 * Shows a Monthly Summary (totals/averages for the whole month) followed by
 * the day-by-day breakdown table: km traveled, liters used (gas/fuel
 * consumption), diesel price used, fuel cost, drops completed, average
 * dwell time, total delivery time, and total time office-to-office -- all
 * per day.
 *
 * Fuel cost and diesel price depend on route_fuel_prices (day-level) and
 * liters additionally on route_plan_truck_fuel_efficiency (per truck), both
 * persisted starting with 0111_fuel_settings_persist.sql. Per explicit user
 * decision, days before that migration show a blank diesel price and fuel
 * cost -- every other column (km, drops, dwell time, total time, etc.) is
 * unaffected since it comes from v_route_plan_drop_times_full, which has
 * always recorded that data. Liters used still computes with the same 4
 * km/L fallback the daily print page has always used when nothing's been
 * saved for a truck yet, since that only needs an assumed efficiency, not
 * an actual recorded price.
 */

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { fetchAllRows } from "@/lib/fetchAllRows";
import type { VRoutePlanDropTimeFull } from "@/types/database";

const DEFAULT_KM_PER_LITER = 4;

function formatMinutes(mins: number | null): string {
  if (mins === null || mins === undefined || Number.isNaN(mins)) return "—";
  const total = Math.round(mins);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h <= 0) return `${m}m`;
  return `${h}h ${m}m`;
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

function isValidMonth(m: string): boolean {
  return /^\d{4}-\d{2}$/.test(m);
}

interface TruckDayGroup {
  route_plan_truck_id: string;
  route_date: string;
  time_left_office: string | null;
  time_returned_to_office: string | null;
  drops: VRoutePlanDropTimeFull[];
}

interface MonthDayRow {
  date: string; // YYYY-MM-DD
  hasData: boolean;
  totalKm: number | null;
  liters: number | null;
  dieselPrice: number | null;
  fuelCost: number | null;
  dropsCompleted: number;
  avgDwell: number | null;
  totalElapsedMinutes: number | null;
  totalRoundTripMinutes: number | null;
}

export default function MonthlyDriverTimeReportPage() {
  const params = useParams();
  const month = typeof params?.month === "string" ? params.month : "";
  const monthValid = isValidMonth(month);

  const [rows, setRows] = useState<VRoutePlanDropTimeFull[]>([]);
  const [priceByDate, setPriceByDate] = useState<Record<string, number>>({});
  const [efficiencyByTruck, setEfficiencyByTruck] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [yearNum, monthNum] = monthValid ? month.split("-").map(Number) : [0, 0];
  const daysInMonth = monthValid ? new Date(yearNum, monthNum, 0).getDate() : 0;
  const monthStart = monthValid ? `${month}-01` : "";
  const monthEnd = monthValid ? `${month}-${String(daysInMonth).padStart(2, "0")}` : "";

  useEffect(() => {
    if (!monthValid) return;
    (async () => {
      setLoading(true);
      setErrorMsg(null);
      const supabase = createClient();

      const { data: dropRows, error: dropErr } = await fetchAllRows<VRoutePlanDropTimeFull>(
        (from, to) =>
          supabase
            .from("v_route_plan_drop_times_full")
            .select("*")
            .gte("route_date", monthStart)
            .lte("route_date", monthEnd)
            .order("route_date", { ascending: true })
            .range(from, to)
      );
      if (dropErr) {
        setErrorMsg(dropErr.message);
        setRows([]);
        setLoading(false);
        return;
      }
      setRows(dropRows || []);

      const { data: priceRows } = await supabase
        .from("route_fuel_prices")
        .select("route_date, diesel_price_per_liter")
        .gte("route_date", monthStart)
        .lte("route_date", monthEnd);
      const priceMap: Record<string, number> = {};
      (priceRows || []).forEach((p) => {
        if (p.diesel_price_per_liter !== null && p.diesel_price_per_liter !== undefined) {
          priceMap[p.route_date] = p.diesel_price_per_liter;
        }
      });
      setPriceByDate(priceMap);

      const truckIds = Array.from(new Set((dropRows || []).map((r) => r.route_plan_truck_id)));
      if (truckIds.length > 0) {
        const { data: effRows } = await supabase
          .from("route_plan_truck_fuel_efficiency")
          .select("route_plan_truck_id, km_per_liter")
          .in("route_plan_truck_id", truckIds);
        const effMap: Record<string, number> = {};
        (effRows || []).forEach((e) => {
          if (e.km_per_liter !== null && e.km_per_liter !== undefined) {
            effMap[e.route_plan_truck_id] = e.km_per_liter;
          }
        });
        setEfficiencyByTruck(effMap);
      } else {
        setEfficiencyByTruck({});
      }

      setLoading(false);
    })();
  }, [monthValid, monthStart, monthEnd]);

  // Per truck, per day groups -- same grouping the daily summary page uses,
  // but keyed with route_date alongside the truck id so each day's trucks
  // can be aggregated separately.
  const truckDayGroups = useMemo<TruckDayGroup[]>(() => {
    const byKey = new Map<string, TruckDayGroup>();
    rows.forEach((r) => {
      const key = `${r.route_plan_truck_id}__${r.route_date}`;
      const existing = byKey.get(key);
      if (existing) {
        existing.drops.push(r);
      } else {
        byKey.set(key, {
          route_plan_truck_id: r.route_plan_truck_id,
          route_date: r.route_date,
          time_left_office: r.time_left_office,
          time_returned_to_office: r.time_returned_to_office,
          drops: [r],
        });
      }
    });
    return Array.from(byKey.values());
  }, [rows]);

  const dayRows = useMemo<MonthDayRow[]>(() => {
    if (!monthValid) return [];

    const byDate = new Map<string, TruckDayGroup[]>();
    truckDayGroups.forEach((g) => {
      const list = byDate.get(g.route_date);
      if (list) list.push(g);
      else byDate.set(g.route_date, [g]);
    });

    const result: MonthDayRow[] = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const date = `${month}-${String(day).padStart(2, "0")}`;
      const dayGroups = byDate.get(date) || [];

      if (dayGroups.length === 0) {
        result.push({
          date,
          hasData: false,
          totalKm: null,
          liters: null,
          dieselPrice: priceByDate[date] ?? null,
          fuelCost: null,
          dropsCompleted: 0,
          avgDwell: null,
          totalElapsedMinutes: null,
          totalRoundTripMinutes: null,
        });
        continue;
      }

      const allDrops = dayGroups.flatMap((g) => g.drops);

      const kmValues = allDrops.map((d) => d.km_traveled).filter((v): v is number => v !== null);
      const totalKm = kmValues.length === 0 ? null : kmValues.reduce((a, b) => a + b, 0);

      const dwellValues = allDrops.map((d) => d.dwell_minutes).filter((v): v is number => v !== null);
      const avgDwell =
        dwellValues.length === 0 ? null : dwellValues.reduce((a, b) => a + b, 0) / dwellValues.length;

      const dropsCompleted = allDrops.filter((d) => d.time_in && d.time_out).length;

      let totalElapsedMinutes: number | null = null;
      dayGroups.forEach((g) => {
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
      });

      let totalRoundTripMinutes: number | null = null;
      dayGroups.forEach((g) => {
        if (!g.time_left_office || !g.time_returned_to_office) return;
        const start = new Date(g.time_left_office).getTime();
        const end = new Date(g.time_returned_to_office).getTime();
        if (Number.isNaN(start) || Number.isNaN(end) || end < start) return;
        totalRoundTripMinutes = (totalRoundTripMinutes ?? 0) + (end - start) / 60000;
      });

      // Liters used per truck that ran this day -- efficiency falls back to
      // the same 4 km/L default the daily print page has always used when
      // nothing's been saved for that truck yet (0111).
      let liters: number | null = null;
      dayGroups.forEach((g) => {
        const truckKm = g.drops
          .map((d) => d.km_traveled)
          .filter((v): v is number => v !== null)
          .reduce((a, b) => a + b, 0);
        if (truckKm <= 0) return;
        const efficiency = efficiencyByTruck[g.route_plan_truck_id] ?? DEFAULT_KM_PER_LITER;
        if (efficiency <= 0) return;
        liters = (liters ?? 0) + truckKm / efficiency;
      });

      const dieselPrice = priceByDate[date] ?? null;
      const fuelCost = liters !== null && dieselPrice !== null ? liters * dieselPrice : null;

      result.push({
        date,
        hasData: true,
        totalKm,
        liters,
        dieselPrice,
        fuelCost,
        dropsCompleted,
        avgDwell,
        totalElapsedMinutes,
        totalRoundTripMinutes,
      });
    }
    return result;
  }, [monthValid, daysInMonth, month, truckDayGroups, priceByDate, efficiencyByTruck]);

  const monthlySummary = useMemo(() => {
    const daysWithData = dayRows.filter((d) => d.hasData);
    const sum = (vals: (number | null)[]) => {
      const present = vals.filter((v): v is number => v !== null);
      return present.length === 0 ? null : present.reduce((a, b) => a + b, 0);
    };
    const avg = (vals: (number | null)[]) => {
      const present = vals.filter((v): v is number => v !== null);
      return present.length === 0 ? null : present.reduce((a, b) => a + b, 0) / present.length;
    };
    return {
      daysWithData: daysWithData.length,
      daysInMonth: dayRows.length,
      totalKm: sum(dayRows.map((d) => d.totalKm)),
      totalLiters: sum(dayRows.map((d) => d.liters)),
      totalFuelCost: sum(dayRows.map((d) => d.fuelCost)),
      avgDieselPrice: avg(dayRows.map((d) => d.dieselPrice)),
      totalDrops: dayRows.reduce((a, d) => a + d.dropsCompleted, 0),
      avgDwell: avg(dayRows.map((d) => d.avgDwell)),
      totalElapsedMinutes: sum(dayRows.map((d) => d.totalElapsedMinutes)),
      totalRoundTripMinutes: sum(dayRows.map((d) => d.totalRoundTripMinutes)),
    };
  }, [dayRows]);

  const formattedMonth = monthValid
    ? new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
      })
    : "";

  if (!monthValid) {
    return (
      <div className="mx-auto max-w-5xl p-8">
        <p className="text-sm text-red-600">Invalid month in URL. Expected format: YYYY-MM.</p>
      </div>
    );
  }

  return (
    <div className="pb-16">
      <div className="no-print mx-auto mb-4 flex max-w-6xl items-center justify-between">
        <p className="text-sm text-gray-500">
          {monthlySummary.daysWithData} of {monthlySummary.daysInMonth} days have route plan activity
        </p>
        <button type="button" className="btn-primary" onClick={() => window.print()}>
          Print / Save as PDF
        </button>
      </div>
      {errorMsg && <p className="no-print mx-auto mb-4 max-w-6xl text-sm text-red-600">{errorMsg}</p>}
      {loading && <p className="no-print mx-auto mb-4 max-w-6xl text-sm text-gray-400">Loading…</p>}

      <style>{`
        @media print {
          @page { size: landscape; margin: 8mm; }
        }
      `}</style>

      <div className="printable-area mx-auto max-w-6xl overflow-hidden rounded-2xl border border-gray-200 bg-white p-8 shadow-panel print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:p-4 print:shadow-none">
        {/* Letterhead */}
        <div className="flex items-start justify-between gap-6 border-b-2 border-brand-600 pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-gray-400">
              Dynamic88 Solutions
            </p>
            <h1 className="mt-1 text-2xl font-bold uppercase leading-tight tracking-wide text-gray-900">
              Monthly Driver Time &amp; Delivery Report
            </h1>
          </div>
          <div className="text-right">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gray-400">Month</p>
            <p className="mt-1 text-lg font-bold leading-tight text-gray-900">{formattedMonth}</p>
          </div>
        </div>

        {/* Monthly Summary */}
        {!loading && (
          <div className="mt-6 print:break-inside-avoid">
            <p className="text-sm font-semibold text-gray-800">Monthly Summary</p>
            <div className="mt-2 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                <p className="text-[10px] font-semibold uppercase text-gray-500">Total KM Used</p>
                <p className="mt-1 text-xl font-bold text-emerald-700">{formatKm(monthlySummary.totalKm)}</p>
              </div>
              <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                <p className="text-[10px] font-semibold uppercase text-gray-500">
                  Total Gas/Fuel Consumption
                </p>
                <p className="mt-1 text-xl font-bold text-emerald-700">
                  {formatLiters(monthlySummary.totalLiters)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                <p className="text-[10px] font-semibold uppercase text-gray-500">Total Fuel Cost</p>
                <p className="mt-1 text-xl font-bold text-emerald-700">
                  {formatPeso(monthlySummary.totalFuelCost)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                <p className="text-[10px] font-semibold uppercase text-gray-500">Avg. Diesel Price</p>
                <p className="mt-1 text-xl font-bold text-gray-800">
                  {monthlySummary.avgDieselPrice !== null
                    ? `${formatPeso(monthlySummary.avgDieselPrice)} / L`
                    : "—"}
                </p>
              </div>
              <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                <p className="text-[10px] font-semibold uppercase text-gray-500">Total Drops Completed</p>
                <p className="mt-1 text-xl font-bold text-gray-800">{monthlySummary.totalDrops}</p>
              </div>
              <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                <p className="text-[10px] font-semibold uppercase text-gray-500">Avg. Dwell Time / Store</p>
                <p className="mt-1 text-xl font-bold text-amber-700">
                  {formatMinutes(monthlySummary.avgDwell)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                <p className="text-[10px] font-semibold uppercase text-gray-500">Total Delivery Time</p>
                <p className="mt-1 text-xl font-bold text-blue-700">
                  {formatMinutes(monthlySummary.totalElapsedMinutes)}
                </p>
              </div>
              <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                <p className="text-[10px] font-semibold uppercase text-gray-500">
                  Total Time (Office to Office)
                </p>
                <p className="mt-1 text-xl font-bold text-indigo-700">
                  {formatMinutes(monthlySummary.totalRoundTripMinutes)}
                </p>
              </div>
            </div>
            {monthlySummary.daysWithData < monthlySummary.daysInMonth && (
              <p className="mt-2 text-[11px] text-gray-400">
                {monthlySummary.daysInMonth - monthlySummary.daysWithData} day
                {monthlySummary.daysInMonth - monthlySummary.daysWithData === 1 ? "" : "s"} this month have
                no logged route plan activity and show blank below. Diesel price / fuel cost also read
                blank for any day before fuel settings started being saved.
              </p>
            )}
          </div>
        )}

        {/* Day-by-day breakdown */}
        {!loading && (
          <div className="mt-6 print:break-inside-avoid">
            <p className="text-sm font-semibold text-gray-800">Day-by-Day Breakdown</p>
            <table className="mt-2 w-full border-collapse text-[11px]">
              <thead>
                <tr className="bg-gray-50 text-left uppercase text-[9px] text-gray-500">
                  <th className="border border-gray-200 px-2 py-1">Date</th>
                  <th className="border border-gray-200 px-2 py-1">KM Traveled</th>
                  <th className="border border-gray-200 px-2 py-1">Gas/Fuel Consumption (L)</th>
                  <th className="border border-gray-200 px-2 py-1">Diesel Price Used</th>
                  <th className="border border-gray-200 px-2 py-1">Fuel Cost</th>
                  <th className="border border-gray-200 px-2 py-1">Drops Completed</th>
                  <th className="border border-gray-200 px-2 py-1">Avg. Dwell Time</th>
                  <th className="border border-gray-200 px-2 py-1">Total Delivery Time</th>
                  <th className="border border-gray-200 px-2 py-1">Total Time (Office to Office)</th>
                </tr>
              </thead>
              <tbody>
                {dayRows.map((d) => (
                  <tr key={d.date} className={d.hasData ? "" : "text-gray-300"}>
                    <td className="border border-gray-200 px-2 py-1 font-medium">{d.date}</td>
                    <td className="border border-gray-200 px-2 py-1">{formatKm(d.totalKm)}</td>
                    <td className="border border-gray-200 px-2 py-1">{formatLiters(d.liters)}</td>
                    <td className="border border-gray-200 px-2 py-1">
                      {d.dieselPrice !== null ? `${formatPeso(d.dieselPrice)} / L` : "—"}
                    </td>
                    <td className="border border-gray-200 px-2 py-1">{formatPeso(d.fuelCost)}</td>
                    <td className="border border-gray-200 px-2 py-1">{d.dropsCompleted || "—"}</td>
                    <td className="border border-gray-200 px-2 py-1">{formatMinutes(d.avgDwell)}</td>
                    <td className="border border-gray-200 px-2 py-1">
                      {formatMinutes(d.totalElapsedMinutes)}
                    </td>
                    <td className="border border-gray-200 px-2 py-1">
                      {formatMinutes(d.totalRoundTripMinutes)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-gray-50 font-semibold">
                  <td className="border border-gray-200 px-2 py-1 text-right">Month Total</td>
                  <td className="border border-gray-200 px-2 py-1">{formatKm(monthlySummary.totalKm)}</td>
                  <td className="border border-gray-200 px-2 py-1">
                    {formatLiters(monthlySummary.totalLiters)}
                  </td>
                  <td className="border border-gray-200 px-2 py-1"></td>
                  <td className="border border-gray-200 px-2 py-1">
                    {formatPeso(monthlySummary.totalFuelCost)}
                  </td>
                  <td className="border border-gray-200 px-2 py-1">{monthlySummary.totalDrops}</td>
                  <td className="border border-gray-200 px-2 py-1"></td>
                  <td className="border border-gray-200 px-2 py-1">
                    {formatMinutes(monthlySummary.totalElapsedMinutes)}
                  </td>
                  <td className="border border-gray-200 px-2 py-1">
                    {formatMinutes(monthlySummary.totalRoundTripMinutes)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
