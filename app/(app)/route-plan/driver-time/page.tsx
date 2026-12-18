"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import RequireRole from "@/components/RequireRole";
import ManualDriverTimeEntry from "@/components/ManualDriverTimeEntry";
import { createClient } from "@/lib/supabase/client";
import { fetchAllRows } from "@/lib/fetchAllRows";
import type { VRoutePlanDropTimeFull } from "@/types/database";

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function firstOfMonthStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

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

interface TruckGroup {
  route_plan_truck_id: string;
  route_date: string;
  plate_number: string | null;
  driver_name: string | null;
  time_left_office: string | null;
  odometer_left_office: number | null;
  time_returned_to_office: string | null;
  odometer_returned_to_office: number | null;
  drops: VRoutePlanDropTimeFull[];
}

interface DayDwellOutlier {
  plate_number: string | null;
  store_name: string | null;
  drop_no: number;
  dwell_minutes: number;
}

interface DaySummary {
  route_date: string;
  totalKm: number | null;
  stopsWithKm: number;
  avgDwell: number | null;
  totalElapsedMinutes: number | null;
  trucksWithElapsed: number;
  truckCount: number;
  stopCount: number;
  outliers: DayDwellOutlier[];
  /** Total office -> ... -> office minutes, summed across every truck that logged both time_left_office and time_returned_to_office that day (0109). */
  totalRoundTripMinutes: number | null;
  trucksWithRoundTrip: number;
}

