// public/superadmin/js/leave.js
// Modul "Jatah Cuti" Super Admin: hak cuti karyawan, penyesuaian/saldo awal, kalender libur, ekspor Excel.

import { apiGet, apiPost, apiPut, apiDelete, apiDownload, escapeHtml } from '../../js/api.js';
import { showModernToast } from '../../js/push-client.js';

const $ = (id) => document.getElementById(id);

const state = {
  initialized: false,
  year: null,
  tab: 'jatah',
  employees: [],
  selected: new Set(),
  modalUserId: null,
  searchTimer: null
};

function toast(message, type = 'success') {
  showModernToast(type === 'error' ? 'Gagal' : 'Berhasil', message, type);
}

function fmtDate(d) {
  if (!d) return '-';
  return new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
  });
}

function signed(n) {
  return n > 0 ? `+${n}` : String(n);
}

/* ------------------------------------------------------------------ */
/* Inisialisasi                                                        */
/* ------------------------------------------------------------------ */

async function init() {
  // Tahun: dari tahun mulai berlaku s/d tahun bawaan + 1
  const first = await apiGet('/leave/summary');
  const startYear = first.leave_start_year;
  const maxYear = Math.max(first.default_year + 1, startYear + 1);
  const yearSel = $('cuti-year');
  yearSel.innerHTML = '';
  for (let y = maxYear; y >= startYear; y--) {
    yearSel.insertAdjacentHTML('beforeend', `<option value="${y}">${y}</option>`);
  }
  state.year = first.default_year;
  yearSel.value = String(state.year);
  $('cuti-info-text').textContent =
    `Berlaku mulai ${fmtDate(first.leave_start_date)}. Atur karyawan yang berhak cuti, jatah per tahun, saldo awal, dan kalender libur. Persetujuan cuti tetap melalui modul Pengajuan.`;

  try {
    const { divisions } = await apiGet('/admin/divisions');
    const divSel = $('cuti-filter-division');
    (divisions || []).forEach((d) => {
      divSel.insertAdjacentHTML('beforeend', `<option value="${d.id}">${escapeHtml(d.name)}</option>`);
    });
  } catch (_) { /* filter divisi opsional */ }

  yearSel.addEventListener('change', () => {
    state.year = Number(yearSel.value);
    state.selected.clear();
    refreshCurrentTab();
  });
  $('cuti-filter-division').addEventListener('change', loadEmployees);
  $('cuti-filter-eligibility').addEventListener('change', loadEmployees);
  $('cuti-filter-name').addEventListener('input', () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(loadEmployees, 350);
  });

  document.querySelectorAll('.cuti-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.cutiTab));
  });

  $('cuti-check-all').addEventListener('change', (e) => {
    state.selected = e.target.checked ? new Set(state.employees.map((x) => x.user_id)) : new Set();
    renderEmployees();
  });
  $('cuti-table-body').addEventListener('change', (e) => {
    if (!e.target.matches('.cuti-row-check')) return;
    const id = Number(e.target.value);
    if (e.target.checked) state.selected.add(id); else state.selected.delete(id);
    updateBulkBar();
  });
  $('cuti-table-body').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cuti-edit]');
    if (btn) openModal(Number(btn.dataset.cutiEdit));
  });
  $('cuti-bulk-eligible').addEventListener('click', () => bulkUpdate(true));
  $('cuti-bulk-not-eligible').addEventListener('click', () => bulkUpdate(false));

  $('cuti-btn-export').addEventListener('click', exportExcel);
  $('cuti-form-adjustment').addEventListener('submit', submitAdjustment);
  $('cuti-form-holiday').addEventListener('submit', submitHoliday);
  $('cuti-adj-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del-adj]');
    if (btn) deleteAdjustment(Number(btn.dataset.delAdj));
  });
  $('cuti-hol-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del-hol]');
    if (btn) deleteHoliday(Number(btn.dataset.delHol));
  });

  $('cuti-modal-close').addEventListener('click', closeModal);
  $('cuti-modal').addEventListener('click', (e) => { if (e.target.id === 'cuti-modal') closeModal(); });
  $('cuti-modal-form').addEventListener('submit', submitModal);

  state.initialized = true;
}

