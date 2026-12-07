const TOKEN_KEY = 'ratain_token';
const SESSION_TOKEN_KEY = 'ratain_session_token';
const LAST_EMAIL_KEY = 'ratain_last_email';

export const getLastEmail = () => localStorage.getItem(LAST_EMAIL_KEY) || '';
export const saveLastEmail = (email) => {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (normalizedEmail) localStorage.setItem(LAST_EMAIL_KEY, normalizedEmail);
};

// Token remember-me tetap berada di localStorage saat aplikasi dimuat ulang.
// Jangan migrasikan token localStorage ke sessionStorage karena itu akan
// menghapus efek Remember Me setiap kali halaman dibuka kembali.
export const getToken = () =>
  localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(SESSION_TOKEN_KEY);

export async function api(path, { method = 'GET', body, ...options } = {}) {
  const headers = { ...options.headers };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`/api${path}`, {
    method, ...options, headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Terjadi kesalahan jaringan');
  return data;
}

export function saveSession(data, rememberMe = false) {
  // Hindari token lama tersisa di storage yang berbeda.
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(SESSION_TOKEN_KEY);
  if (rememberMe) localStorage.setItem(TOKEN_KEY, data.token);
  else sessionStorage.setItem(SESSION_TOKEN_KEY, data.token);
  localStorage.setItem('isLoggedIn', 'true');
  window.dispatchEvent(new Event('authChange'));
}

export async function logout() {
  try { await api('/auth/logout', { method: 'POST' }); }
  catch { /* clear local credentials regardless */ }
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(SESSION_TOKEN_KEY);
  localStorage.removeItem('isLoggedIn');
  window.dispatchEvent(new Event('authChange'));
}

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
