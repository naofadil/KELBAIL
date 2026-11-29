import test from 'node:test'
import assert from 'node:assert/strict'
import { getCheckoutMode, assertDemoCheckout } from '../src/lib/checkoutPolicy.js'

test('checkout is locked unless demo is explicitly enabled', () => {
  assert.equal(getCheckoutMode(), 'locked')
  assert.equal(getCheckoutMode({ VITE_KELBAIL_MODE: 'production' }), 'locked')
  assert.equal(getCheckoutMode({ VITE_KELBAIL_MODE: 'demo' }), 'demo')
})
test('real payment methods are rejected even in demo', () => {
  assert.throws(() => assertDemoCheckout({}, 'demo'), /indisponible/)
  assert.throws(() => assertDemoCheckout({ VITE_KELBAIL_MODE: 'demo' }, 'mobile_money'), /réels/)
  assert.throws(() => assertDemoCheckout({ VITE_KELBAIL_MODE: 'demo' }, 'google_pay'), /réels/)
  assert.doesNotThrow(() => assertDemoCheckout({ VITE_KELBAIL_MODE: 'demo' }, 'demo'))
})
