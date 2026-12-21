// ============================================================================
// PUP PQ-Scheduler — Dedicated Security Operations, Incident Response & BCDR UI
// Phases 5, 6 & 7 (Database Backup & Recovery + Security Operations Console)
// Loaded immediately after JS/app.common.js on all Frontend pages.
// ============================================================================

window._loadedBackupSnapshot = null;

function openDatabaseBackupModal() {
    if (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) {
        showBanner('Only the Academic Head can manage database backups and restoration.', 'error');
        return;
    }
    window._loadedBackupSnapshot = null;

    openModal({
        title: 'Business Continuity, Backup & Recovery (Firestore)',
        body: `
            <div class="space-y-4 text-xs text-slate-700">
                <div class="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <button type="button" onclick="closeModal(); setTimeout(openAccountSettingsMenuModal, 150)" class="flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-xl shadow-xs transition">
                        <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i> Return to Settings
                    </button>
                    <div class="flex flex-wrap items-center gap-1.5">
                        <span class="inline-flex items-center gap-1 text-[10px] font-bold text-slate-700 bg-white border border-slate-200 px-2.5 py-1 rounded-full">RTO &le; 2h · RPO &le; 24h</span>
                        <span class="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                            <i data-lucide="shield-check" class="w-3.5 h-3.5"></i> SHA-256 Verified
                        </span>
                    </div>
                </div>

                <!-- Live BCDR Readiness Telemetry -->
                <div id="bcdr-status-bar" class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div class="rounded-xl border border-slate-200 bg-white p-3">
                        <p class="text-[10px] uppercase font-bold text-slate-400">Last Verified Backup (RPO &le; 24h)</p>
                        <p id="bcdr-last-backup" class="text-xs font-bold text-slate-800 mt-1">Checking...</p>
                    </div>
                    <div class="rounded-xl border border-slate-200 bg-white p-3">
                        <p class="text-[10px] uppercase font-bold text-slate-400">Last Restoration Drill (30-Day Cycle)</p>
                        <p id="bcdr-last-drill" class="text-xs font-bold text-slate-800 mt-1">Checking...</p>
                    </div>
                </div>

                <!-- 1. Export Backup & Offline Spreadsheet Continuity Kit -->
                <div class="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
                    <div>
                        <h4 class="text-sm font-bold text-slate-900">1. Off-Site Backup &amp; Offline Contingency Kit</h4>
                        <p class="text-[11px] text-slate-500 mt-0.5">Store copies separately from primary Firebase production data. Download the <strong>Offline Continuity Kit (.XLSX)</strong> before enrollment so scheduling can continue in Excel if Render or Firebase becomes temporarily unavailable.</p>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button id="btn-download-db-backup" type="button" onclick="downloadVerifiedDatabaseBackup()" class="w-full py-2.5 px-3 rounded-xl bg-[#7f0000] hover:bg-[#660000] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition">
                            <i data-lucide="download" class="w-4 h-4"></i> Backup Snapshot (.JSON)
                        </button>
                        <button id="btn-download-offline-kit" type="button" onclick="downloadOfflineContinuityKit()" class="w-full py-2.5 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition">
                            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i> Offline Continuity Kit (.XLSX)
                        </button>
                    </div>
                </div>

                <!-- 2. Test Restoration (Non-Destructive Drill) -->
                <div class="rounded-2xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                    <div>
                        <h4 class="text-sm font-bold text-slate-900">2. Verify Backup &amp; Periodic Restoration Drill</h4>
                        <p class="text-[11px] text-slate-600 mt-0.5">Load a saved backup file to validate its SHA-256 checksum, compare document counts against live Firestore, and execute a <strong>safe non-destructive round-trip restore test</strong> in an isolated verification namespace.</p>
                    </div>
                    <input id="db-backup-file-input" type="file" accept=".json,application/json" onchange="handleBackupFileSelectForDrill(this)" class="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-blue-700 file:text-white hover:file:bg-blue-800 cursor-pointer" />
                    <div id="db-backup-selected-info" class="hidden text-[11px] font-semibold text-blue-900 bg-white border border-blue-200 rounded-xl p-2.5"></div>
                    <button id="btn-run-restore-drill" type="button" onclick="runDatabaseRestoreDrill()" disabled class="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center justify-center gap-2 transition">
                        <i data-lucide="check-circle-2" class="w-4 h-4"></i> Test Backup Restoration (Safe Drill)
                    </button>
                    <div id="db-restore-drill-report" class="hidden rounded-xl border p-3 text-[11px] space-y-2"></div>
                </div>

                <!-- 3. Selective Accidental-Deletion & Disaster Recovery -->
                <div class="rounded-2xl border border-red-200 bg-red-50/50 p-4 space-y-2.5">
                    <div>
                        <h4 class="text-sm font-bold text-red-950">3. Accidental Deletion &amp; Disaster Recovery</h4>
                        <p class="text-[11px] text-red-900/80 mt-0.5">Select specific affected collections (e.g., only <code>loads</code> or <code>faculty</code>) or restore all core academic data from the verified backup above. User accounts and immutable audit logs are always preserved.</p>
                    </div>
                    <div class="flex flex-wrap gap-2 bg-white/90 border border-red-100 rounded-xl p-2.5">
                        ${['faculty', 'rooms', 'programs', 'loads', 'school_years', 'settings', 'request_history'].map(col => `
                            <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
                                <input type="checkbox" class="db-restore-col-checkbox accent-[#7f0000]" value="${col}" checked />
                                <span>${col}</span>
                            </label>
                        `).join('')}
                    </div>
                    <div class="flex flex-col sm:flex-row gap-2">
                        <input id="db-restore-confirm-input" type="text" placeholder='Type RESTORE to confirm' class="flex-1 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-red-400" />
                        <button id="btn-execute-db-restore" type="button" onclick="executeConfirmedDatabaseRestore()" disabled class="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition whitespace-nowrap">
                            Restore Selected
                        </button>
                    </div>
                </div>
            </div>
        `,
        submitLabel: null,
        cancelLabel: 'Close'
    });

    refreshBcdrStatusBanner();
}
window.openDatabaseBackupModal = openDatabaseBackupModal;

