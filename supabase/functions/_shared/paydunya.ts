// PayDunya API: private keys only in Edge Function environment (NEVER in Vite).
export function paymentConfig() {
  const master = Deno.env.get('PAYDUNYA_MASTER_KEY')
  const privateKey = Deno.env.get('PAYDUNYA_PRIVATE_KEY')
  const token = Deno.env.get('PAYDUNYA_TOKEN')
  const mode = Deno.env.get('PAYDUNYA_MODE') === 'live' ? 'live' : 'test'
  if (!master || !privateKey || !token) throw new Error('PSP_NOT_CONFIGURED')
  const base = mode === 'live'
    ? 'https://app.paydunya.com/api/v1'
    : 'https://app.paydunya.com/sandbox-api/v1'
  return {
    master, mode, base,
    headers: {
      'Content-Type': 'application/json',
      'PAYDUNYA-MASTER-KEY': master,
      'PAYDUNYA-PRIVATE-KEY': privateKey,
      'PAYDUNYA-TOKEN': token,
    },
  }
}

export function cors(origin: string) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}

export function json(status: number, body: unknown, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  })
}
