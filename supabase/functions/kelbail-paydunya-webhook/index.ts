// POST /kelbail-paydunya-webhook — public IPN, no JWT.
// Never trusts client/IPN status. It always queries PayDunya over HTTPS with
// server secrets, checks amount, currency context, invoice token and order ID,
// then invokes a service_role-only transactional RPC.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1'
import { json, paymentConfig } from '../_shared/paydunya.ts'

function extractToken(text: string, contentType: string): string | null {
  try {
    if (contentType.includes('json')) {
      const o = JSON.parse(text)
      return o?.data?.invoice?.token || o?.invoice?.token || o?.token || null
    }
    const form = new URLSearchParams(text)
    const nested = form.get('data')
    if (nested) {
      try { return JSON.parse(nested)?.invoice?.token || null } catch { /* formatted PHP array */ }
    }
    return form.get('data[invoice][token]') ||
      form.get('data%5Binvoice%5D%5Btoken%5D') ||
      form.get('invoice[token]') || form.get('token') || null
  } catch { return null }
}

async function sha512Hex(value: string) {
  const digest = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('')
}
function fixedTimeEquals(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' })
  try {
    const config = paymentConfig()
    const body = await req.text()
    if (body.length > 8192) return json(413, { error: 'TOO_LARGE' })
    const token = extractToken(body, req.headers.get('content-type') || '')
    if (!token || !/^[a-zA-Z0-9_-]{8,160}$/.test(token)) {
      return json(400, { error: 'INVALID_TOKEN' })
    }
    const url = Deno.env.get('SUPABASE_URL')!
    const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const admin = createClient(url, secret, { auth: { persistSession: false } })
    const { data: order, error: orderError } = await admin.from('kb_orders')
      .select('id, amount_xof, provider_invoice_token')
      .eq('provider_invoice_token', token).single()
    if (orderError || !order) return json(404, { error: 'ORDER_NOT_FOUND' })

    // A forged "completed" POST never confirms an order: query the provider.
    const response = await fetch(
      `${config.base}/checkout-invoice/confirm/${encodeURIComponent(token)}`, {
        method: 'GET', headers: config.headers, signal: AbortSignal.timeout(12000),
      })
    if (!response.ok) return json(503, { error: 'PROVIDER_UNAVAILABLE' })
    const verified = await response.json()
    const expectedHash = await sha512Hex(config.master)
    if (verified.response_code !== '00' ||
        !fixedTimeEquals(String(verified.hash || '').toLowerCase(), expectedHash) ||
        verified.invoice?.token !== token ||
        verified.custom_data?.order_id !== order.id ||
        Number(verified.invoice?.total_amount) !== Number(order.amount_xof) ||
        verified.mode !== config.mode) {
      return json(403, { error: 'PROVIDER_VERIFICATION_FAILED' })
    }
    if (String(verified.status).toLowerCase() !== 'completed') {
      return json(202, { status: 'pending_or_failed' })
    }

    const { data: confirmation, error: confirmError } = await admin.rpc(
      'kb_confirm_verified_payment', {
        p_order_id: order.id,
        p_provider: 'paydunya',
        p_transaction_id: token,
        p_amount_xof: Number(order.amount_xof),
      })
    if (confirmError) return json(409, { error: 'CONFIRMATION_FAILED' })
    return json(200, { status: confirmation })
  } catch (e) {
    return json(e instanceof Error && e.message === 'PSP_NOT_CONFIGURED' ? 503 : 500,
      { error: 'WEBHOOK_UNAVAILABLE' })
  }
})
