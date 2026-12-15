"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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

interface TruckGroup {
  route_plan_truck_id: string;
  route_date: string;
  plate_number: string | null;
  driver_name: string | null;
  time_left_office: string | null;
  drops: VRoutePlanDropTimeFull[];
}

export default function DriverTimeLogPage() {
  const [dateFrom, setDateFrom] = useState(firstOfMonthStr());
  const [dateTo, setDateTo] = useState(todayStr());
  const [rows, setRows] = useState<VRoutePlanDropTimeFull[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [search, setSearch] = useState("");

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
    const avg = (vals: number[]) => (vals.length === 0 ? null : vals.reduce((a, b) => a + b, 0) / vals.length);
    return {
      stopsLogged: rows.filter((r) => r.time_in && r.time_out).length,
      avgDwell: avg(dwellValues),
      avgTravel: avg(travelValues),
      trucksCovered: groups.length,
    };
  }, [rows, groups]);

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

        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
      </div>
    </RequireRole>
  );
}
