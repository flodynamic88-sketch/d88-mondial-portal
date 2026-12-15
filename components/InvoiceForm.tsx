"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import AutocompleteInput from "@/components/AutocompleteInput";
import { findOrCreateBranchAddress, findOrCreateCompany } from "@/lib/invoiceHelpers";
import { monthValueToDate, currentMonthValue } from "@/lib/dateHelpers";
import type { InvoiceCategory } from "@/types/database";

interface InvoiceFormProps {
  category: InvoiceCategory;
  onSaved?: () => void;
}

interface FormState {
  documentNo: string;
  companyName: string;
  companyId: string | null;
  branchAddress: string;
  amount: string;
  postingDate: string;
  billingPeriod: string;
  remarks: string;
}

type MercuryLookupStatus = "idle" | "searching" | "found" | "not_found" | "error";

function emptyForm(): FormState {
  return {
    documentNo: "",
    companyName: "",
    companyId: null,
    branchAddress: "",
    amount: "",
    postingDate: "",
    // Most invoices are encoded for the current month -- default it here but
    // keep the field fully editable for the rare exception.
    billingPeriod: currentMonthValue(),
    remarks: "",
  };
}

export default function InvoiceForm({ category, onSaved }: InvoiceFormProps) {
  const [form, setForm] = useState<FormState>(emptyForm());
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<
    { type: "success" | "error"; message: string } | null
  >(null);
  const [mercuryLookup, setMercuryLookup] = useState<MercuryLookupStatus>("idle");

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  // FLO-Principal only: on leaving the Document No. field, auto-fill the
  // Retail Chain/Account, Branch/Store Address, and Amount from the matching
  // Mercury delivery record (flo.delivery_headers/lines), so the encoder only
  // has to type the invoice number once instead of retyping what was already
  // captured in Mercury. Document No., Posting Date, Month, Remarks, and Save
  // stay fully manual.
  async function lookupMercuryDelivery() {
    const documentNo = form.documentNo.trim();
    if (category !== "FLO_PRINCIPAL" || !documentNo) return;

    setMercuryLookup("searching");
    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc(
        "get_flo_principal_delivery_lookup",
        { p_document_no: documentNo }
      );

      if (error) {
        setMercuryLookup("error");
        return;
      }

      const row = Array.isArray(data) ? data[0] : null;
      if (!row) {
        setMercuryLookup("not_found");
        return;
      }

      setForm((prev) => ({
        ...prev,
        companyName: row.retail_chain_account ?? prev.companyName,
        companyId: null,
        branchAddress: row.branch_address ?? prev.branchAddress,
        amount:
          row.total_amount != null ? String(row.total_amount) : prev.amount,
      }));
      setMercuryLookup("found");
    } catch {
      setMercuryLookup("error");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);

    if (!form.documentNo.trim() || !form.amount) {
      setFeedback({
        type: "error",
        message: "Document No. and Amount are required.",
      });
      return;
    }

    const amountNumber = Number(form.amount);
    if (Number.isNaN(amountNumber)) {
      setFeedback({ type: "error", message: "Amount must be a valid number." });
      return;
    }

    setSubmitting(true);
    try {
      // Resolve/create company + branch address reference rows so future
      // autocomplete stays consistent.
      const companyId =
        form.companyId ?? (await findOrCreateCompany(form.companyName));

      if (form.branchAddress.trim()) {
        await findOrCreateBranchAddress(form.branchAddress, companyId);
      }

      const supabase = createClient();
      // Zone, DC, Plan Date, and Transmittal Date are filled in later, from
      // Recently Encoded, once the invoice is being scheduled for delivery.
      const { error } = await supabase.from("invoices").insert({
        document_no: form.documentNo.trim(),
        category,
        zone: null,
        is_dc: false,
        company_id: companyId,
        company_name_raw: form.companyName.trim() || null,
        branch_address: form.branchAddress.trim() || null,
        amount: amountNumber,
        plan_date: null,
        posting_date: form.postingDate || null,
        transmittal_received_date: null,
        billing_period: monthValueToDate(form.billingPeriod),
        remarks: form.remarks.trim() || null,
      });

      if (error) {
        setFeedback({ type: "error", message: `Failed to save invoice: ${error.message}` });
      } else {
        setFeedback({ type: "success", message: `Invoice ${form.documentNo} encoded successfully.` });
        setForm(emptyForm());
        setMercuryLookup("idle");
        onSaved?.();
      }
    } catch {
      setFeedback({
        type: "error",
        message:
          "Could not save invoice. Make sure a Supabase project is connected (see .env.local.example).",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="documentNo" className="label">
            Document No. <span className="text-red-500">*</span>
          </label>
          <input
            id="documentNo"
            type="text"
            className="input"
            value={form.documentNo}
            onChange={(e) => {
              update("documentNo", e.target.value);
              if (mercuryLookup !== "idle") setMercuryLookup("idle");
            }}
            onBlur={() => {
              if (category === "FLO_PRINCIPAL") lookupMercuryDelivery();
            }}
            required
          />
          {category === "FLO_PRINCIPAL" && mercuryLookup !== "idle" && (
            <p
              className={`mt-1 text-xs ${
                mercuryLookup === "found"
                  ? "text-green-600"
                  : mercuryLookup === "searching"
                  ? "text-gray-400"
                  : "text-amber-600"
              }`}
            >
              {mercuryLookup === "searching" &&
                "Searching Mercury delivery records…"}
              {mercuryLookup === "found" &&
                "Auto-filled from the Mercury delivery record."}
              {mercuryLookup === "not_found" &&
                "No matching Mercury delivery found — encode manually."}
              {mercuryLookup === "error" &&
                "Could not look up Mercury delivery record — encode manually."}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="amount" className="label">
            Amount <span className="text-red-500">*</span>
          </label>
          <input
            id="amount"
            type="number"
            step="0.01"
            min="0"
            className="input"
            value={form.amount}
            onChange={(e) => update("amount", e.target.value)}
            required
          />
        </div>

        <AutocompleteInput
          id="companyName"
          label="Retail Chain / Account"
          placeholder="e.g. Mercury Drug Corporation"
          value={form.companyName}
          onTextChange={(text) => {
            update("companyName", text);
            update("companyId", null);
          }}
          onSelect={(s) => {
            update("companyName", s.text);
            update("companyId", s.id);
          }}
          table="companies"
          column="name"
        />

        <AutocompleteInput
          id="branchAddress"
          label="Branch / Store Address"
          placeholder="e.g. Unit 1, EDSA cor. ..."
          value={form.branchAddress}
          onTextChange={(text) => update("branchAddress", text)}
          onSelect={(s) => update("branchAddress", s.text)}
          table="branch_addresses"
          column="address"
        />

        <div>
          <label htmlFor="postingDate" className="label">
            Posting Date
          </label>
          <input
            id="postingDate"
            type="date"
            className="input"
            value={form.postingDate}
            onChange={(e) => update("postingDate", e.target.value)}
          />
        </div>

        <div>
          <label htmlFor="billingPeriod" className="label">
            Month
          </label>
          <input
            id="billingPeriod"
            type="month"
            className="input"
            value={form.billingPeriod}
            onChange={(e) => update("billingPeriod", e.target.value)}
          />
        </div>
      </div>

      <div>
        <label htmlFor="remarks" className="label">
          Remarks
        </label>
        <textarea
          id="remarks"
          className="input"
          rows={3}
          value={form.remarks}
          onChange={(e) => update("remarks", e.target.value)}
        />
      </div>

      {feedback && (
        <p
          className={`text-sm ${
            feedback.type === "success" ? "text-green-600" : "text-red-600"
          }`}
        >
          {feedback.message}
        </p>
      )}

      <button type="submit" className="btn-primary" disabled={submitting}>
        {submitting ? "Saving…" : "Save Invoice"}
      </button>
    </form>
  );
}
