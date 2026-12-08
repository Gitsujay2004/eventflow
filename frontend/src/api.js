function clearSession() {
  localStorage.removeItem('ef_token');
  localStorage.removeItem('ef_user');
}

export async function api(path, { method = 'GET', body } = {}) {
  const token = localStorage.getItem('ef_token');
  const form = body instanceof FormData;
  const r = await fetch('/api' + path, {
    method,
    headers: {
      ...(form || !body ? {} : { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: body ? (form ? body : JSON.stringify(body)) : undefined,
  });
  if (r.status === 401 && token) {
    clearSession();
    location.reload();
  }
  return r.json().catch(() => ({}));
}

export async function download(path, filename) {
  const token = localStorage.getItem('ef_token');
  const r = await fetch('/api' + path, {
    headers: token ? { Authorization: 'Bearer ' + token } : {},
  });
  if (r.status === 401 && token) {
    clearSession();
    location.reload();
    throw new Error('Please sign in again.');
  }
  if (!r.ok) {
    const payload = await r.json().catch(() => ({}));
    throw new Error(payload.error || `Download failed (${r.status})`);
  }
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
