-- ============================================================================
-- FLO-Principal Encode Invoices: auto-fill from the Mercury module's own
-- delivery record, by Document/Invoice No., so the encoder only has to type
-- the invoice number once instead of retyping what was already captured
-- when the delivery was encoded in Mercury (flo.delivery_headers/lines).
-- ============================================================================
-- Encode Invoices (public schema, InvoiceForm.tsx, FLO_PRINCIPAL tab only)
-- cannot query the `flo` schema directly: flo's RLS (see 0052) only opens up
-- to ADMIN / FLO_ASSOCIATE, not LOGISTICS_OFFICER / LOGISTICS_ASSOCIATE (the
-- roles that actually encode invoices). Rather than widen flo RLS to those
-- roles (which would expose the entire Mercury module, not just this one
-- lookup), this is a narrow SECURITY DEFINER function: given a document
-- number, it returns only the four fields InvoiceForm needs, and nothing
-- else from the flo schema.
--
-- retail_chain_account intentionally prefers branches.registered_name (the
-- buyer's exact legal/registered name, e.g. "MERCURY DRUG CORPORATION") over
-- retail_chain, falling back to the literal "Mercury Drug Corporation" the
-- user described -- every branch encoded through the Mercury module today
-- belongs to that chain, but this keeps the value sourced from real branch
-- data instead of a hardcoded constant wherever that data exists.
--
-- branch_address combines branch_name + delivery_address (e.g. "SM North
-- EDSA -- Unit 1, EDSA cor. North Ave...") rather than the address alone --
-- same reasoning as migration 0086 (store name alone doesn't distinguish
-- between many branches of the same chain).
--
-- total_amount sums flo.delivery_lines.amount (gross, pre-return) for the
-- matched delivery -- same "Gross Amount" total shown at the bottom of the
-- Mercury delivery detail page.
--
-- If more than one flo.delivery_headers row matches the same invoice_number
-- (duplicates are only warned against in Mercury, not blocked -- see New
-- Delivery page), the most recently created one wins.
-- ============================================================================

create or replace function public.get_flo_principal_delivery_lookup(p_document_no text)
returns table (
  invoice_number text,
  retail_chain_account text,
  branch_address text,
  total_amount numeric
)
language plpgsql
stable
security definer
set search_path = public
as $function$
begin
  if not exists (
    select 1 from public.user_profiles
    where id = auth.uid() and role in ('ADMIN', 'LOGISTICS_OFFICER', 'LOGISTICS_ASSOCIATE')
  ) then
    raise exception 'Not authorized';
  end if;

  if p_document_no is null or trim(p_document_no) = '' then
    return;
  end if;

  return query
  select
    dh.invoice_number,
    coalesce(nullif(b.registered_name, ''), nullif(b.retail_chain, ''), 'Mercury Drug Corporation') as retail_chain_account,
    case
      when b.branch_name is not null and b.delivery_address is not null
        then b.branch_name || ' -- ' || b.delivery_address
      else coalesce(b.delivery_address, b.branch_name)
    end as branch_address,
    coalesce(sum(dl.amount), 0)::numeric as total_amount
  from flo.delivery_headers dh
  left join flo.branches b on b.id = dh.branch_id
  left join flo.delivery_lines dl on dl.delivery_header_id = dh.id
  where dh.invoice_number ilike trim(p_document_no)
  group by dh.id, dh.invoice_number, b.registered_name, b.retail_chain, b.branch_name, b.delivery_address
  order by dh.created_at desc
  limit 1;
end;
$function$;

grant execute on function public.get_flo_principal_delivery_lookup(text) to authenticated;
