// payments.js — subscription checkout: Cashfree FIRST (Node server, VITE_ACCESS_API_URL), Stripe FALLBACK (Python API).
//   Cashfree: the Node server decides the price, records the transaction and activates the plan only after Cashfree
//   reports the order PAID.
//     Website → the Cashfree SDK redirects to Cashfree and comes back to /?sub=cf&order_id=… (handleCheckoutReturn).
//     App     → checkout opens in a browser tab (UPI apps / bank OTP pages work there); when the tab is closed the
//               app asks the server whether the order was paid.
//   Stripe fallback: used only when Cashfree can't START (no payment server in this build, server unreachable,
//   Cashfree not configured / erroring, checkout page won't open). Problems the student must fix (not signed in,
//   bad plan) are shown instead of switching to Stripe.
import { Browser } from '@capacitor/browser'
import { supabase, SERVER_MODE } from './supabase.js'
import { syncPlanOnServer } from './data/userData.js'
import { setServerUser } from './auth/serverAuth.js'
import { createCheckout, confirmCheckout } from './api.js'

export const PAYMENT_PROVIDER = 'cashfree'          // primary provider (Stripe is the automatic fallback)
const IS_NATIVE = import.meta.env.VITE_IS_NATIVE === 'true'
const PAY_API = (import.meta.env.VITE_ACCESS_API_URL || '').replace(/\/+$/, '')
const CASHFREE_SDK = 'https://sdk.cashfree.com/js/v3/cashfree.js'

class NoFallback extends Error {}            // the student must fix something — don't switch to Stripe
class CashfreeUnavailable extends Error {}   // Cashfree can't start → use Stripe

async function payApi(path, body) {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  return fetch(PAY_API + path, {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
}

function loadCashfreeSdk() {
  if (window.Cashfree) return Promise.resolve(window.Cashfree)
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = CASHFREE_SDK; s.async = true
    const t = setTimeout(() => reject(new Error('Cashfree SDK timed out')), 10_000)
    s.onload = () => { clearTimeout(t); window.Cashfree ? resolve(window.Cashfree) : reject(new Error('Cashfree SDK missing')) }
    s.onerror = () => { clearTimeout(t); reject(new Error('Cashfree SDK failed to load')) }
    document.head.appendChild(s)
  })
}

/** POST /cashfree/order → { order_id, payment_session_id, mode } */
async function createCashfreeOrder(planId) {
  if (!PAY_API) throw new CashfreeUnavailable('no payment server in this build')
  let res
  try { res = await payApi('/api/payments/cashfree/order', { plan: planId, client: IS_NATIVE ? 'app' : 'web' }) }
  catch (e) { throw new CashfreeUnavailable(e?.message || 'payment server unreachable') }
  if (res.status === 401) throw new NoFallback('Please log in to subscribe.')
  if ([400, 403].includes(res.status)) {
    const j = await res.json().catch(() => ({}))
    throw new NoFallback(j.error || 'Could not start checkout.')
  }
  if (!res.ok) throw new CashfreeUnavailable(`payment server answered ${res.status}`)   // 503 not configured, 5xx
  const order = await res.json().catch(() => null)
  if (!order?.payment_session_id || !order?.order_id) throw new CashfreeUnavailable('no payment session')
  return order
}

/** Ask the Node server whether a Cashfree order is paid (it activates the plan). */
async function verifyCashfreeOrder(orderId) {
  try {
    const res = await payApi('/api/payments/cashfree/verify', { order_id: orderId })
    const j = await res.json().catch(() => ({}))
    if (res.ok && j.ok) {
      if (SERVER_MODE) setServerUser(j.user)
      else { try { await supabase.auth.refreshSession() } catch {} }   // pick up the new plan in user metadata
      return { ok: true, plan: j.plan }
    }
    if (res.ok && j.failed) return { ok: false, cancelled: true }      // not paid / expired — nothing charged
    return { ok: false, pending: true }
  } catch {
    return { ok: false, pending: true }        // the Cashfree webhook still activates the plan on the server
  }
}

/** App: open the checkout tab; resolves when the student closes it. */
async function payInBrowserTab(order) {
  const mode = order.mode === 'production' ? 'production' : 'sandbox'
  const url = `${PAY_API}/api/payments/cashfree/checkout?session=${encodeURIComponent(order.payment_session_id)}&mode=${mode}`
  let handle
  const closed = new Promise((resolve) => {
    Browser.addListener('browserFinished', () => resolve()).then((h) => { handle = h }).catch(() => resolve())
  })
  try { await Browser.open({ url, toolbarColor: '#F06535' }) }
  catch (e) { try { handle?.remove() } catch {}; throw new CashfreeUnavailable(e?.message || 'could not open the checkout tab') }
  await closed
  try { handle?.remove() } catch {}
}

