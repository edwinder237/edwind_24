/**
 * The header a change carries against cross-site requests (lib/security/csrf.js): the token from the
 * readable "__csrf" cookie, for POST, PUT, DELETE and PATCH. The same for the app's axios
 * (utils/axios.js) and the data cache (store/api/likeTheAppsAxios.js).
 */

const CHANGES = ['POST', 'PUT', 'DELETE', 'PATCH'];

// Helper to read a cookie by name
export function getCookie(name) {
  if (typeof document === 'undefined' || typeof document.cookie !== 'string') return null;
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

/** { 'x-csrf-token': token } for a change when the cookie is there, otherwise {} */
export function csrfHeader(method = 'GET') {
  if (!CHANGES.includes(method.toUpperCase())) return {};
  const token = getCookie('__csrf');
  return token ? { 'x-csrf-token': token } : {};
}
