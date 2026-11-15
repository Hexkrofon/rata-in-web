const TOKEN_KEY = 'ratain_token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export async function api(path, { method = 'GET', body, ...options } = {}) {
  const headers = { ...options.headers };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (getToken()) headers.Authorization = `Bearer ${getToken()}`;
  const response = await fetch(`/api${path}`, { method, ...options, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Terjadi kesalahan jaringan');
  return data;
}
export function saveSession(data) { localStorage.setItem(TOKEN_KEY, data.token); localStorage.setItem('isLoggedIn', 'true'); window.dispatchEvent(new Event('authChange')); }
export async function logout() { try { await api('/auth/logout', {method:'POST'}); } catch { /* clear local credentials regardless */ } localStorage.removeItem(TOKEN_KEY); localStorage.removeItem('isLoggedIn'); window.dispatchEvent(new Event('authChange')); }
export function fileToDataUrl(file) { return new Promise((resolve, reject) => { const reader = new FileReader();reader.onload = () => resolve(reader.result);reader.onerror = reject;reader.readAsDataURL(file); }); }