export async function loadLeavePanel() {
  try {
    if (!state.initialized) await init();
    switchTab(state.tab);
  } catch (err) {
    $('cuti-table-body').innerHTML = `<tr><td colspan="10" class="p-6 text-center text-rose-500">${escapeHtml(err.message)}</td></tr>`;
  }
}

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.cuti-tab').forEach((b) => b.classList.toggle('active', b.dataset.cutiTab === tab));
  document.querySelectorAll('.cuti-tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `cuti-tab-${tab}`));
  refreshCurrentTab();
}

function refreshCurrentTab() {
  if (state.tab === 'jatah') loadEmployees();
  if (state.tab === 'penyesuaian') loadAdjustments();
  if (state.tab === 'libur') loadHolidays();
}

/* ------------------------------------------------------------------ */
/* Tab: Jatah Karyawan                                                 */
/* ------------------------------------------------------------------ */

async function loadEmployees() {
  const body = $('cuti-table-body');
  try {
    const params = {
      year: state.year,
      eligibility: $('cuti-filter-eligibility').value
    };
    if ($('cuti-filter-division').value) params.division_id = $('cuti-filter-division').value;
    if ($('cuti-filter-name').value.trim()) params.q = $('cuti-filter-name').value.trim();
    const { employees } = await apiGet('/leave/summary', params);
    state.employees = employees;
    const visible = new Set(employees.map((e) => e.user_id));
    state.selected = new Set([...state.selected].filter((id) => visible.has(id)));
    renderEmployees();
  } catch (err) {
    body.innerHTML = `<tr><td colspan="10" class="p-6 text-center text-rose-500">${escapeHtml(err.message)}</td></tr>`;
  }
}

function renderEmployees() {
  const body = $('cuti-table-body');
  if (!state.employees.length) {
    body.innerHTML = '<tr><td colspan="10" class="p-6 text-center text-slate-400">Tidak ada karyawan aktif yang cocok dengan filter.</td></tr>';
    updateBulkBar();
    return;
  }
  body.innerHTML = state.employees.map((e) => {
    const statusBadge = e.is_eligible
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">Berhak</span>'
      : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-700 dark:text-slate-300 dark:border-slate-600">Belum Berhak</span>';
    const inherited = e.configured && e.entitlement_inherited
      ? `<span class="block text-[10px] text-slate-400 mt-0.5">mengikuti ${e.entitlement_source_year}</span>`
      : (!e.configured ? '<span class="block text-[10px] text-slate-400 mt-0.5">belum diatur</span>' : '');
    const dash = '<span class="text-slate-300 dark:text-slate-600">-</span>';
    const num = (v, cls = '') => (e.is_eligible ? `<span class="${cls}">${v}</span>` : dash);
    const sisaCls = e.remaining_days < 0 ? 'font-extrabold text-rose-600' : 'font-extrabold text-brand-600 dark:text-brand-300';
    return `
      <tr class="hover:bg-slate-50/70 dark:hover:bg-slate-900/30">
        <td class="p-3 text-center"><input type="checkbox" class="cuti-row-check w-4 h-4 accent-brand-600 cursor-pointer" value="${e.user_id}" ${state.selected.has(e.user_id) ? 'checked' : ''} aria-label="Pilih ${escapeHtml(e.full_name)}"></td>
        <td class="p-3">
          <p class="font-bold text-slate-800 dark:text-white">${escapeHtml(e.full_name)}</p>
          <p class="text-[10px] text-slate-500 dark:text-slate-400">${escapeHtml(e.division_name || 'Tanpa divisi')}${e.position_name ? ` • ${escapeHtml(e.position_name)}` : ''}</p>
        </td>
        <td class="p-3">${statusBadge}${inherited}</td>
        <td class="p-3 text-center">${num(e.quota_days)}</td>
        <td class="p-3 text-center">${num(e.adjustment_days ? signed(e.adjustment_days) : '0')}</td>
        <td class="p-3 text-center">${num(e.used_days)}</td>
        <td class="p-3 text-center">${num(e.pending_days, e.pending_days ? 'text-amber-600 font-bold' : '')}</td>
        <td class="p-3 text-center">${num(e.cuti_bersama_days)}</td>
        <td class="p-3 text-center">${num(e.remaining_days, sisaCls)}</td>
        <td class="p-3 text-right">
          <button type="button" data-cuti-edit="${e.user_id}" class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-[11px] cursor-pointer">Kelola</button>
        </td>
      </tr>`;
  }).join('');
  updateBulkBar();
}