/** Cashfree checkout. Website: redirects (returns null). App: returns the verified result after the tab closes. */
async function startCashfree(planId) {
  const order = await createCashfreeOrder(planId)
  if (IS_NATIVE) {
    await payInBrowserTab(order)
    return verifyCashfreeOrder(order.order_id)
  }
  let Cashfree
  try { Cashfree = await loadCashfreeSdk() } catch (e) { throw new CashfreeUnavailable(e?.message) }
  const result = await Cashfree({ mode: order.mode === 'production' ? 'production' : 'sandbox' })
    .checkout({ paymentSessionId: order.payment_session_id, redirectTarget: '_self' })   // leaves the site on success
  if (result?.error) throw new CashfreeUnavailable(result.error.message || 'Cashfree checkout error')
  return null
}

/**
 * startCheckout — Cashfree first, Stripe fallback.
 *   Cashfree on the website / Stripe anywhere → redirects (returns null).
 *   Cashfree in the app → returns { ok, plan } | { cancelled } | { pending } after the payment tab is closed.
 * Stripe: the Python API creates a Checkout Session and we redirect to Stripe's hosted page; on success Stripe
 * redirects back to `/?sub=success&plan=…&session_id=…`, handled by handleCheckoutReturn() on load.
 */
export async function startCheckout({ user, plan }) {
  if (!user?.id) throw new Error('Please log in to subscribe.')
  const planId = (plan || '').toLowerCase()
  try {
    return await startCashfree(planId)
  } catch (e) {
    if (e instanceof NoFallback) throw e
    console.warn('[payments] Cashfree unavailable — falling back to Stripe:', e?.message)
  }
  const { url } = await createCheckout(user.id, planId)
  if (!url) throw new Error('Could not start checkout.')
  window.location.href = url   // leave the SPA → Stripe hosted checkout
  return null
}

/**
 * handleCheckoutReturn — call once on app load. Handles the return from Cashfree (`?sub=cf&order_id=…`) and
 * from Stripe (`?sub=success&plan=…&session_id=…`), verifies on the server, cleans the URL.
 * Returns { ok, plan } | { cancelled } | { pending } | null.
 */
export async function handleCheckoutReturn(user) {
  const params = new URLSearchParams(window.location.search)
  const sub = params.get('sub')
  if (!sub) return null

  // Always strip the query params so a refresh/Back doesn't re-trigger.
  const clean = () => {
    try { window.history.replaceState(window.history.state, '', window.location.pathname) } catch {}
  }

  if (sub === 'cancel') { clean(); return { ok: false, cancelled: true } }

  // Back from Cashfree: the Node server asks Cashfree whether the order is PAID and activates the plan.
  if (sub === 'cf') {
    const orderId = params.get('order_id')
    clean()
    return orderId ? verifyCashfreeOrder(orderId) : null
  }

  // Back from Stripe (fallback).
  const sessionId = params.get('session_id')
  const plan = (params.get('plan') || '').toLowerCase()
  if (sub !== 'success' || !sessionId || !user?.id) { clean(); return null }

  try {
    // 1) Server-side validation: backend retrieves the Stripe session and
    //    confirms payment_status === 'paid' before returning success.
    const res = await confirmCheckout(user.id, plan, sessionId)
    // 2) Activate using the user's OWN session (no backend service-role key
    //    required). The backend + webhook also record it authoritatively.
    try {
      if (SERVER_MODE) await syncPlanOnServer()            // server reads the confirmed subscription (browser can't set plan)
      else await supabase.auth.updateUser({ data: {
        plan,
        subscription: plan,
        plan_expires: res?.period_end || null,
      }})
    } catch {}
    try { await supabase.auth.refreshSession() } catch {}
    clean()
    return { ok: true, plan: res?.plan || plan }
  } catch (e) {
    // The payment may well have succeeded — the backend webhook activates plans
    // independently. Refresh the session (it may already be Pro) and, if so,
    // treat it as success; otherwise report a soft "activating" state rather
    // than a scary server error.
    let activated = false
    try {
      const { data } = SERVER_MODE ? { data: { user: await syncPlanOnServer() } } : await supabase.auth.refreshSession()
      const p = (data?.user?.user_metadata?.plan || '').toLowerCase()
      activated = !!p && !['free', '', 'none'].includes(p)
    } catch {}
    clean()
    if (activated) return { ok: true, plan }
    return { ok: false, pending: true }
  }
}