async function refreshBcdrStatusBanner() {
    try {
        const res = await apiFetch('/api/database/bcdr-status');
        const st = res?.status || {};
        const backupEl = document.getElementById('bcdr-last-backup');
        const drillEl = document.getElementById('bcdr-last-drill');
        if (backupEl) {
            if (st.lastBackupAt) {
                const badge = st.rpoCompliant
                    ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px]">RPO OK</span>'
                    : '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">Backup Due</span>';
                backupEl.innerHTML = `${escapeHtml(new Date(st.lastBackupAt).toLocaleString())}${badge}`;
            } else {
                backupEl.innerHTML = '<span class="text-amber-700">No backup recorded yet — click Backup Snapshot</span>';
            }
        }
        if (drillEl) {
            if (st.lastDrillAt) {
                const badge = st.drillCompliant
                    ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px]">PASSED</span>'
                    : '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">Drill Due</span>';
                drillEl.innerHTML = `${escapeHtml(new Date(st.lastDrillAt).toLocaleString())}${badge}`;
            } else {
                drillEl.innerHTML = '<span class="text-amber-700">No restore drill recorded yet</span>';
            }
        }
    } catch (_) { }
}
window.refreshBcdrStatusBanner = refreshBcdrStatusBanner;

async function downloadVerifiedDatabaseBackup() {
    const btn = document.getElementById('btn-download-db-backup');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Generating SHA-256 verified backup...';
    }
    try {
        const headers = {};
        try {
            const raw = sessionStorage.getItem('loggedInUser');
            const token = raw ? JSON.parse(raw)?.token : null;
            if (token) headers['Authorization'] = `Bearer ${token}`;
        } catch (_) { }

        const res = await fetch('/api/database/backup', { headers, cache: 'no-store' });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || `HTTP ${res.status}`);
        }
        const disp = res.headers.get('Content-Disposition') || '';
        const match = disp.match(/filename="?([^"]+)"?/i);
        const filename = match ? match[1] : `pup-pq-backup-${new Date().toISOString().slice(0, 10)}.json`;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        showBanner(`Database backup "${filename}" downloaded and logged in Audit Trail.`, 'success');
        refreshBcdrStatusBanner();
    } catch (err) {
        console.error('Database backup download failed:', err);
        showBanner(err?.message || 'Failed to download database backup.', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i data-lucide="download" class="w-4 h-4"></i> Backup Snapshot (.JSON)';
            if (window.lucide) window.lucide.createIcons();
        }
    }
}
window.downloadVerifiedDatabaseBackup = downloadVerifiedDatabaseBackup;

async function downloadOfflineContinuityKit() {
    const btn = document.getElementById('btn-download-offline-kit');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Building Offline Excel Kit...';
    }
    try {
        const headers = {};
        try {
            const raw = sessionStorage.getItem('loggedInUser');
            const token = raw ? JSON.parse(raw)?.token : null;
            if (token) headers['Authorization'] = `Bearer ${token}`;
        } catch (_) { }

        const res = await fetch('/api/database/offline-kit', { headers, cache: 'no-store' });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || `HTTP ${res.status}`);
        }
        const disp = res.headers.get('Content-Disposition') || '';
        const match = disp.match(/filename="?([^"]+)"?/i);
        const filename = match ? match[1] : `PUP_PQ_Offline_Continuity_Kit_${new Date().toISOString().slice(0, 10)}.xlsx`;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        showBanner(`Offline Scheduling Continuity Kit "${filename}" downloaded.`, 'success');
    } catch (err) {
        console.error('Offline continuity kit download failed:', err);
        showBanner(err?.message || 'Failed to generate Offline Continuity Kit.', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i data-lucide="file-spreadsheet" class="w-4 h-4"></i> Offline Continuity Kit (.XLSX)';
            if (window.lucide) window.lucide.createIcons();
        }
    }
}
window.downloadOfflineContinuityKit = downloadOfflineContinuityKit;

