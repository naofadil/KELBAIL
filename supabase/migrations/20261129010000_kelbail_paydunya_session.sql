-- Lien de confiance entre une commande réservée et sa facture PSP.
alter table public.kb_orders add column if not exists provider_invoice_token text unique;
alter table public.kb_orders add column if not exists checkout_url text;

create or replace function public.kb_bind_paydunya_invoice(
  p_order_id uuid, p_invoice_token text, p_checkout_url text
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v_order public.kb_orders%rowtype;
begin
  if nullif(btrim(p_invoice_token), '') is null
     or p_checkout_url not like 'https://app.paydunya.com/%' then
    raise exception 'INVALID_CHECKOUT_SESSION';
  end if;
  select * into v_order from public.kb_orders where id = p_order_id for update;
  if not found or v_order.status <> 'pending' or v_order.expires_at <= now() then
    raise exception 'ORDER_NOT_PAYABLE';
  end if;
  if v_order.provider_invoice_token is null then
    update public.kb_orders set provider_invoice_token = p_invoice_token,
      checkout_url = p_checkout_url where id = p_order_id;
    return jsonb_build_object('token', p_invoice_token, 'url', p_checkout_url);
  end if;
  -- Idempotency: return the first persisted checkout, never an orphan invoice.
  return jsonb_build_object('token', v_order.provider_invoice_token, 'url', v_order.checkout_url);
end;
$$;

revoke all on function public.kb_bind_paydunya_invoice(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.kb_bind_paydunya_invoice(uuid, text, text)
  to service_role;
