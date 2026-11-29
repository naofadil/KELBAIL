-- Run after BOTH migrations on a dedicated test database.
-- Fails if the high-risk privilege boundaries regress.
do $$
declare v_bad integer;
begin
  select count(*) into v_bad
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = any(array[
      'kb_events','kb_orders','kb_tickets','kb_staff',
      'kb_payment_receipts','kb_scan_attempts'
    ])
    and not c.relrowsecurity;
  if v_bad <> 0 then raise exception 'RLS missing on % KELBAIL tables', v_bad; end if;
  if has_table_privilege('anon', 'public.kb_orders', 'SELECT')
     or has_table_privilege('anon', 'public.kb_tickets', 'SELECT')
     or has_table_privilege('authenticated', 'public.kb_tickets', 'INSERT')
     or has_table_privilege('authenticated', 'public.kb_orders', 'UPDATE') then
    raise exception 'Dangerous direct table grant';
  end if;
  if has_function_privilege('authenticated',
      'public.kb_confirm_verified_payment(uuid,text,text,bigint)', 'EXECUTE')
    or has_function_privilege('anon',
      'public.kb_confirm_verified_payment(uuid,text,text,bigint)', 'EXECUTE')
    or has_function_privilege('authenticated',
      'public.kb_bind_paydunya_invoice(uuid,text,text)', 'EXECUTE') then
    raise exception 'Privileged payment RPC exposed to browser clients';
  end if;
  if not has_function_privilege('authenticated',
      'public.kb_reserve(uuid,integer,uuid)', 'EXECUTE')
    or not has_function_privilege('authenticated',
      'public.kb_scan(uuid,uuid)', 'EXECUTE') then
    raise exception 'Required user-facing RPC unavailable';
  end if;
end $$;