function handleBackupFileSelectForDrill(inputEl) {
    const file = inputEl?.files?.[0];
    const infoEl = document.getElementById('db-backup-selected-info');
    const drillBtn = document.getElementById('btn-run-restore-drill');
    const restoreBtn = document.getElementById('btn-execute-db-restore');
    const reportEl = document.getElementById('db-restore-drill-report');
    window._loadedBackupSnapshot = null;
    if (reportEl) reportEl.classList.add('hidden');
    if (restoreBtn) restoreBtn.disabled = true;

    if (!file) {
        if (infoEl) infoEl.classList.add('hidden');
        if (drillBtn) drillBtn.disabled = true;
        return;
    }

    const reader = new FileReader();
    reader.onload = () => {
        try {
            const parsed = JSON.parse(String(reader.result || ''));
            if (parsed.format !== 'pup-pq-firestore-backup' || !parsed.collections) {
                throw new Error('Selected file is not a valid PUP PQ-Scheduler Firestore backup.');
            }
            window._loadedBackupSnapshot = parsed;
            if (infoEl) {
                infoEl.textContent = `Loaded "${file.name}" — Created: ${parsed.createdAt || 'Unknown'} · Docs: ${parsed.totalDocuments ?? 'N/A'} · SHA-256: ${String(parsed.checksumSha256 || '').slice(0, 16)}...`;
                infoEl.classList.remove('hidden');
            }
            if (drillBtn) drillBtn.disabled = false;
        } catch (err) {
            window._loadedBackupSnapshot = null;
            if (infoEl) {
                infoEl.textContent = `Invalid backup file: ${err.message}`;
                infoEl.classList.remove('hidden');
            }
            if (drillBtn) drillBtn.disabled = true;
        }
    };
    reader.readAsText(file);
}
window.handleBackupFileSelectForDrill = handleBackupFileSelectForDrill;

async function runDatabaseRestoreDrill() {
    if (!window._loadedBackupSnapshot) {
        showBanner('Please select a backup JSON file first.', 'error');
        return;
    }
    const drillBtn = document.getElementById('btn-run-restore-drill');
    const restoreBtn = document.getElementById('btn-execute-db-restore');
    const reportEl = document.getElementById('db-restore-drill-report');
    if (drillBtn) {
        drillBtn.disabled = true;
        drillBtn.textContent = 'Running SHA-256 & Firestore round-trip drill...';
    }
    try {
        const result = await apiFetch('/api/database/verify-backup', {
            method: 'POST',
            body: JSON.stringify({ snapshot: window._loadedBackupSnapshot })
        });
        if (!result || !result.success) {
            throw new Error(result?.error || 'Backup verification failed.');
        }

        const rowsHtml = Object.entries(result.comparison || {}).map(([col, pair]) => `
            <tr class="border-t border-emerald-200/70">
                <td class="py-1 pr-2 font-semibold text-slate-800">${escapeHtml(col)}</td>
                <td class="py-1 px-2 text-right font-mono">${Number(pair.backup || 0)}</td>
                <td class="py-1 pl-2 text-right font-mono">${Number(pair.live || 0)}</td>
            </tr>
        `).join('');

        if (reportEl) {
            reportEl.className = 'rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-[11px] text-emerald-950 space-y-2';
            reportEl.innerHTML = `
                <div class="font-bold text-emerald-900">RESTORATION DRILL PASSED (${escapeHtml(result.drillId || '')})</div>
                <div>SHA-256 Checksum Verified: <code class="font-mono text-[10px] bg-white px-1.5 py-0.5 rounded border border-emerald-200">${escapeHtml(String(result.checksumSha256 || '').slice(0, 24))}...</code></div>
                <div>Round-trip Firestore test verified <strong>${Number(result.verifiedSamples || 0)}</strong> representative record(s) and cleaned up temporary test data.</div>
                <table class="w-full text-[11px] mt-1">
                    <thead>
                        <tr class="text-[10px] uppercase text-emerald-800">
                            <th class="text-left pb-1">Collection</th>
                            <th class="text-right pb-1 px-2">Backup</th>
                            <th class="text-right pb-1 pl-2">Live DB</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            `;
            reportEl.classList.remove('hidden');
        }
        if (restoreBtn) restoreBtn.disabled = false;
        refreshBcdrStatusBanner();
        showBanner('Database restoration drill PASSED and logged to Audit Trail.', 'success');
    } catch (err) {
        if (reportEl) {
            reportEl.className = 'rounded-xl border border-red-300 bg-red-50 p-3 text-[11px] text-red-900';
            reportEl.textContent = `Restoration drill FAILED: ${err?.message || 'Verification error'}`;
            reportEl.classList.remove('hidden');
        }
        if (restoreBtn) restoreBtn.disabled = true;
        showBanner(err?.message || 'Restoration drill failed.', 'error');
    } finally {
        if (drillBtn) {
            drillBtn.disabled = false;
            drillBtn.innerHTML = '<i data-lucide="check-circle-2" class="w-4 h-4"></i> Test Backup Restoration (Safe Drill)';
            if (window.lucide) window.lucide.createIcons();
        }
    }
}
window.runDatabaseRestoreDrill = runDatabaseRestoreDrill;

