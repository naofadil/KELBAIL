import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const api = readFileSync(new URL('../src/api/client.js', import.meta.url), 'utf8')
const dialog = readFileSync(new URL('../src/components/PurchaseDialog.jsx', import.meta.url), 'utf8')

test('a demo purchase cannot elevate a pending ticket or mint its QR', () => {
  const purchase = api.split('async purchase(')[1]?.split('async validateTicket(')[0]
  assert.ok(purchase, 'purchase operation exists')
  assert.match(purchase, /assertDemoCheckout\(import\.meta\.env, paymentMethod\)/)
  assert.match(purchase, /status: 'en_attente'/)
  assert.doesNotMatch(purchase, /sendTicketEmail/)
  assert.doesNotMatch(purchase, /status: 'confirme'/)
})
test('QR generation refuses unpaid tickets rather than confirming them', () => {
  const functionBlock = api.split('const functions = {')[1]?.split('export const api')[0]
  assert.ok(functionBlock, 'QR function exists')
  assert.match(functionBlock, /ticket\.status !== 'confirme'/)
  assert.doesNotMatch(functionBlock, /status: 'confirme'/)
})
test('checkout screen has no executable USSD or wallet debit path', () => {
  assert.doesNotMatch(dialog, /payWithGooglePay|tel:|const MERCHANT|J'ai payé/)
  assert.match(dialog, /Mode démonstration/)
  assert.match(dialog, /billet est en attente/)
})
