// public/js/leaveInfo.js
// Blok info jatah cuti pada kartu persetujuan pengajuan cuti (Admin Manager & Super Admin).
// Script biasa (bukan module) agar bisa dipakai admin.js maupun superadmin.js lewat window.renderLeaveInfo.
(function () {
  function renderLeaveInfo(info) {
    if (!info || !info.applicable) return '';

    var badges = [];
    if (!info.is_eligible) {
      badges.push('<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200">Belum Berhak Cuti</span>');
    } else if (info.exceeds) {
      badges.push('<span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">Melebihi Jatah</span>');
    }

    var lines = info.years.map(function (y) {
      var prefix = info.years.length > 1 ? '<strong>' + y.year + ':</strong> ' : '';
      if (!y.is_eligible) {
        return '<p>' + prefix + y.days + ' hari kerja • karyawan <strong>belum berhak</strong> cuti tahun ' + y.year + '.</p>';
      }
      var afterCls = y.remaining_after < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400';
      return '<p>' + prefix + 'Memotong <strong>' + y.days + ' hari kerja</strong> • Sisa jatah ' + y.year + ': <strong>' + y.remaining_before +
        '</strong> → <strong class="' + afterCls + '">' + y.remaining_after + ' hari</strong>' +
        (y.pending_days ? ' <span class="text-slate-500 dark:text-slate-400">(' + y.pending_days + ' hari lain masih menunggu)</span>' : '') + '</p>';
    }).join('');

    var tone = !info.is_eligible
      ? 'bg-slate-50 border-slate-200 dark:bg-slate-800/60 dark:border-slate-700'
      : info.exceeds
        ? 'bg-rose-50/80 border-rose-200 dark:bg-rose-950/30 dark:border-rose-900/50'
        : 'bg-emerald-50/80 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-900/50';

    return '<div class="mt-1.5 p-2.5 rounded-xl border text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 space-y-0.5 ' + tone + '">' +
      '<div class="flex flex-wrap items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100"><span>Jatah Cuti Tahunan</span>' + badges.join('') + '</div>' +
      lines + '</div>';
  }

  window.renderLeaveInfo = renderLeaveInfo;
})();