async function executeConfirmedDatabaseRestore() {
    if (!window._loadedBackupSnapshot) {
        showBanner('Load and verify a backup snapshot before restoring.', 'error');
        return;
    }
    const confirmInput = document.getElementById('db-restore-confirm-input');
    const confirmText = String(confirmInput?.value || '').trim().toUpperCase();
    if (confirmText !== 'RESTORE') {
        showBanner('Please type RESTORE in the confirmation field first.', 'error');
        return;
    }
    const selectedCols = Array.from(document.querySelectorAll('.db-restore-col-checkbox:checked')).map(el => el.value);
    if (selectedCols.length === 0) {
        showBanner('Select at least one collection to restore.', 'error');
        return;
    }
    if (!confirm(`Restore selected academic collections [${selectedCols.join(', ')}] from this verified backup?`)) {
        return;
    }

    const restoreBtn = document.getElementById('btn-execute-db-restore');
    if (restoreBtn) {
        restoreBtn.disabled = true;
        restoreBtn.textContent = 'Restoring...';
    }
    try {
        const result = await apiFetch('/api/database/restore', {
            method: 'POST',
            body: JSON.stringify({
                snapshot: window._loadedBackupSnapshot,
                confirmText: 'RESTORE',
                collections: selectedCols
            })
        });
        if (!result || !result.success) {
            throw new Error(result?.error || 'Database restore failed.');
        }
        if (typeof loadSavedState === 'function') {
            await loadSavedState();
        }
        showBanner(`Database restored successfully (${result.restoredDocs} documents across ${selectedCols.join(', ')}). Reloading...`, 'success');
        setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
        showBanner(err?.message || 'Failed to restore database.', 'error');
        if (restoreBtn) {
            restoreBtn.disabled = false;
            restoreBtn.textContent = 'Restore Selected';
        }
    }
}
window.executeConfirmedDatabaseRestore = executeConfirmedDatabaseRestore;

// ============================================================================
// PHASE 6: SECURITY OPERATIONS & INCIDENT RESPONSE CONSOLE
// ============================================================================
window._secOpsState = {
    activeTab: 'alerts',
    overview: null
};

function openSecurityOpsModal(initialTab = 'alerts') {
    if (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) {
        showBanner('Security Operations & Incident Response is restricted to the Academic Head.', 'error');
        return;
    }
    window._secOpsState.activeTab = initialTab;

    openModal({
        title: 'Security Operations & Incident Response',
        body: `
            <div class="space-y-4 text-xs text-slate-700">
                <div class="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <button type="button" onclick="closeModal(); setTimeout(openAccountSettingsMenuModal, 150)" class="flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-xl shadow-xs transition">
                        <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i> Return to Settings
                    </button>
                    <div class="flex flex-wrap items-center gap-2">
                        <button type="button" onclick="refreshSecurityOpsOverview()" class="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950 bg-white hover:bg-slate-100 border border-slate-200 px-2.5 py-1.5 rounded-xl transition">
                            <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i> Refresh
                        </button>
                        <button type="button" onclick="closeModal(); setTimeout(openAuditTrailModal, 150)" class="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950 bg-white hover:bg-slate-100 border border-slate-200 px-2.5 py-1.5 rounded-xl transition">
                            <i data-lucide="clipboard-list" class="w-3.5 h-3.5"></i> Audit Trail
                        </button>
                        <button type="button" onclick="closeModal(); setTimeout(openDatabaseBackupModal, 150)" class="inline-flex items-center gap-1 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 px-3 py-1.5 rounded-xl transition">
                            <i data-lucide="database-backup" class="w-3.5 h-3.5"></i> Restore from Backup
                        </button>
                    </div>
                </div>

                <div id="secops-metrics-grid" class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div class="rounded-xl border border-slate-200 bg-white p-3">
                        <p class="text-[10px] uppercase font-bold text-slate-400">Failed Logins (24h)</p>
                        <p id="secops-kpi-failed" class="text-xl font-bold text-slate-900 mt-1">-</p>
                    </div>
                    <div class="rounded-xl border border-amber-200 bg-amber-50/50 p-3">
                        <p class="text-[10px] uppercase font-bold text-amber-700">Lockouts / Denied (24h)</p>
                        <p id="secops-kpi-blocked" class="text-xl font-bold text-amber-900 mt-1">-</p>
                    </div>
                    <div class="rounded-xl border border-red-200 bg-red-50/60 p-3">
                        <p class="text-[10px] uppercase font-bold text-red-700">Disabled Accounts</p>
                        <p id="secops-kpi-disabled" class="text-xl font-bold text-red-900 mt-1">-</p>
                    </div>
                    <div class="rounded-xl border border-blue-200 bg-blue-50/50 p-3">
                        <p class="text-[10px] uppercase font-bold text-blue-700">Open Incidents</p>
                        <p id="secops-kpi-incidents" class="text-xl font-bold text-blue-900 mt-1">-</p>
                    </div>
                </div>

                <div class="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2.5">
                    <button type="button" data-secops-tab="alerts" onclick="switchSecurityOpsTab('alerts')" class="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#7f0000] text-white transition">Suspicious Activity</button>
                    <button type="button" data-secops-tab="containment" onclick="switchSecurityOpsTab('containment')" class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition">Account Containment</button>
                    <button type="button" data-secops-tab="investigation" onclick="switchSecurityOpsTab('investigation')" class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition">Schedule &amp; Faculty Changes</button>
                    <button type="button" data-secops-tab="incidents" onclick="switchSecurityOpsTab('incidents')" class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition">Incident Register</button>
                </div>

                <div id="secops-tab-body" class="min-h-[260px]">
                    <div class="py-10 text-center text-slate-400">Loading security operations telemetry...</div>
                </div>
            </div>
        `,
        submitLabel: null,
        cancelLabel: 'Close'
    });

    refreshSecurityOpsOverview();
}
window.openSecurityOpsModal = openSecurityOpsModal;

