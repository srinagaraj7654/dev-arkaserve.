// Reads the sign-in result from the link that opens the Android/iOS app after Google/Apple sign-in.
//   Node server sign-in (SERVER_MODE): com.arkaserve.prep://login-callback?mt_auth=<sealed 60 s code>
//                                       or ?mt_auth_error=<message>
//   Direct Supabase sign-in (builds without the Node server): …/login-callback?code=<PKCE code>
// Both the custom scheme and the https App Link (https://prep.arkaserve.com/login-callback) are accepted;
// values may arrive in the query or in the #fragment.

const PREFIXES = ['com.arkaserve.prep://login-callback', 'https://prep.arkaserve.com/login-callback']

/** @returns {null | { code: string|null, error: string|null }}  null = not a sign-in link */
export function parseAppAuthLink(url) {
  const s = String(url || '')
  if (!PREFIXES.some((p) => s.startsWith(p))) return null
  const q = s.indexOf('?'), h = s.indexOf('#')
  const query = q >= 0 ? s.slice(q + 1, h > q ? h : undefined) : ''
  const hash = h >= 0 ? s.slice(h + 1) : ''
  const params = new URLSearchParams(query)
  new URLSearchParams(hash).forEach((v, k) => { if (!params.has(k)) params.set(k, v) })
  return {
    code: params.get('mt_auth') || params.get('code') || null,
    error: params.get('mt_auth_error') || params.get('error_description') || null,
  }
}
