"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/mercury/supabase/client";
import type { StoreByArea } from "@/lib/mercury/types";
import { MERCURY_AREAS } from "@/lib/mercury/types";

const AREA_TABS = ["All", ...MERCURY_AREAS, "Unassigned"] as const;
type AreaTab = (typeof AREA_TABS)[number];

function formatDate(d: string | null) {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("en-PH", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default function StoresByAreaPage() {
  const [rows, setRows] = useState<StoreByArea[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<AreaTab>("All");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const supabase = createClient();
    setLoading(true);
    supabase
      .schema("flo")
      .from("v_stores_by_area")
      .select("*")
      .order("delivery_count", { ascending: false })
      .then(({ data, error }) => {
        if (error) setError(error.message);
        setRows((data as StoreByArea[]) || []);
        setLoading(false);
      });
  }, []);

  const counts = useMemo(() => {
    const c: Record<string, number> = { All: rows.length, Unassigned: 0 };
    for (const area of MERCURY_AREAS) c[area] = 0;
    for (const r of rows) {
      if (r.area && MERCURY_AREAS.includes(r.area as (typeof MERCURY_AREAS)[number])) {
        c[r.area] = (c[r.area] || 0) + 1;
      } else {
        c.Unassigned += 1;
      }
    }
    return c;
  }, [rows]);

  const filtered = useMemo(() => {
    return rows
      .filter((r) => {
        if (tab === "All") return true;
        if (tab === "Unassigned") return !r.area;
        return r.area === tab;
      })
      .filter((r) => {
        if (!search.trim()) return true;
        const q = search.toLowerCase();
        return (
          r.branch_name.toLowerCase().includes(q) ||
          r.branch_code.toLowerCase().includes(q) ||
          (r.retail_chain || "").toLowerCase().includes(q)
        );
      });
  }, [rows, tab, search]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Stores by Area</h1>
        <p className="text-sm text-gray-500">
          Mercury store branches that have actually been delivered to, grouped by area
          (NCR / Luzon North / Luzon South / Visayas / Mindanao), with delivery count and
          most recent delivery date per branch. Branches with no deliveries yet don&apos;t
          appear here. If a branch shows up under &quot;Unassigned&quot;, set its Area on the
          Branches page.
        </p>
      </div>

      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {AREA_TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
              tab === t
                ? "bg-blue-600 text-white border-blue-600"
                : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
            }`}
          >
            {t} ({counts[t] || 0})
          </button>
        ))}
      </div>

      <div className="card p-4">
        <label className="label">Search Branch</label>
        <input
          className="input w-72"
          placeholder="Branch name, code, or retail chain…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="card overflow-x-auto">
        {loading ? (
          <div className="p-6 text-sm text-gray-400">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="p-6 text-sm text-gray-400">No delivered branches match the current filters.</div>
        ) : (
          <table className="table-base">
            <thead>
              <tr>
                <th>Branch Code</th>
                <th>Retail Chain</th>
                <th>Branch Name</th>
                <th>Delivery Address</th>
                {tab === "All" && <th>Area</th>}
                <th>Delivery Count</th>
                <th>Last Delivery</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.branch_id}>
                  <td>{r.branch_code}</td>
                  <td>{r.retail_chain}</td>
                  <td>{r.branch_name}</td>
                  <td>{r.delivery_address}</td>
                  {tab === "All" && <td>{r.area || "Unassigned"}</td>}
                  <td>{r.delivery_count}</td>
                  <td>{formatDate(r.last_delivery_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