function switchSecurityOpsTab(tab) {
    window._secOpsState.activeTab = tab;
    document.querySelectorAll('[data-secops-tab]').forEach(btn => {
        const active = btn.getAttribute('data-secops-tab') === tab;
        btn.className = active
            ? 'px-3 py-1.5 rounded-xl text-xs font-bold bg-[#7f0000] text-white transition'
            : 'px-3 py-1.5 rounded-xl text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 transition';
    });
    renderSecurityOpsTabContent();
}
window.switchSecurityOpsTab = switchSecurityOpsTab;

async function refreshSecurityOpsOverview() {
    try {
        const data = await apiFetch('/api/security/overview');
        window._secOpsState.overview = data;
        const m = data?.metrics || {};
        const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val); };
        setTxt('secops-kpi-failed', m.failedLogins24h ?? 0);
        setTxt('secops-kpi-blocked', (m.lockouts24h ?? 0) + (m.accessDenied24h ?? 0));
        setTxt('secops-kpi-disabled', m.disabledAccounts ?? 0);
        setTxt('secops-kpi-incidents', m.openIncidents ?? 0);
        switchSecurityOpsTab(window._secOpsState.activeTab || 'alerts');
    } catch (err) {
        const body = document.getElementById('secops-tab-body');
        if (body) body.innerHTML = `<div class="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800">Failed to load security telemetry: ${escapeHtml(err?.message || 'Unknown error')}</div>`;
    }
}
window.refreshSecurityOpsOverview = refreshSecurityOpsOverview;

