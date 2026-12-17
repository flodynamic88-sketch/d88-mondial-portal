"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/Toast";
import type { DriverRouteTruck } from "@/types/database";

function todayStr() {
  const d = new Date();
  const tz = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return tz.toISOString().slice(0, 10);
}

/** ISO timestamptz -> "HH:MM" in Asia/Manila, for populating a <input type="time">. */
function isoToManilaTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
  const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${hh}:${mm}`;
}

/** Combines the route date + an "HH:MM" time-of-day into a full Asia/Manila
 * (+08:00, no DST) timestamptz string -- mirrors the mobile form's helper. */
function toManilaTimestamp(routeDate: string, timeStr: string): string | null {
  if (!timeStr) return null;
  return `${routeDate}T${timeStr}:00+08:00`;
}

interface DropFormState {
  drop_no: number;
  store_name: string | null;
  store_address: string | null;
  time_in: string;
  time_out: string;
  odometer_in: string;
  odometer_out: string;
  remarks: string;
}

interface TruckFormState {
  time_left_office: string;
  odometer_left_office: string;
  time_returned_to_office: string;
  odometer_returned_to_office: string;
  drops: DropFormState[];
}

export default function ManualDriverTimeEntry({ onSaved }: { onSaved?: () => void }) {
  const profile = useAuth();
  const { showToast } = useToast();

  const [date, setDate] = useState(todayStr());
  const [trucks, setTrucks] = useState<DriverRouteTruck[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [forms, setForms] = useState<Record<string, TruckFormState>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("get_route_trucks_for_date", {
      p_route_date: date,
    });
    if (error) {
      setErrorMsg(error.message);
      setTrucks([]);
    } else {
      setTrucks(data || []);
    }
    setLoading(false);
  }, [date]);

  useEffect(() => {
    load();
  }, [load]);

  function buildFormState(truck: DriverRouteTruck): TruckFormState {
    return {
      time_left_office: isoToManilaTime(truck.time_left_office),
      odometer_left_office: truck.odometer_left_office != null ? String(truck.odometer_left_office) : "",
      time_returned_to_office: isoToManilaTime(truck.time_returned_to_office),
      odometer_returned_to_office:
        truck.odometer_returned_to_office != null ? String(truck.odometer_returned_to_office) : "",
      drops: (truck.drops || []).map((d) => ({
        drop_no: d.drop_no,
        store_name: d.store_name,
        store_address: d.store_address,
        time_in: isoToManilaTime(d.time_in),
        time_out: isoToManilaTime(d.time_out),
        odometer_in: d.odometer_in != null ? String(d.odometer_in) : "",
        odometer_out: d.odometer_out != null ? String(d.odometer_out) : "",
        remarks: d.remarks ?? "",
      })),
    };
  }

  function toggleExpand(truck: DriverRouteTruck) {
    if (expandedId === truck.truck_id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(truck.truck_id);
    setForms((prev) => ({ ...prev, [truck.truck_id]: buildFormState(truck) }));
  }

  function updateForm(truckId: string, updater: (f: TruckFormState) => TruckFormState) {
    setForms((prev) => {
      const current = prev[truckId];
      if (!current) return prev;
      return { ...prev, [truckId]: updater(current) };
    });
  }

  async function handleSave(truck: DriverRouteTruck) {
    const form = forms[truck.truck_id];
    if (!form) return;

    setSaving(truck.truck_id);
    try {
      const supabase = createClient();
      const recordedBy = `${profile?.full_name || profile?.username || "Staff"} (Portal)`;
      const { data, error } = await supabase.rpc("submit_driver_drop_times", {
        p_truck_id: truck.truck_id,
        p_time_left_office: toManilaTimestamp(date, form.time_left_office),
        p_recorded_by: recordedBy,
        p_drops: form.drops.map((d) => ({
          drop_no: d.drop_no,
          time_in: toManilaTimestamp(date, d.time_in),
          time_out: toManilaTimestamp(date, d.time_out),
          odometer_in: d.odometer_in === "" ? null : parseFloat(d.odometer_in),
          odometer_out: d.odometer_out === "" ? null : parseFloat(d.odometer_out),
          remarks: d.remarks.trim() === "" ? null : d.remarks,
        })),
        p_odometer_left_office: form.odometer_left_office === "" ? null : parseFloat(form.odometer_left_office),
        p_time_returned_to_office: toManilaTimestamp(date, form.time_returned_to_office),
        p_odometer_returned_to_office:
          form.odometer_returned_to_office === "" ? null : parseFloat(form.odometer_returned_to_office),
      });

      if (error) {
        showToast(`Failed to save: ${error.message}`, "error");
        return;
      }

      showToast(`Saved time log for ${truck.plate_number || "truck"}.`, "success");

      // Reflect the saved state locally (drop_times upserts coalesce, so the
      // RPC's returned shape is the authoritative post-save state) and
      // refresh the read-only summary above without a full page reload.
      setTrucks((prev) =>
        prev.map((t) =>
          t.truck_id === truck.truck_id
            ? {
                ...t,
                time_left_office: data?.time_left_office ?? t.time_left_office,
                odometer_left_office: data?.odometer_left_office ?? t.odometer_left_office,
                time_returned_to_office: data?.time_returned_to_office ?? t.time_returned_to_office,
                odometer_returned_to_office:
                  data?.odometer_returned_to_office ?? t.odometer_returned_to_office,
                drops: t.drops.map((d) => {
                  const saved = data?.drops?.find(
                    (sd: { drop_no: number }) => sd.drop_no === d.drop_no
                  );
                  return saved
                    ? {
                        ...d,
                        time_in: saved.time_in,
                        time_out: saved.time_out,
                        odometer_in: saved.odometer_in,
                        odometer_out: saved.odometer_out,
                        remarks: saved.remarks,
                      }
                    : d;
                }),
              }
            : t
        )
      );
      onSaved?.();
    } catch {
      showToast("Could not save -- check your connection and try again.", "error");
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="card mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-gray-800">Manual Time Encoding</h2>
          <p className="text-xs text-gray-500">
            Encode a driver&apos;s time in/out directly from the portal for any truck
            registered on the Route Plan for the chosen date -- no need for the driver to
            open the mobile link.
          </p>
        </div>
        <div>
          <label className="label" htmlFor="manualEntryDate">
            Route Date
          </label>
          <input
            id="manualEntryDate"
            type="date"
            className="input"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setExpandedId(null);
            }}
          />
        </div>
      </div>

      {loading && <p className="mt-4 text-sm text-gray-400">Loading today&apos;s routes…</p>}
      {errorMsg && <p className="mt-4 text-sm text-red-600">{errorMsg}</p>}
      {!loading && !errorMsg && trucks.length === 0 && (
        <p className="mt-4 text-sm text-gray-400">
          No trucks registered on the Route Plan for this date yet.
        </p>
      )}

      {!loading && !errorMsg && trucks.length > 0 && (
        <div className="mt-4 flex flex-col gap-2">
          {trucks.map((truck) => {
            const isExpanded = expandedId === truck.truck_id;
            const form = forms[truck.truck_id];
            return (
              <div key={truck.truck_id} className="rounded-lg border border-gray-200">
                <button
                  type="button"
                  className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left"
                  onClick={() => toggleExpand(truck)}
                >
                  <div>
                    <p className="text-sm font-semibold text-gray-800">
                      {truck.plate_number || "—"}{" "}
                      {truck.label && (
                        <span className="font-normal text-gray-500">· {truck.label}</span>
                      )}
                    </p>
                    <p className="text-xs text-gray-500">
                      {truck.driver_name || "No driver name on file"} ·{" "}
                      {(truck.drops || []).length} store stop
                      {(truck.drops || []).length === 1 ? "" : "s"}
                    </p>
                  </div>
                  <span className="text-xs font-medium text-brand-600">
                    {isExpanded ? "Collapse" : "Encode"}
                  </span>
                </button>

                {isExpanded && form && (
                  <div className="border-t border-gray-100 px-4 py-4">
                    <div className="flex flex-wrap gap-4">
                      <div className="max-w-xs">
                        <label className="label">Time Left Office</label>
                        <input
                          type="time"
                          className="input"
                          value={form.time_left_office}
                          onChange={(e) =>
                            updateForm(truck.truck_id, (f) => ({
                              ...f,
                              time_left_office: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="max-w-xs">
                        <label className="label">Odometer Left Office (km)</label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          className="input"
                          placeholder="e.g. 45230"
                          value={form.odometer_left_office}
                          onChange={(e) =>
                            updateForm(truck.truck_id, (f) => ({
                              ...f,
                              odometer_left_office: e.target.value,
                            }))
                          }
                        />
                      </div>
                    </div>

                    <div className="mt-4 table-scroll-container">
                      <table className="min-w-full divide-y divide-gray-200 text-sm">
                        <thead>
                          <tr className="text-left text-xs font-semibold uppercase text-gray-500">
                            <th className="py-2 pr-4">Drop</th>
                            <th className="py-2 pr-4">Store</th>
                            <th className="py-2 pr-4">Time In</th>
                            <th className="py-2 pr-4">Time Out</th>
                            <th className="py-2 pr-4">Odo In (km)</th>
                            <th className="py-2 pr-4">Odo Out (km)</th>
                            <th className="py-2 pr-4">Remarks</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {form.drops.map((d, idx) => (
                            <tr key={d.drop_no}>
                              <td className="py-2 pr-4 font-medium text-gray-800">
                                {d.drop_no}
                              </td>
                              <td className="py-2 pr-4">
                                <div className="font-medium text-gray-800">{d.store_name || "—"}</div>
                                {d.store_address && (
                                  <div className="text-xs text-gray-400">{d.store_address}</div>
                                )}
                              </td>
                              <td className="py-2 pr-4">
                                <input
                                  type="time"
                                  className="input"
                                  value={d.time_in}
                                  onChange={(e) =>
                                    updateForm(truck.truck_id, (f) => {
                                      const drops = [...f.drops];
                                      drops[idx] = { ...drops[idx], time_in: e.target.value };
                                      return { ...f, drops };
                                    })
                                  }
                                />
                              </td>
                              <td className="py-2 pr-4">
                                <input
                                  type="time"
                                  className="input"
                                  value={d.time_out}
                                  onChange={(e) =>
                                    updateForm(truck.truck_id, (f) => {
                                      const drops = [...f.drops];
                                      drops[idx] = { ...drops[idx], time_out: e.target.value };
                                      return { ...f, drops };
                                    })
                                  }
                                />
                              </td>
                              <td className="py-2 pr-4">
                                <input
                                  type="number"
                                  step="0.1"
                                  min="0"
                                  className="input"
                                  value={d.odometer_in}
                                  onChange={(e) =>
                                    updateForm(truck.truck_id, (f) => {
                                      const drops = [...f.drops];
                                      drops[idx] = { ...drops[idx], odometer_in: e.target.value };
                                      return { ...f, drops };
                                    })
                                  }
                                />
                              </td>
                              <td className="py-2 pr-4">
                                <input
                                  type="number"
                                  step="0.1"
                                  min="0"
                                  className="input"
                                  value={d.odometer_out}
                                  onChange={(e) =>
                                    updateForm(truck.truck_id, (f) => {
                                      const drops = [...f.drops];
                                      drops[idx] = { ...drops[idx], odometer_out: e.target.value };
                                      return { ...f, drops };
                                    })
                                  }
                                />
                              </td>
                              <td className="py-2 pr-4">
                                <textarea
                                  rows={1}
                                  className="input min-w-[180px]"
                                  placeholder="e.g. gate issues, contact person"
                                  value={d.remarks}
                                  onChange={(e) =>
                                    updateForm(truck.truck_id, (f) => {
                                      const drops = [...f.drops];
                                      drops[idx] = { ...drops[idx], remarks: e.target.value };
                                      return { ...f, drops };
                                    })
                                  }
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-4 border-t border-gray-100 pt-4">
                      <div className="max-w-xs">
                        <label className="label">Time Returned to Office</label>
                        <input
                          type="time"
                          className="input"
                          value={form.time_returned_to_office}
                          onChange={(e) =>
                            updateForm(truck.truck_id, (f) => ({
                              ...f,
                              time_returned_to_office: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="max-w-xs">
                        <label className="label">Odometer Returned to Office (km)</label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          className="input"
                          placeholder="e.g. 45310"
                          value={form.odometer_returned_to_office}
                          onChange={(e) =>
                            updateForm(truck.truck_id, (f) => ({
                              ...f,
                              odometer_returned_to_office: e.target.value,
                            }))
                          }
                        />
                      </div>
                    </div>

                    <div className="mt-4">
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={saving === truck.truck_id}
                        onClick={() => handleSave(truck)}
                      >
                        {saving === truck.truck_id ? "Saving…" : "Save Time Log"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
