// POST /kelbail-checkout — user JWT required. NEVER sends secret PSP keys to browser.
// Supabase verify_jwt must be enabled for this function.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1'
import { cors, json, paymentConfig } from '../_shared/paydunya.ts'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

Deno.serve(async (req: Request) => {
  const origin = Deno.env.get('KELBAIL_WEB_ORIGIN')
  if (!origin) return json(503, { error: 'WEB_ORIGIN_NOT_CONFIGURED' })
  const headers = cors(origin)
  if (req.headers.get('origin') !== origin) return json(403, { error: 'ORIGIN_FORBIDDEN' })
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' }, headers)
  try {
    const config = paymentConfig() // fail closed: do not reserve without a PSP
    const url = Deno.env.get('SUPABASE_URL')!
    const publicKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const authorization = req.headers.get('authorization') || ''
    if (!authorization.startsWith('Bearer ')) {
      return json(401, { error: 'AUTH_REQUIRED' }, headers)
    }
    const jwt = authorization.slice(7)
    const caller = createClient(url, publicKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false },
    })
    const { data: userData, error: userError } = await caller.auth.getUser(jwt)
    if (userError || !userData.user) return json(401, { error: 'AUTH_REQUIRED' }, headers)

    const body = await req.json().catch(() => null)
    const eventId = body?.eventId
    const quantity = body?.quantity
    const requestKey = body?.requestKey
    if (!UUID.test(eventId || '') || !UUID.test(requestKey || '')
        || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      return json(400, { error: 'INVALID_ORDER' }, headers)
    }

    const { data: reserved, error: reserveError } = await caller.rpc('kb_reserve', {
      p_event_id: eventId, p_quantity: quantity, p_request_key: requestKey,
    })
    if (reserveError || !reserved?.id) {
      return json(409, { error: reserveError?.message || 'RESERVATION_FAILED' }, headers)
    }
    const { data: order, error: orderError } = await caller.from('kb_orders')
      .select('id,event_id,quantity,amount_xof,status,expires_at,checkout_url')
      .eq('id', reserved.id).single()
    if (orderError || !order || order.status !== 'pending'
        || Date.parse(order.expires_at) <= Date.now()) {
      return json(409, { error: 'ORDER_EXPIRED' }, headers)
    }
    if (!Number.isSafeInteger(order.amount_xof) || order.amount_xof <= 0) {
      return json(422, { error: 'FREE_TICKETS_REQUIRE_SEPARATE_FLOW' }, headers)
    }
    // Existing requestKey -> same checkout, never charge twice.
    if (order.checkout_url) {
      return json(200, { orderId: order.id, checkoutUrl: order.checkout_url,
        expiresAt: order.expires_at }, headers)
    }

    const { data: event } = await caller.from('kb_events')
      .select('title').eq('id', order.event_id).single()
    if (!event) return json(404, { error: 'EVENT_NOT_FOUND' }, headers)

    const callback = `${url}/functions/v1/kelbail-paydunya-webhook`
    const response = await fetch(`${config.base}/checkout-invoice/create`, {
      method: 'POST', headers: config.headers,
      body: JSON.stringify({
        invoice: { total_amount: order.amount_xof, description: `Billets : ${event.title}` },
        store: { name: 'KELBAIL' },
        custom_data: { order_id: order.id },
        actions: {
          callback_url: callback,
          return_url: `${origin}/#/billets`,
          cancel_url: `${origin}/#/billets`,
        },
      }),
      signal: AbortSignal.timeout(12000),
    })
    if (!response.ok) return json(502, { error: 'PSP_UNAVAILABLE' }, headers)
    const psp = await response.json()
    if (psp.response_code !== '00' || !psp.token ||
        typeof psp.response_text !== 'string' ||
        !psp.response_text.startsWith('https://app.paydunya.com/')) {
      return json(502, { error: 'PSP_SESSION_FAILED' }, headers)
    }
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } })
    const { data: bound, error: bindError } = await admin.rpc('kb_bind_paydunya_invoice', {
      p_order_id: order.id, p_invoice_token: psp.token, p_checkout_url: psp.response_text,
    })
    if (bindError || !bound?.url) return json(409, { error: 'PSP_SESSION_BIND_FAILED' }, headers)
    return json(200, { orderId: order.id, checkoutUrl: bound.url,
      expiresAt: order.expires_at }, headers)
  } catch (e) {
    // Don't reveal PSP credentials or internal errors.
    const msg = e instanceof Error ? e.message : ''
    return json(msg === 'PSP_NOT_CONFIGURED' ? 503 : 500,
      { error: msg === 'PSP_NOT_CONFIGURED' ? msg : 'CHECKOUT_UNAVAILABLE' }, headers)
  }
})