function renderSecurityOpsTabContent() {
    const container = document.getElementById('secops-tab-body');
    const data = window._secOpsState.overview;
    if (!container || !data) return;

    const tab = window._secOpsState.activeTab || 'alerts';

    if (tab === 'alerts') {
        const alerts = data.suspiciousAlerts || [];
        if (alerts.length === 0) {
            container.innerHTML = `<div class="py-10 text-center rounded-2xl border border-emerald-200 bg-emerald-50/60 text-emerald-900 font-semibold">No suspicious authentication or access violations detected.</div>`;
            return;
        }
        container.innerHTML = `
            <div class="max-h-80 overflow-auto rounded-2xl border border-slate-200 bg-white">
                <table class="w-full text-left border-collapse text-[11px]">
                    <thead class="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-bold text-slate-500 sticky top-0">
                        <tr>
                            <th class="px-3 py-2">Time</th>
                            <th class="px-3 py-2">Action</th>
                            <th class="px-3 py-2">Actor / IP</th>
                            <th class="px-3 py-2">Details</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                        ${alerts.map(a => `
                            <tr class="hover:bg-slate-50">
                                <td class="px-3 py-2 whitespace-nowrap text-slate-500">${escapeHtml(new Date(a.timestamp).toLocaleString())}</td>
                                <td class="px-3 py-2"><span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800">${escapeHtml(a.action)}</span></td>
                                <td class="px-3 py-2"><div class="font-semibold text-slate-800">${escapeHtml(a.actor_username || 'anonymous')}</div><div class="text-[10px] text-slate-400 font-mono">${escapeHtml(a.ip_address || '')}</div></td>
                                <td class="px-3 py-2 text-slate-700">${escapeHtml(a.details || a.target || '')}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;
        return;
    }

    if (tab === 'containment') {
        const users = data.users || [];
        const currentUsername = String(getCurrentUserFromSession()?.username || '').toLowerCase();
        const isLocked = Boolean(data.metrics?.scheduleLocked);
        container.innerHTML = `
            <div class="space-y-3">
                <div class="rounded-2xl border ${isLocked ? 'border-red-300 bg-red-50' : 'border-amber-200 bg-amber-50/70'} p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <p class="font-bold text-slate-900">Emergency Schedule Freeze (${isLocked ? 'LOCKED' : 'UNLOCKED'})</p>
                        <p class="text-[11px] text-slate-600">Immediately block all non-Head schedule change requests while investigating an incident.</p>
                    </div>
                    <button type="button" onclick="toggleEmergencyScheduleFreeze(${!isLocked})" class="px-3.5 py-2 rounded-xl text-xs font-bold text-white ${isLocked ? 'bg-slate-700 hover:bg-slate-800' : 'bg-red-700 hover:bg-red-800'} transition">
                        ${isLocked ? 'Unlock Schedules' : 'Freeze Schedules Now'}
                    </button>
                </div>

                <div class="max-h-72 overflow-auto rounded-2xl border border-slate-200 bg-white">
                    <table class="w-full text-left border-collapse text-[11px]">
                        <thead class="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-bold text-slate-500 sticky top-0">
                            <tr>
                                <th class="px-3 py-2">Account</th>
                                <th class="px-3 py-2">Role</th>
                                <th class="px-3 py-2">Status</th>
                                <th class="px-3 py-2 text-right">Immediate Containment</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            ${users.map(u => {
                                const isSelf = String(u.username || '').toLowerCase() === currentUsername;
                                return `
                                <tr class="hover:bg-slate-50">
                                    <td class="px-3 py-2">
                                        <div class="font-bold text-slate-900">${escapeHtml(u.username)}</div>
                                        <div class="text-[10px] text-slate-500">${escapeHtml(u.display_name || '')} · Token v${Number(u.token_version || 1)}</div>
                                    </td>
                                    <td class="px-3 py-2 text-slate-700">${escapeHtml(u.role)}</td>
                                    <td class="px-3 py-2">
                                        ${u.disabled
                                            ? `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800">DISABLED</span>`
                                            : `<span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">ACTIVE</span>`
                                        }
                                    </td>
                                    <td class="px-3 py-2 text-right space-x-1.5 whitespace-nowrap">
                                        <button type="button" onclick="revokeUserSessionsAction('${escapeHtml(u.username)}')" class="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold text-[10px]">Revoke Sessions</button>
                                        ${isSelf
                                            ? `<span class="text-[10px] text-slate-400 italic">Current Session</span>`
                                            : (u.disabled
                                                ? `<button type="button" onclick="toggleAccountDisabledAction('${escapeHtml(u.username)}', false)" class="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[10px]">Re-enable</button>`
                                                : `<button type="button" onclick="toggleAccountDisabledAction('${escapeHtml(u.username)}', true)" class="px-2.5 py-1 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold text-[10px]">Disable Account</button>`
                                            )
                                        }
                                    </td>
                                </tr>`;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
        return;
    }

    if (tab === 'investigation') {
        const changes = data.recordChanges || [];
        if (changes.length === 0) {
            container.innerHTML = `<div class="py-10 text-center text-slate-400">No recent schedule or faculty record modifications logged yet.</div>`;
            return;
        }
        container.innerHTML = `
            <div class="space-y-2">
                <p class="text-[11px] text-slate-500">Chronological trail of academic schedule, faculty, room, subject, and backup recovery actions for unauthorized-change investigation:</p>
                <div class="max-h-72 overflow-auto rounded-2xl border border-slate-200 bg-white">
                    <table class="w-full text-left border-collapse text-[11px]">
                        <thead class="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-bold text-slate-500 sticky top-0">
                            <tr>
                                <th class="px-3 py-2">Timestamp</th>
                                <th class="px-3 py-2">Actor</th>
                                <th class="px-3 py-2">Action</th>
                                <th class="px-3 py-2">Target &amp; Modification Details</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            ${changes.map(c => `
                                <tr class="hover:bg-slate-50">
                                    <td class="px-3 py-2 whitespace-nowrap text-slate-500">${escapeHtml(new Date(c.timestamp).toLocaleString())}</td>
                                    <td class="px-3 py-2"><div class="font-semibold text-slate-800">${escapeHtml(c.actor_username)}</div><div class="text-[10px] text-slate-400">${escapeHtml(c.ip_address || '')}</div></td>
                                    <td class="px-3 py-2"><span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-800">${escapeHtml(c.action)}</span></td>
                                    <td class="px-3 py-2 text-slate-700"><div class="font-semibold text-slate-900">${escapeHtml(c.target || '')}</div><div>${escapeHtml(c.details || '')}</div></td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
        return;
    }

    const incidents = data.incidents || [];
    container.innerHTML = `
        <div class="space-y-4">
            <div class="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                <div class="flex items-center justify-between">
                    <h4 class="text-xs font-bold text-slate-900 uppercase tracking-wider">Document Security Incident &amp; Corrective Actions</h4>
                    <button type="button" onclick="exportSecurityIncidentsCsv()" class="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700">Export CSV</button>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input id="inc-title" type="text" placeholder="Incident title (e.g., Suspicious Aide login)" class="sm:col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none" />
                    <select id="inc-severity" class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold outline-none">
                        <option value="High">Severity: High</option>
                        <option value="Critical">Severity: Critical</option>
                        <option value="Medium">Severity: Medium</option>
                        <option value="Low">Severity: Low</option>
                    </select>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select id="inc-category" class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none">
                        <option>Unauthorized Access</option>
                        <option>Compromised Account</option>
                        <option>Brute-Force / Lockout</option>
                        <option>Unauthorized Schedule Modification</option>
                        <option>Unauthorized Faculty Record Change</option>
                        <option>Malicious File Upload</option>
                        <option>Data Privacy (RA 10173)</option>
                        <option>Backup / Recovery Event</option>
                        <option>Other</option>
                    </select>
                    <input id="inc-account" type="text" placeholder="Affected account (optional)" class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none" />
                    <input id="inc-records" type="text" placeholder="Affected schedules/faculty" class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none" />
                </div>
                <textarea id="inc-summary" rows="2" placeholder="Incident summary & investigation findings..." class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none"></textarea>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input id="inc-containment" type="text" placeholder="Containment taken (e.g., Disabled account, locked schedules)" class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none" />
                    <input id="inc-corrective" type="text" placeholder="Corrective action / backup restored ref" class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none" />
                </div>
                <button type="button" onclick="submitNewSecurityIncident()" class="w-full py-2 rounded-xl bg-[#7f0000] hover:bg-[#660000] text-white text-xs font-bold transition">Log Security Incident</button>
            </div>

            <div class="space-y-2 max-h-56 overflow-auto">
                ${incidents.length === 0
                    ? `<div class="py-6 text-center text-slate-400">No security incidents documented yet.</div>`
                    : incidents.map(inc => `
                        <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5">
                            <div class="flex flex-wrap items-center justify-between gap-2">
                                <div class="flex items-center gap-2">
                                    <span class="font-mono text-[10px] font-bold text-slate-500">${escapeHtml(inc.id)}</span>
                                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${inc.severity === 'Critical' || inc.severity === 'High' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}">${escapeHtml(inc.severity)}</span>
                                    <span class="font-bold text-slate-900">${escapeHtml(inc.title)}</span>
                                </div>
                                <select onchange="updateSecurityIncidentStatus('${escapeHtml(inc.id)}', this.value)" class="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-bold text-slate-800">
                                    ${['Open', 'Investigating', 'Contained', 'Resolved'].map(s => `<option value="${s}" ${inc.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                                </select>
                            </div>
                            <p class="text-[11px] text-slate-700">${escapeHtml(inc.summary)}</p>
                            <div class="text-[10px] text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                                <span>Category: <strong>${escapeHtml(inc.category)}</strong></span>
                                ${inc.affected_account ? `<span>Account: <strong>${escapeHtml(inc.affected_account)}</strong></span>` : ''}
                                ${inc.containment_actions ? `<span>Containment: <strong>${escapeHtml(inc.containment_actions)}</strong></span>` : ''}
                                ${inc.corrective_actions ? `<span>Corrective: <strong>${escapeHtml(inc.corrective_actions)}</strong></span>` : ''}
                            </div>
                        </div>
                    `).join('')
                }
            </div>
        </div>
    `;
}

async function toggleEmergencyScheduleFreeze(lockState) {
    try {
        await apiFetch('/api/settings', {
            method: 'PATCH',
            body: JSON.stringify({ schedule_locked: String(Boolean(lockState)) })
        });
        window.systemSettings = { ...(window.systemSettings || {}), schedule_locked: String(Boolean(lockState)) };
        showBanner(lockState ? 'Emergency Schedule Freeze ENABLED. Non-Head modifications are blocked.' : 'Schedules unlocked.', lockState ? 'info' : 'success');
        refreshSecurityOpsOverview();
    } catch (err) {
        showBanner(err?.message || 'Failed to update schedule freeze state.', 'error');
    }
}
window.toggleEmergencyScheduleFreeze = toggleEmergencyScheduleFreeze;

async function toggleAccountDisabledAction(username, shouldDisable) {
    let reason = '';
    if (shouldDisable) {
        reason = prompt(`Disable "${username}" immediately and revoke all active sessions?\n\nEnter containment reason:`, 'Suspected unauthorized access / compromised account');
        if (reason === null) return;
    } else {
        if (!confirm(`Re-enable account "${username}"? They will be required to sign in fresh.`)) return;
    }
    try {
        const endpoint = shouldDisable
            ? `/api/users/${encodeURIComponent(username)}/disable`
            : `/api/users/${encodeURIComponent(username)}/enable`;
        await apiFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify({ reason })
        });
        showBanner(
            shouldDisable
                ? `Account "${username}" immediately disabled and all active sessions revoked.`
                : `Account "${username}" re-enabled.`,
            'success'
        );
        refreshSecurityOpsOverview();
    } catch (err) {
        showBanner(err?.message || 'Account containment action failed.', 'error');
    }
}
window.toggleAccountDisabledAction = toggleAccountDisabledAction;

async function revokeUserSessionsAction(username) {
    if (!confirm(`Force-revoke all active login sessions for "${username}" immediately?`)) return;
    try {
        await apiFetch(`/api/users/${encodeURIComponent(username)}/revoke-sessions`, {
            method: 'POST',
            body: JSON.stringify({ reason: 'Manual session revocation by Academic Head' })
        });
        showBanner(`All active sessions for "${username}" revoked immediately.`, 'success');
        refreshSecurityOpsOverview();
    } catch (err) {
        showBanner(err?.message || 'Failed to revoke user sessions.', 'error');
    }
}
window.revokeUserSessionsAction = revokeUserSessionsAction;

async function submitNewSecurityIncident() {
    const title = document.getElementById('inc-title')?.value?.trim() || '';
    const severity = document.getElementById('inc-severity')?.value || 'High';
    const category = document.getElementById('inc-category')?.value || 'Unauthorized Access';
    const affectedAccount = document.getElementById('inc-account')?.value?.trim() || '';
    const affectedRecords = document.getElementById('inc-records')?.value?.trim() || '';
    const summary = document.getElementById('inc-summary')?.value?.trim() || '';
    const containmentActions = document.getElementById('inc-containment')?.value?.trim() || '';
    const correctiveActions = document.getElementById('inc-corrective')?.value?.trim() || '';

    if (!title || !summary) {
        showBanner('Please enter both an incident title and summary.', 'error');
        return;
    }
    try {
        await apiFetch('/api/security/incidents', {
            method: 'POST',
            body: JSON.stringify({
                title,
                severity,
                category,
                affectedAccount,
                affectedRecords,
                summary,
                containmentActions,
                correctiveActions
            })
        });
        showBanner('Security incident documented and recorded in Audit Trail.', 'success');
        refreshSecurityOpsOverview();
    } catch (err) {
        showBanner(err?.message || 'Failed to log security incident.', 'error');
    }
}
window.submitNewSecurityIncident = submitNewSecurityIncident;

async function updateSecurityIncidentStatus(id, nextStatus) {
    try {
        await apiFetch(`/api/security/incidents/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: nextStatus })
        });
        showBanner(`Incident ${id} updated to "${nextStatus}".`, 'success');
        refreshSecurityOpsOverview();
    } catch (err) {
        showBanner(err?.message || 'Failed to update incident status.', 'error');
    }
}
window.updateSecurityIncidentStatus = updateSecurityIncidentStatus;

function exportSecurityIncidentsCsv() {
    const incidents = window._secOpsState?.overview?.incidents || [];
    if (!incidents.length) {
        showBanner('No documented security incidents to export.', 'info');
        return;
    }
    const headers = ['ID', 'Created At', 'Severity', 'Status', 'Category', 'Title', 'Affected Account', 'Affected Records', 'Summary', 'Containment Actions', 'Corrective Actions', 'Reported By'];
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
        headers.map(esc).join(','),
        ...incidents.map(i => [
            i.id, i.created_at, i.severity, i.status, i.category, i.title,
            i.affected_account, i.affected_records, i.summary,
            i.containment_actions, i.corrective_actions, i.reported_by
        ].map(esc).join(','))
    ];
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PUP_PQ_Security_Incidents_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    if (typeof logClientAuditEvent === 'function') {
        logClientAuditEvent('INCIDENT_REGISTER_EXPORTED', 'Incident Response', 'Security Incidents CSV', `Exported ${incidents.length} documented security incident(s).`);
    }
}
window.exportSecurityIncidentsCsv = exportSecurityIncidentsCsv;

// Silently wake up Render backend on login page load to prevent cold-start preflight timeouts
if (typeof window !== 'undefined' && typeof isLoginPagePath === 'function' && isLoginPagePath()) {
    fetch('/api/health', { method: 'GET', cache: 'no-store' }).catch(() => { });
}
