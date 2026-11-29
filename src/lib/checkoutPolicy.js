/**
 * Checkout fail-closed: a static browser cannot certify payments or issue
 * admission tickets. Only an explicit DEMO build can create local test orders.
 * A production integration must use the server-side reservation + PSP webhook.
 */
export function getCheckoutMode(env = {}) {
  return env?.VITE_KELBAIL_MODE === 'demo' ? 'demo' : 'locked'
}

export function assertDemoCheckout(env = {}, paymentMethod = 'demo') {
  if (getCheckoutMode(env) !== 'demo') {
    throw new Error('Vente indisponible : backend et paiements sécurisés non configurés.')
  }
  if (paymentMethod !== 'demo') {
    throw new Error('Les paiements réels ne sont pas acceptés dans la démonstration.')
  }
}
