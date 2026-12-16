"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { getAppSetting, LOGO_SETTING_KEY } from "@/lib/appSettings";
import { buildGoogleMapsRouteUrl, buildQrCodeUrl } from "@/lib/googleMapsRoute";
import { buildPrintableRouteMap, type RouteMapResult } from "@/lib/routeMap";
import type { RoutePlan, RoutePlanTruck, RoutePlanInvoice, Invoice } from "@/types/database";

interface ItineraryRow extends RoutePlanInvoice {
  invoice: Invoice | null;
}

function formatMoney(value: number | null | undefined) {
  return (value ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default function PrintTruckItineraryPage() {
  const params = useParams();
  const truckId = typeof params?.truckId === "string" ? params.truckId : "";

  const [truck, setTruck] = useState<RoutePlanTruck | null>(null);
  const [routePlan, setRoutePlan] = useState<RoutePlan | null>(null);
  const [convoyLabel, setConvoyLabel] = useState<string | null>(null);
  const [rows, setRows] = useState<ItineraryRow[]>([]);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [routeMap, setRouteMap] = useState<RouteMapResult | null>(null);
  const [routeMapLoading, setRouteMapLoading] = useState(false);

  useEffect(() => {
    if (!truckId) return;
    (async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const supabase = createClient();
        const [{ data: truckData, error: truckErr }, { data: invoiceRows }, logo] =
          await Promise.all([
            supabase.from("v_route_plan_trucks").select("*").eq("id", truckId).maybeSingle(),
            supabase
              .from("route_plan_invoices")
              .select("*, invoice:invoices(*)")
              .eq("route_plan_truck_id", truckId)
              .is("superseded_at", null)
              .order("drop_no", { ascending: true, nullsFirst: false })
              .order("created_at", { ascending: true }),
            getAppSetting(LOGO_SETTING_KEY),
          ]);

        if (truckErr || !truckData) {
          setErrorMsg("Could not load this truck.");
          return;
        }
        setTruck(truckData as RoutePlanTruck);
        setRows((invoiceRows ?? []) as unknown as ItineraryRow[]);
        setLogoUrl(logo);

        if (truckData.route_plan_id) {
          const { data: planData } = await supabase
            .from("route_plans")
            .select("*")
            .eq("id", truckData.route_plan_id)
            .maybeSingle();
          setRoutePlan((planData ?? null) as RoutePlan | null);
        }

        if (truckData.main_truck_id) {
          const [{ data: mainTruck }, { data: siblings }] = await Promise.all([
            supabase
              .from("v_route_plan_trucks")
              .select("id")
              .eq("id", truckData.main_truck_id)
              .maybeSingle(),
            supabase
              .from("v_route_plan_trucks")
              .select("id, created_at")
              .eq("main_truck_id", truckData.main_truck_id)
              .order("created_at", { ascending: true }),
          ]);
          if (mainTruck) {
            const idx = (siblings ?? []).findIndex((s) => s.id === truckData.id);
            setConvoyLabel(`Convoy ${idx >= 0 ? idx + 1 : ""}`.trim());
          }
        }
      } catch {
        setErrorMsg("Could not load this truck's itinerary.");
      } finally {
        setLoading(false);
      }
    })();
  }, [truckId]);

  const totalAmount = useMemo(
    () => rows.reduce((sum, r) => sum + (r.invoice?.amount ?? 0), 0),
    [rows]
  );
  // Group rows by drop_no so every invoice sharing a drop (e.g. 4 receipts
  // under Drop #1) prints together, store name and address shown once per
  // group, mirroring the Drop-card grouping already shown on-screen in Route
  // Plan. When drop_no isn't set (trucks that never used the manual
  // drop-number feature), fall back to grouping consecutive rows by store
  // identity (company + delivery address) -- never merge two different
  // stores into one block just because both lack a drop number. Rows arrive
  // pre-sorted by drop_no (nulls last) then created_at, so a single pass
  // preserves that order.
  const dropGroups = useMemo(() => {
    const groups: { key: string; dropNo: number | null; rows: ItineraryRow[] }[] = [];
    for (const row of rows) {
      const address = row.delivery_address || row.invoice?.branch_address || "";
      const key =
        row.drop_no !== null && row.drop_no !== undefined
          ? `drop:${row.drop_no}`
          : `store:${row.invoice?.company_name_raw ?? ""}|${address}`;
      const last = groups[groups.length - 1];
      if (last && last.key === key) {
        last.rows.push(row);
      } else {
        groups.push({ key, dropNo: row.drop_no ?? null, rows: [row] });
      }
    }
    return groups;
  }, [rows]);

  // Stop addresses in the exact drop order planned on the Route Plan board
  // -- drop 1 is the route's starting point, the last drop its
  // destination, everything between an ordered waypoint. Never reordered.
  const dropAddresses = useMemo(
    () =>
      dropGroups.map(
        (g) => g.rows[0]?.delivery_address || g.rows[0]?.invoice?.branch_address || ""
      ),
    [dropGroups]
  );

  const mapsUrl = useMemo(() => buildGoogleMapsRouteUrl(dropAddresses), [dropAddresses]);

  // Printable static map (no API key, actually embeds in the printed page
  // unlike the Google Maps link above, which only opens on a screen).
  useEffect(() => {
    const addresses = dropAddresses.filter(Boolean);
    if (addresses.length === 0) {
      setRouteMap(null);
      return;
    }
    let cancelled = false;
    setRouteMapLoading(true);
    buildPrintableRouteMap(addresses)
      .then((result) => {
        if (!cancelled) setRouteMap(result);
      })
      .finally(() => {
        if (!cancelled) setRouteMapLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropAddresses.join("|")]);

  if (loading) {
    return <p className="p-8 text-sm text-gray-400">Loading…</p>;
  }
  if (errorMsg || !truck) {
    return <p className="p-8 text-sm text-red-600">{errorMsg ?? "Truck not found."}</p>;
  }

  const helpers = [truck.helper1_name, truck.helper2_name].filter(Boolean).join(" / ");

  return (
    <div>
      {/* Portrait, standard margins. Headers repeat on every printed page
          via a native <thead> -- browsers reliably repeat table headers
          across page breaks, unlike a position:fixed div, which only
          reserves space on the first page and can overlap content on the
          rest. Each drop group is its own <tr> with break-inside:avoid,
          which browsers honor far more consistently for table rows than
          for plain divs, so a drop's invoices don't get sliced apart when
          a page break lands in the middle of it. */}
      <style>{`
        @media print {
          @page { size: portrait; margin: 6mm; }
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color-adjust: exact !important;
          }
        }
      `}</style>

      <div className="no-print mb-4 flex justify-end gap-2">
        {mapsUrl && (
          <a
            href={mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="tab-button tab-button-inactive whitespace-nowrap"
            title="Open this truck's planned route (in drop order) on Google Maps"
          >
            View Route on Google Maps
          </a>
        )}
        <button type="button" className="btn-primary" onClick={() => window.print()}>
          Print / Save as PDF
        </button>
      </div>

      <div className="printable-area mx-auto max-w-5xl overflow-hidden rounded-2xl border border-gray-200 bg-white text-sm text-gray-800 shadow-panel print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <td className="p-0">
                <div className="border-b-2 border-brand-600 bg-white px-10 py-9 print:px-5 print:py-4">
                  <div className="flex items-center justify-between gap-6">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.3em] text-gray-400">
                        Dynamic88 Solutions
                      </p>
                      <h1 className="mt-1 text-4xl font-bold uppercase leading-tight tracking-wide text-gray-900">
                        Delivery Itinerary
                      </h1>
                    </div>
                    <div className="flex items-start gap-4">
                      <div className="text-right">
                        <span className="inline-block rounded-full bg-brand-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-brand-700">
                          {convoyLabel ?? "Main Truck"}
                        </span>
                        <p className="mt-2 text-xl font-bold text-gray-900">
                          {routePlan ? new Date(routePlan.route_date).toLocaleDateString() : "—"}
                        </p>
                        {routePlan?.label && <p className="text-xs text-gray-500">{routePlan.label}</p>}
                      </div>
                      {mapsUrl && (
                        <div className="text-center">
                          <img
                            src={buildQrCodeUrl(mapsUrl, 76)}
                            alt="Scan to view route on Google Maps"
                            className="h-[76px] w-[76px] rounded border border-gray-200"
                          />
                          <p className="mt-0.5 text-[8px] uppercase tracking-wide text-gray-400">
                            Scan for route
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </td>
            </tr>
          </thead>
          <tbody>
            <tr className="print:break-inside-avoid">
              <td className="p-0">
                <div className="bg-gray-50 px-10 pt-8 print:px-5 print:pt-4">
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                    <div className="rounded-lg border border-gray-200 bg-white p-4">
                      <p className="text-[10px] uppercase tracking-wide text-gray-500">Carrier</p>
                      <p className="mt-1 text-base font-semibold">{truck.carrier ?? "—"}</p>
                    </div>
                    <div className="rounded-lg border border-gray-200 bg-white p-4">
                      <p className="text-[10px] uppercase tracking-wide text-gray-500">Plate Number</p>
                      <p className="mt-1 text-base font-semibold">{truck.plate_number ?? "—"}</p>
                    </div>
                    <div className="rounded-lg border border-gray-200 bg-white p-4">
                      <p className="text-[10px] uppercase tracking-wide text-gray-500">Driver</p>
                      <p className="mt-1 text-base font-semibold">{truck.driver_name ?? "—"}</p>
                    </div>
                    <div className="rounded-lg border border-gray-200 bg-white p-4">
                      <p className="text-[10px] uppercase tracking-wide text-gray-500">Helpers</p>
                      <p className="mt-1 text-base font-semibold">{helpers || "—"}</p>
                    </div>
                    <div className="rounded-lg border border-gray-200 bg-white p-4">
                      <p className="text-[10px] uppercase tracking-wide text-gray-500">Total Invoices</p>
                      <p className="mt-1 text-base font-semibold">{rows.length}</p>
                    </div>
                  </div>
                </div>
              </td>
            </tr>

            {/* Printable route map -- an actual map image (markers + road
                path), not just a link/QR, so it appears directly on the
                printed page/PDF. Renders nothing if the stops couldn't be
                geocoded yet (e.g. printed before the async lookup finishes)
                rather than leaving a blank box. */}
            {routeMap?.imageUrl && (
              <tr className="print:break-inside-avoid">
                <td className="p-0">
                  <div className="bg-gray-50 px-10 pt-6 print:px-5 print:pt-3">
                    <div className="overflow-hidden rounded-xl border border-gray-200 shadow-card">
                      <div className="flex items-center justify-between bg-brand-700 px-4 py-2 text-white">
                        <p className="text-xs font-semibold uppercase tracking-wide">Route Map</p>
                        <p className="text-xs">
                          {routeMap.distanceKm != null && routeMap.durationMin != null
                            ? `Approx. ${routeMap.distanceKm.toFixed(1)} km · ${Math.round(
                                routeMap.durationMin
                              )} min`
                            : ""}
                        </p>
                      </div>
                      <img
                        src={routeMap.imageUrl}
                        alt="Route map showing numbered drops and road path"
                        className="block w-full"
                      />
                      {routeMap.unresolvedCount > 0 && (
                        <p className="bg-white px-4 py-1.5 text-[10px] text-gray-500">
                          Note: {routeMap.unresolvedCount} stop(s) could not be mapped.
                        </p>
                      )}
                    </div>
                  </div>
                </td>
              </tr>
            )}
            {!routeMap?.imageUrl && routeMapLoading && (
              <tr className="no-print">
                <td className="p-0">
                  <div className="bg-gray-50 px-10 pt-6 print:px-5 print:pt-3">
                    <p className="text-xs text-gray-400">Loading route map…</p>
                  </div>
                </td>
              </tr>
            )}

            {/* Summary table -- one row per drop/store, mirroring the
                carrier's own itinerary sheet: Store, Address and Merchandiser
                read straight off the route plan; Cut-Off / Time In / Time
                Out are left blank for the driver to fill in by hand on
                arrival/departure at each stop. No per-invoice breakdown
                below this -- the summary table is the whole document, sized
                to use the full printable page. */}
            {rows.length > 0 && (
              <tr className="print:break-inside-avoid">
                <td className="p-0">
                  <div className="bg-gray-50 px-10 pt-6 print:px-5 print:pt-3">
                    <div className="overflow-hidden rounded-xl border border-gray-200 shadow-card">
                      <table className="w-full border-collapse text-sm">
                        <thead>
                          <tr className="bg-brand-700 text-white">
                            <th className="w-10 px-3 py-3 text-left font-semibold uppercase tracking-wide">
                              #
                            </th>
                            <th className="px-3 py-3 text-left font-semibold uppercase tracking-wide">
                              Store
                            </th>
                            <th className="px-3 py-3 text-left font-semibold uppercase tracking-wide">
                              Address
                            </th>
                            <th className="px-3 py-3 text-left font-semibold uppercase tracking-wide">
                              Merchandiser
                            </th>
                            <th className="w-24 whitespace-nowrap px-3 py-3 text-center font-semibold uppercase tracking-wide">
                              Cut-Off
                            </th>
                            <th className="w-24 whitespace-nowrap px-3 py-3 text-center font-semibold uppercase tracking-wide">
                              Time In
                            </th>
                            <th className="w-24 whitespace-nowrap px-3 py-3 text-center font-semibold uppercase tracking-wide">
                              Time Out
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {dropGroups.map((group, idx) => {
                            const firstRow = group.rows[0];
                            const storeName = firstRow?.invoice?.company_name_raw ?? "—";
                            const address =
                              firstRow?.delivery_address || firstRow?.invoice?.branch_address || "—";
                            const merchandiser = firstRow?.merchandiser_name_snapshot
                              ? `${firstRow.merchandiser_name_snapshot}${
                                  firstRow.merchandiser_contact_snapshot
                                    ? ` · ${firstRow.merchandiser_contact_snapshot}`
                                    : ""
                                }`
                              : "—";
                            return (
                              <tr
                                key={group.key}
                                className={`print:break-inside-avoid ${
                                  idx % 2 === 1 ? "bg-brand-50/60" : "bg-white"
                                }`}
                              >
                                <td className="border-t border-gray-200 px-3 py-3">
                                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-brand-700 text-xs font-bold text-white">
                                    {idx + 1}
                                  </span>
                                </td>
                                <td className="border-t border-gray-200 px-3 py-3 font-semibold text-gray-900">
                                  {storeName}
                                </td>
                                <td className="border-t border-gray-200 px-3 py-3 text-gray-500">
                                  {address}
                                </td>
                                <td className="border-t border-gray-200 px-3 py-3 text-gray-500">
                                  {merchandiser}
                                </td>
                                <td className="border-t border-gray-200 px-3 py-3 text-center text-gray-300">
                                  &nbsp;
                                </td>
                                <td className="border-t border-gray-200 px-3 py-3 text-center text-gray-300">
                                  &nbsp;
                                </td>
                                <td className="border-t border-gray-200 px-3 py-3 text-center text-gray-300">
                                  &nbsp;
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="bg-brand-700 font-bold text-white">
                            <td
                              colSpan={4}
                              className="border-t-2 border-brand-900 px-3 py-3 text-right text-xs uppercase tracking-wide"
                            >
                              Total
                            </td>
                            <td
                              colSpan={3}
                              className="border-t-2 border-brand-900 px-3 py-3 text-center text-xs font-normal text-brand-100"
                            >
                              {rows.length} invoice{rows.length === 1 ? "" : "s"}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                </td>
              </tr>
            )}

            {rows.length === 0 && (
              <tr>
                <td className="p-0">
                  <div className="bg-gray-50 px-10 pt-6 print:px-5 print:pt-3">
                    <p className="rounded-lg border border-dashed border-gray-300 bg-white py-10 text-center text-sm text-gray-400">
                      No invoices assigned to this truck.
                    </p>
                  </div>
                </td>
              </tr>
            )}

            {rows.length > 0 && (
              <tr className="print:break-inside-avoid">
                <td className="p-0">
                  <div className="bg-gray-50 px-10 pb-2 pt-5 print:px-5 print:pb-1 print:pt-3">
                    <div className="flex items-center justify-end gap-3 border-t-2 border-brand-700 pt-4">
                      <span className="text-sm font-semibold uppercase tracking-wide text-gray-500">
                        Total Invoice Amount
                      </span>
                      <span className="text-xl font-bold text-brand-700">
                        {formatMoney(totalAmount)}
                      </span>
                    </div>
                  </div>
                </td>
              </tr>
            )}

            {/* Remarks -- free-form notes box for anything that happened on
                the road (delays, rejected items, customer requests, etc.),
                filled in by hand. */}
            <tr className="print:break-inside-avoid">
              <td className="p-0">
                <div className="bg-gray-50 px-10 pb-6 pt-4 print:px-5 print:pb-3 print:pt-2">
                  <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-card">
                    <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
                      Remarks
                    </p>
                    <div className="space-y-5">
                      <div className="h-0 border-b border-gray-300" />
                      <div className="h-0 border-b border-gray-300" />
                      <div className="h-0 border-b border-gray-300" />
                    </div>
                  </div>
                </div>
              </td>
            </tr>

            <tr className="print:break-inside-avoid">
              <td className="p-0">
                <div className="border-t border-gray-100 bg-white px-10 py-8 print:px-5 print:py-5">
                  <div className="grid grid-cols-3 gap-x-10 gap-y-10 print:gap-y-6">
                    <div>
                      <div className="border-t border-gray-400 pt-1.5">
                        <p className="text-xs text-gray-500">Driver's Signature</p>
                      </div>
                    </div>
                    <div>
                      <div className="border-t border-gray-400 pt-1.5">
                        <p className="text-xs text-gray-500">Checked By</p>
                      </div>
                    </div>
                    <div>
                      <div className="border-t border-gray-400 pt-1.5">
                        <p className="text-xs text-gray-500">Approved By</p>
                      </div>
                    </div>
                  </div>

                  <p className="mt-10 text-center text-[10px] text-gray-400">
                    Generated {new Date().toLocaleString()}
                  </p>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