export default function DriverTimeLogPage() {
  const [dateFrom, setDateFrom] = useState(firstOfMonthStr());
  const [dateTo, setDateTo] = useState(todayStr());
  const [rows, setRows] = useState<VRoutePlanDropTimeFull[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [monthlyReportMonth, setMonthlyReportMonth] = useState(todayStr().slice(0, 7));

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const supabase = createClient();
    const { data, error } = await fetchAllRows<VRoutePlanDropTimeFull>((from, to) =>
      supabase
        .from("v_route_plan_drop_times_full")
        .select("*")
        .gte("route_date", dateFrom)
        .lte("route_date", dateTo)
        .order("route_date", { ascending: false })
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
  }, [dateFrom, dateTo]);

  useEffect(() => {
    load();
  }, [load]);

  const groups = useMemo<TruckGroup[]>(() => {
    const byTruck = new Map<string, TruckGroup>();
    rows.forEach((r) => {
      const existing = byTruck.get(r.route_plan_truck_id);
      if (existing) {
        existing.drops.push(r);
      } else {
        byTruck.set(r.route_plan_truck_id, {
          route_plan_truck_id: r.route_plan_truck_id,
          route_date: r.route_date,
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

    let list = Array.from(byTruck.values());

    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((g) => {
        return (
          (g.plate_number || "").toLowerCase().includes(q) ||
          (g.driver_name || "").toLowerCase().includes(q) ||
          g.drops.some((d) => (d.store_name || "").toLowerCase().includes(q))
        );
      });
    }

    list.sort((a, b) => {
      if (a.route_date !== b.route_date) return a.route_date < b.route_date ? 1 : -1;
      return (a.plate_number || "").localeCompare(b.plate_number || "");
    });

    return list;
  }, [rows, search]);

  const overallStats = useMemo(() => {
    const dwellValues = rows.map((r) => r.dwell_minutes).filter((v): v is number => v !== null);
    const travelValues = rows.map((r) => r.travel_minutes).filter((v): v is number => v !== null);
    const kmValues = rows.map((r) => r.km_traveled).filter((v): v is number => v !== null);
    const avg = (vals: number[]) => (vals.length === 0 ? null : vals.reduce((a, b) => a + b, 0) / vals.length);
    return {
      stopsLogged: rows.filter((r) => r.time_in && r.time_out).length,
      avgDwell: avg(dwellValues),
      avgTravel: avg(travelValues),
      trucksCovered: groups.length,
      totalKm: kmValues.length === 0 ? null : kmValues.reduce((a, b) => a + b, 0),
    };
  }, [rows, groups]);

  // Per-day breakdown -- the range filter above can span many days, but the
  // totals the user wants (total km used, computation behind it, average
  // dwell time, which stops ran unusually long, total time spent delivering)
  // only make sense scoped to a single route date, so this groups `groups`
  // (already per-truck) by route_date and aggregates within each day.
  const daySummaries = useMemo<DaySummary[]>(() => {
    const byDate = new Map<string, TruckGroup[]>();
    groups.forEach((g) => {
      const list = byDate.get(g.route_date);
      if (list) list.push(g);
      else byDate.set(g.route_date, [g]);
    });

    const summaries: DaySummary[] = [];
    byDate.forEach((dayGroups, route_date) => {
      const allDrops = dayGroups.flatMap((g) => g.drops);

      const kmValues = allDrops.map((d) => d.km_traveled).filter((v): v is number => v !== null);
      const totalKm = kmValues.length === 0 ? null : kmValues.reduce((a, b) => a + b, 0);

      const dwellValues = allDrops.map((d) => d.dwell_minutes).filter((v): v is number => v !== null);
      const avgDwell =
        dwellValues.length === 0 ? null : dwellValues.reduce((a, b) => a + b, 0) / dwellValues.length;

      // Flag stops that ran noticeably longer than the day's own average
      // dwell time (50% above average) so unusually slow stores stand out.
      const outliers: DayDwellOutlier[] =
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

      // Total time spent on deliveries for the day = sum, across every
      // truck that ran that day, of (last time_out logged - time left
      // office) -- i.e. total door-to-door delivery hours for the whole
      // fleet that day, not just one truck's span.
      let totalElapsedMinutes: number | null = null;
      let trucksWithElapsed = 0;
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
        trucksWithElapsed += 1;
      });

      // Full office -> office round trip minutes = time_returned_to_office -
      // time_left_office, summed across every truck that has both logged (0109).
      let totalRoundTripMinutes: number | null = null;
      let trucksWithRoundTrip = 0;
      dayGroups.forEach((g) => {
        if (!g.time_left_office || !g.time_returned_to_office) return;
        const start = new Date(g.time_left_office).getTime();
        const end = new Date(g.time_returned_to_office).getTime();
        if (Number.isNaN(start) || Number.isNaN(end) || end < start) return;
        totalRoundTripMinutes = (totalRoundTripMinutes ?? 0) + (end - start) / 60000;
        trucksWithRoundTrip += 1;
      });

      summaries.push({
        route_date,
        totalKm,
        stopsWithKm: kmValues.length,
        avgDwell,
        totalElapsedMinutes,
        trucksWithElapsed,
        truckCount: dayGroups.length,
        stopCount: allDrops.length,
        outliers,
        totalRoundTripMinutes,
        trucksWithRoundTrip,
      });
    });

    summaries.sort((a, b) => (a.route_date < b.route_date ? 1 : -1));
    return summaries;
  }, [groups]);

  return (
    <RequireRole
      roles={[
        "ADMIN",
        "LOGISTICS_OFFICER",
        "JMD_PLANNER",
        "LOGISTICS_ASSOCIATE",
        "GENERAL_MANAGER",
        "JMD_ADMIN",
      ]}
    >
      <div>
        <div className="page-header border-b-0 pb-0">
          <div>
            <h1 className="page-title">Driver Time Log</h1>
            <p className="page-subtitle">
              Per-store dwell time and road travel time, filled out by drivers through the
              no-login mobile form and linked to each truck's Route Plan stops (drops).
            </p>
          </div>
        </div>

        <ManualDriverTimeEntry onSaved={load} />

        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="card">
            <p className="text-sm font-medium text-gray-500">Stops Logged</p>
            <p className="mt-2 text-3xl font-bold text-brand-700">{overallStats.stopsLogged}</p>
          </div>
          <div className="card">
            <p className="text-sm font-medium text-gray-500">Trucks Covered</p>
            <p className="mt-2 text-3xl font-bold text-gray-800">{overallStats.trucksCovered}</p>
          </div>
          <div className="card">
            <p className="text-sm font-medium text-gray-500">Avg. Dwell Time / Stop</p>
            <p className="mt-2 text-3xl font-bold text-amber-600">
              {formatMinutes(overallStats.avgDwell)}
            </p>
          </div>
          <div className="card">
            <p className="text-sm font-medium text-gray-500">Avg. Travel Time / Leg</p>
            <p className="mt-2 text-3xl font-bold text-blue-600">
              {formatMinutes(overallStats.avgTravel)}
            </p>
          </div>
          <div className="card">
            <p className="text-sm font-medium text-gray-500">Total Odometer / KM Used</p>
            <p className="mt-2 text-3xl font-bold text-emerald-600">{formatKm(overallStats.totalKm)}</p>
          </div>
        </div>

        <div className="card mt-6">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="label" htmlFor="dtlFrom">
                From
              </label>
              <input
                id="dtlFrom"
                type="date"
                className="input"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor="dtlTo">
                To
              </label>
              <input
                id="dtlTo"
                type="date"
                className="input"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor="dtlSearch">
                Search
              </label>
              <input
                id="dtlSearch"
                type="text"
                className="input max-w-[220px]"
                placeholder="Plate, driver, store…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="ml-auto flex items-end gap-2">
              <div>
                <label className="label" htmlFor="dtlMonthlyReportMonth">
                  Monthly Report
                </label>
                <input
                  id="dtlMonthlyReportMonth"
                  type="month"
                  className="input"
                  value={monthlyReportMonth}
                  onChange={(e) => setMonthlyReportMonth(e.target.value)}
                />
              </div>
              <Link
                href={`/route-plan/driver-time/monthly/${monthlyReportMonth}`}
                target="_blank"
                className="btn-secondary"
              >
                Open Monthly Report
              </Link>
            </div>
          </div>
        </div>

        {loading && <p className="mt-6 text-sm text-gray-400">Loading…</p>}
        {errorMsg && <p className="mt-6 text-sm text-red-600">{errorMsg}</p>}

        {!loading && !errorMsg && groups.length === 0 && (
          <p className="mt-6 text-sm text-gray-400">
            No driver time log entries in this date range yet.
          </p>
        )}

        {!loading &&
          !errorMsg &&
          groups.map((g) => (
            <div key={g.route_plan_truck_id} className="card mt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-gray-800">
                    {g.plate_number || "—"}{" "}
                    <span className="font-normal text-gray-500">· {g.route_date}</span>
                  </p>
                  <p className="text-xs text-gray-500">{g.driver_name || "No driver name on file"}</p>
                </div>
                <div className="text-right text-xs text-gray-500">
                  <span className="font-medium text-gray-700">Time Left Office:</span>{" "}
                  {formatTime(g.time_left_office)}
                  <br />
                  <span className="font-medium text-gray-700">Odometer Left Office:</span>{" "}
                  {formatKm(g.odometer_left_office)}
                  <br />
                  <span className="font-medium text-gray-700">Time Returned to Office:</span>{" "}
                  {formatTime(g.time_returned_to_office)}
                  <br />
                  <span className="font-medium text-gray-700">Odometer Returned to Office:</span>{" "}
                  {formatKm(g.odometer_returned_to_office)}
                </div>
              </div>

              <div className="mt-3 table-scroll-container">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold uppercase text-gray-500">
                      <th className="py-2 pr-4">Drop</th>
                      <th className="py-2 pr-4">Store</th>
                      <th className="py-2 pr-4">Time In</th>
                      <th className="py-2 pr-4">Time Out</th>
                      <th className="py-2 pr-4">Dwell Time</th>
                      <th className="py-2 pr-4">Travel Time (to reach here)</th>
                      <th className="py-2 pr-4">Odo In</th>
                      <th className="py-2 pr-4">Odo Out</th>
                      <th className="py-2 pr-4">KM Used (to reach here)</th>
                      <th className="py-2 pr-4">Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {g.drops
                      .slice()
                      .sort((a, b) => a.drop_no - b.drop_no)
                      .map((d) => (
                        <tr key={`${d.route_plan_truck_id}-${d.drop_no}`}>
                          <td className="py-2 pr-4 font-medium text-gray-800">{d.drop_no}</td>
                          <td className="py-2 pr-4">
                            <div className="font-medium text-gray-800">{d.store_name || "—"}</div>
                            <div className="text-xs text-gray-400">{d.store_address || ""}</div>
                          </td>
                          <td className="py-2 pr-4">{formatTime(d.time_in)}</td>
                          <td className="py-2 pr-4">{formatTime(d.time_out)}</td>
                          <td className="py-2 pr-4">{formatMinutes(d.dwell_minutes)}</td>
                          <td className="py-2 pr-4">{formatMinutes(d.travel_minutes)}</td>
                          <td className="py-2 pr-4">{d.odometer_in ?? "—"}</td>
                          <td className="py-2 pr-4">{d.odometer_out ?? "—"}</td>
                          <td className="py-2 pr-4">{formatKm(d.km_traveled)}</td>
                          <td className="py-2 pr-4 max-w-[220px] whitespace-pre-wrap text-xs text-gray-600">
                            {d.remarks || "—"}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}

        {!loading && !errorMsg && daySummaries.length > 0 && (
          <div className="mt-8">
            <h2 className="text-base font-semibold text-gray-800">Daily Summary</h2>
            <p className="text-xs text-gray-500">
              Per-day totals computed from the logged time in/out and odometer readings above --
              one card per route date covered by the filter.
            </p>

            <div className="mt-3 flex flex-col gap-4">
              {daySummaries.map((s) => (
                <div key={s.route_date} className="card">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-gray-800">{s.route_date}</p>
                    <Link
                      href={`/route-plan/driver-time/print/${s.route_date}`}
                      target="_blank"
                      className="inline-flex items-center rounded-full border border-brand-200 px-3 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-50"
                    >
                      Print Daily Report
                    </Link>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                      <p className="text-xs font-medium text-gray-500">Total Odometer / KM Used</p>
                      <p className="mt-1 text-2xl font-bold text-emerald-600">{formatKm(s.totalKm)}</p>
                      <p className="mt-1 text-xs text-gray-400">
                        Sum of km_traveled across {s.stopsWithKm} of {s.stopCount} logged stop
                        {s.stopCount === 1 ? "" : "s"} ({s.truckCount} truck
                        {s.truckCount === 1 ? "" : "s"})
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-medium text-gray-500">Avg. Dwell Time / Store</p>
                      <p className="mt-1 text-2xl font-bold text-amber-600">
                        {formatMinutes(s.avgDwell)}
                      </p>
                      <p className="mt-1 text-xs text-gray-400">Across all stores logged that day</p>
                    </div>
                    <div>
                      <p className="text-xs font-medium text-gray-500">Total Delivery Time</p>
                      <p className="mt-1 text-2xl font-bold text-blue-600">
                        {formatMinutes(s.totalElapsedMinutes)}
                      </p>
                      <p className="mt-1 text-xs text-gray-400">
                        Time left office to last stop, summed across {s.trucksWithElapsed} truck
                        {s.trucksWithElapsed === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-medium text-gray-500">Total Time (Office to Office)</p>
                      <p className="mt-1 text-2xl font-bold text-indigo-600">
                        {formatMinutes(s.totalRoundTripMinutes)}
                      </p>
                      <p className="mt-1 text-xs text-gray-400">
                        Time left office to time returned to office, summed across {s.trucksWithRoundTrip} truck
                        {s.trucksWithRoundTrip === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs font-medium text-gray-500">Stores Flagged (slow)</p>
                      <p className="mt-1 text-2xl font-bold text-red-600">{s.outliers.length}</p>
                      <p className="mt-1 text-xs text-gray-400">Dwell time 50%+ above the day&apos;s average</p>
                    </div>
                  </div>

                  {s.outliers.length > 0 && (
                    <div className="mt-4 border-t border-gray-100 pt-3">
                      <p className="text-xs font-semibold uppercase text-gray-500">
                        Longer-than-usual Stops
                      </p>
                      <ul className="mt-2 flex flex-col gap-1">
                        {s.outliers.map((o, idx) => (
                          <li
                            key={idx}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-red-50 px-3 py-1.5 text-sm"
                          >
                            <span className="text-gray-700">
                              <span className="font-medium text-gray-800">
                                {o.store_name || `Drop ${o.drop_no}`}
                              </span>{" "}
                              <span className="text-gray-400">· {o.plate_number || "—"}</span>
                            </span>
                            <span className="font-semibold text-red-700">
                              {formatMinutes(o.dwell_minutes)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </RequireRole>
  );
}
