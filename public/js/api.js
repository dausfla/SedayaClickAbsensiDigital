// public/js/api.js
// Helper terpusat untuk memanggil backend, supaya kredensial (cookie session)
// selalu ikut terkirim dan penanganan error konsisten di semua halaman.

const BASE = '/api';

const PESAN_PUTUS = 'Gagal terhubung ke server (Koneksi terputus).';

// fetch() yang gagal jaringan melempar TypeError "Failed to fetch"; ganti dengan pesan yang jelas.
async function kirim(url, opts) {
  try {
    return await fetch(url, opts);
  } catch (e) {
    throw new Error(PESAN_PUTUS);
  }
}

async function handleResponse(res) {
  let body;
  try {
    body = await res.json();
  } catch (e) {
    throw new Error('Respons server tidak valid.');
  }
  if (!res.ok || body.success === false) {
    const err = new Error(body.message || `Terjadi kesalahan (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return body;
}

export async function apiGet(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const res = await kirim(`${BASE}${path}${qs ? `?${qs}` : ''}`, { credentials: 'include' });
  return handleResponse(res);
}

export async function apiPost(path, data = {}) {
  const res = await kirim(`${BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return handleResponse(res);
}

export async function apiPatch(path, data = {}) {
  const res = await kirim(`${BASE}${path}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return handleResponse(res);
}

export async function apiPut(path, data = {}) {
  const res = await kirim(`${BASE}${path}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  return handleResponse(res);
}

export async function apiDelete(path) {
  const res = await kirim(`${BASE}${path}`, { method: 'DELETE', credentials: 'include' });
  return handleResponse(res);
}

/**
 * Untuk endpoint yang menerima multipart/form-data (upload foto/berkas).
 * `formData` harus berupa instance FormData yang sudah diisi.
 */
export async function apiPostForm(path, formData) {
  const res = await kirim(`${BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    body: formData
  });
  return handleResponse(res);
}

/**
 * Seperti apiPostForm, tetapi dengan progres unggah & batas waktu, dan pesan yang
 * jelas bila koneksi putus (fetch hanya memberi "Failed to fetch").
 * onProgress(persen 0-100) dipanggil selama berkas terkirim.
 */
export function apiPostFormProgress(path, formData, { onProgress, timeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = timeoutMs;
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      };
    }
    xhr.onload = () => {
      let body = null;
      try { body = JSON.parse(xhr.responseText); } catch (e) { /* bukan JSON */ }
      if (xhr.status === 408) {
        return reject(new Error('Pengiriman terlalu lama (sinyal lemah). Coba lagi di tempat dengan sinyal lebih baik.'));
      }
      if (!body) return reject(new Error(`Respons server tidak valid (${xhr.status}).`));
      if (xhr.status < 200 || xhr.status >= 300 || body.success === false) {
        return reject(new Error(body.message || `Terjadi kesalahan (${xhr.status}).`));
      }
      resolve(body);
    };
    const putus = () => reject(new Error('Koneksi terputus saat mengirim. Pastikan sinyal/internet stabil, lalu coba kirim lagi.'));
    xhr.onerror = putus;
    xhr.onabort = putus;
    xhr.ontimeout = () => reject(new Error('Pengiriman melebihi batas waktu (sinyal lemah). Coba lagi di tempat dengan sinyal lebih baik.'));
    xhr.send(formData);
  });
}

/**
 * Mengunduh file hasil ekspor (CSV/XLSX) yang dikirim server sebagai blob.
 */
export async function apiDownload(path, params = {}, fallbackFilename = 'download') {
  const qs = new URLSearchParams(params).toString();
  const res = await kirim(`${BASE}${path}${qs ? `?${qs}` : ''}`, { credentials: 'include' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message || 'Gagal mengunduh file.');
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="(.+)"/);
  const filename = match ? match[1] : fallbackFilename;

  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

/**
 * Utility untuk meng-escape karakter HTML untuk mencegah serangan XSS.
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

if (typeof window !== 'undefined') {
  window.escapeHtml = escapeHtml;
}