function updateBulkBar() {
  const n = state.selected.size;
  $('cuti-bulk-bar').classList.toggle('hidden', n === 0);
  $('cuti-bulk-count').textContent = `${n} karyawan dipilih`;
  const all = $('cuti-check-all');
  all.checked = n > 0 && n === state.employees.length;
  all.indeterminate = n > 0 && n < state.employees.length;
}

async function bulkUpdate(isEligible) {
  const ids = [...state.selected];
  if (!ids.length) return;
  const quota = Number($('cuti-bulk-quota').value || 12);
  const label = isEligible ? `BERHAK cuti (${quota} hari/tahun)` : 'BELUM BERHAK cuti';
  if (!confirm(`Jadikan ${ids.length} karyawan ${label} mulai tahun ${state.year}?\nPengaturan ini berlanjut ke tahun berikutnya sampai diubah.`)) return;
  try {
    const res = await apiPost('/leave/entitlements/bulk', { year: state.year, user_ids: ids, is_eligible: isEligible, quota_days: quota });
    toast(res.message);
    state.selected.clear();
    loadEmployees();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Modal Kelola                                                         */
/* ------------------------------------------------------------------ */

async function openModal(userId) {
  state.modalUserId = userId;
  const emp = state.employees.find((e) => e.user_id === userId);
  $('cuti-modal-title').textContent = emp ? emp.full_name : 'Kelola Cuti';
  $('cuti-modal-subtitle').textContent = emp ? (emp.division_name || 'Tanpa divisi') : '';
  $('cuti-modal-year').textContent = state.year;
  $('cuti-modal-eligible').checked = emp ? emp.is_eligible : false;
  $('cuti-modal-quota').value = emp ? emp.quota_days : 12;
  $('cuti-modal-join').value = emp && emp.join_date ? String(emp.join_date).slice(0, 10) : '';
  $('cuti-modal-note').value = emp && emp.entitlement_note ? emp.entitlement_note : '';
  $('cuti-modal-hint').textContent = `Disimpan untuk tahun ${state.year} dan otomatis berlaku untuk tahun-tahun berikutnya sampai diubah.`;
  $('cuti-modal-history').innerHTML = '<p class="text-slate-400">Memuat...</p>';
  $('cuti-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  try {
    const { summary: s } = await apiGet(`/leave/employees/${userId}`, { year: state.year });
    renderModalHistory(s);
  } catch (err) {
    $('cuti-modal-history').innerHTML = `<p class="text-rose-500">${escapeHtml(err.message)}</p>`;
  }
}

function renderModalHistory(s) {
  const STATUS = { approved: 'Disetujui', rejected: 'Ditolak', under_review: 'Ditinjau', pending: 'Menunggu' };
  const row = (left, right, sub = '') => `
    <div class="flex items-start justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700">
      <div class="min-w-0"><p class="font-bold text-slate-800 dark:text-white">${left}</p>${sub ? `<p class="text-[11px] text-slate-500 dark:text-slate-400 break-words">${sub}</p>` : ''}</div>
      <span class="text-[11px] font-bold shrink-0 text-slate-600 dark:text-slate-300">${right}</span>
    </div>`;

  const summary = s.is_eligible
    ? `<div class="grid grid-cols-3 gap-2 mb-2 text-center">
        <div class="p-2 rounded-xl bg-brand-50 dark:bg-brand-950/40"><p class="text-[10px] text-slate-500">Sisa</p><p class="text-base font-extrabold ${s.remaining_days < 0 ? 'text-rose-600' : 'text-brand-600 dark:text-brand-300'}">${s.remaining_days}</p></div>
        <div class="p-2 rounded-xl bg-slate-50 dark:bg-slate-900/50"><p class="text-[10px] text-slate-500">Terpakai</p><p class="text-base font-extrabold text-slate-800 dark:text-white">${s.used_days + s.cuti_bersama_days}</p></div>
        <div class="p-2 rounded-xl bg-slate-50 dark:bg-slate-900/50"><p class="text-[10px] text-slate-500">Menunggu</p><p class="text-base font-extrabold text-amber-600">${s.pending_days}</p></div>
      </div>`
    : '<p class="text-slate-500 dark:text-slate-400 mb-2">Karyawan ini belum berhak cuti pada tahun ini.</p>';

  const items = [
    ...s.submissions.map((x) => ({ k: x.start_date, html: row(`${fmtDate(x.start_date)}${x.end_date !== x.start_date ? ` – ${fmtDate(x.end_date)}` : ''}`, STATUS[x.status] || escapeHtml(x.status), `Cuti • ${x.days} hari kerja • ${escapeHtml(x.reason || '')}`) })),
    ...s.cuti_bersama.map((c) => ({ k: c.date, html: row(fmtDate(c.date), 'Cuti Bersama', escapeHtml(c.name)) })),
    ...s.adjustments.map((a) => ({ k: String(a.created_at).slice(0, 10), html: row('Penyesuaian', `${signed(a.days)} hari`, escapeHtml(a.reason)) }))
  ].sort((a, b) => b.k.localeCompare(a.k));

  $('cuti-modal-history').innerHTML = summary + (items.length
    ? items.map((i) => i.html).join('')
    : '<p class="text-slate-400">Belum ada riwayat cuti pada tahun ini.</p>');
}

function closeModal() {
  $('cuti-modal').classList.add('hidden');
  document.body.style.overflow = '';
  state.modalUserId = null;
}

async function submitModal(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const res = await apiPut(`/leave/entitlements/${state.modalUserId}`, {
      year: state.year,
      is_eligible: $('cuti-modal-eligible').checked,
      quota_days: Number($('cuti-modal-quota').value),
      join_date: $('cuti-modal-join').value || null,
      note: $('cuti-modal-note').value
    });
    toast(res.message);
    closeModal();
    loadEmployees();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------------ */
/* Tab: Penyesuaian & Saldo Awal                                       */
/* ------------------------------------------------------------------ */

async function loadAdjustments() {
  $('cuti-adj-year-label').textContent = state.year;
  const list = $('cuti-adj-list');
  list.innerHTML = '<p class="text-slate-400">Memuat...</p>';
  try {
    const [{ employees }, { adjustments }] = await Promise.all([
      apiGet('/leave/summary', { year: state.year }),
      apiGet('/leave/adjustments', { year: state.year })
    ]);
    const sel = $('cuti-adj-user');
    const prev = sel.value;
    sel.innerHTML = '<option value="">Pilih karyawan...</option>' + employees.map((e) =>
      `<option value="${e.user_id}">${escapeHtml(e.full_name)}${e.division_name ? ` (${escapeHtml(e.division_name)})` : ''}${e.is_eligible ? '' : ' – belum berhak'}</option>`
    ).join('');
    if (prev) sel.value = prev;

    list.innerHTML = adjustments.length ? adjustments.map((a) => `
      <div class="flex items-start justify-between gap-3 p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700">
        <div class="min-w-0">
          <p class="font-bold text-slate-800 dark:text-white">${escapeHtml(a.full_name)} <span class="${a.days < 0 ? 'text-rose-600' : 'text-emerald-600'}">${signed(a.days)} hari</span></p>
          <p class="text-[11px] text-slate-500 dark:text-slate-400 break-words">${escapeHtml(a.reason)}</p>
          <p class="text-[10px] text-slate-400 mt-0.5">${fmtDate(a.created_at)}${a.created_by_name ? ` • oleh ${escapeHtml(a.created_by_name)}` : ''}</p>
        </div>
        <button type="button" data-del-adj="${a.id}" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-600 font-bold text-[11px] cursor-pointer">Hapus</button>
      </div>`).join('') : '<p class="text-slate-400">Belum ada penyesuaian pada tahun ini.</p>';
  } catch (err) {
    list.innerHTML = `<p class="text-rose-500">${escapeHtml(err.message)}</p>`;
  }
}

async function submitAdjustment(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const res = await apiPost('/leave/adjustments', {
      year: state.year,
      user_id: Number($('cuti-adj-user').value),
      days: Number($('cuti-adj-days').value),
      reason: $('cuti-adj-reason').value
    });
    toast(res.message);
    $('cuti-adj-days').value = '';
    $('cuti-adj-reason').value = '';
    loadAdjustments();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function deleteAdjustment(id) {
  if (!confirm('Hapus penyesuaian ini? Sisa cuti karyawan akan dihitung ulang.')) return;
  try {
    const res = await apiDelete(`/leave/adjustments/${id}`);
    toast(res.message);
    loadAdjustments();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Tab: Kalender Libur                                                 */
/* ------------------------------------------------------------------ */

async function loadHolidays() {
  $('cuti-hol-year-label').textContent = state.year;
  const dateInput = $('cuti-hol-date');
  dateInput.min = `${state.year}-01-01`;
  dateInput.max = `${state.year}-12-31`;
  const list = $('cuti-hol-list');
  list.innerHTML = '<p class="text-slate-400">Memuat...</p>';
  try {
    const { holidays } = await apiGet('/leave/holidays', { year: state.year });
    list.innerHTML = holidays.length ? holidays.map((h) => {
      const weekday = new Date(`${String(h.holiday_date).slice(0, 10)}T00:00:00Z`).toLocaleDateString('id-ID', { weekday: 'long', timeZone: 'UTC' });
      const badge = h.type === 'cuti_bersama'
        ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800">Cuti Bersama</span>'
        : '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800">Tanggal Merah</span>';
      return `
      <div class="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/50 border border-slate-100 dark:border-slate-700">
        <div class="min-w-0">
          <p class="font-bold text-slate-800 dark:text-white">${weekday}, ${fmtDate(h.holiday_date)} ${badge}</p>
          <p class="text-[11px] text-slate-500 dark:text-slate-400 break-words">${escapeHtml(h.name)}</p>
        </div>
        <button type="button" data-del-hol="${h.id}" class="shrink-0 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-600 font-bold text-[11px] cursor-pointer">Hapus</button>
      </div>`;
    }).join('') : '<p class="text-slate-400">Belum ada tanggal libur pada tahun ini. Tambahkan tanggal merah & cuti bersama sesuai SKB pemerintah.</p>';
  } catch (err) {
    list.innerHTML = `<p class="text-rose-500">${escapeHtml(err.message)}</p>`;
  }
}

async function submitHoliday(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const res = await apiPost('/leave/holidays', {
      holiday_date: $('cuti-hol-date').value,
      type: $('cuti-hol-type').value,
      name: $('cuti-hol-name').value
    });
    toast(res.message);
    $('cuti-hol-date').value = '';
    $('cuti-hol-name').value = '';
    loadHolidays();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function deleteHoliday(id) {
  if (!confirm('Hapus tanggal libur ini? Hari cuti karyawan yang terkait akan dihitung ulang.')) return;
  try {
    const res = await apiDelete(`/leave/holidays/${id}`);
    toast(res.message);
    loadHolidays();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Ekspor                                                              */
/* ------------------------------------------------------------------ */

async function exportExcel() {
  const btn = $('cuti-btn-export');
  btn.disabled = true;
  try {
    const params = { year: state.year };
    if ($('cuti-filter-division').value) params.division_id = $('cuti-filter-division').value;
    await apiDownload('/leave/export', params, `Data_Cuti_Karyawan_${state.year}.xlsx`);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}
