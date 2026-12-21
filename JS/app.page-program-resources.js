document.addEventListener('DOMContentLoaded', function () {
    if (window.State && window.State.isLoaded) {
        renderProgramResources();
        populateSyDropdown();
    } else {
        document.addEventListener('appStateLoaded', () => {
            renderProgramResources();
            populateSyDropdown();
        });
    }

    const input = document.getElementById('new-sy-input');
    if (input) {
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                addNewSy();
            }
        });
    }
});

function populateSyDropdown() {
    const sel = document.getElementById('active-sy-dropdown');
    if (sel && State.db.schoolYears) {
        sel.innerHTML = State.db.schoolYears.map(sy => `<option value="${sy}">${sy}</option>`).join('');
        const active = localStorage.getItem('activeAcademicYear') || State.db.schoolYears[0];
        if (active && State.db.schoolYears.includes(active)) {
            sel.value = active;
        } else if (State.db.schoolYears.length > 0) {
            sel.value = State.db.schoolYears[0];
        }
    }
}

function applyAcademicYearChange(updatedSchoolYears, activeYear, message, messageType = 'success') {
    State.db.schoolYears = updatedSchoolYears;
    if (activeYear) {
        localStorage.setItem('activeAcademicYear', activeYear);
    }
    populateSyDropdown();

    if (typeof persistState === 'function') {
        persistState();
    }

    // Persist active school year in settings table if available
    if (typeof apiFetch === 'function' && activeYear) {
        apiFetch('/api/settings', {
            method: 'PATCH',
            body: JSON.stringify({ active_academic_year: activeYear })
        }).catch(() => {});
    }

    document.dispatchEvent(new CustomEvent('academicYearChanged', {
        detail: {
            value: activeYear,
            schoolYears: State.db.schoolYears
        }
    }));

    if (typeof renderDashboard === 'function') {
        renderDashboard();
    }

    if (message && typeof showBanner === 'function') {
        showBanner(message, messageType);
    }
}

function setActiveAcademicYear(val) {
    if (!val || !State.db.schoolYears || !State.db.schoolYears.includes(val)) return;

    const reorderedYears = [val, ...State.db.schoolYears.filter(sy => sy !== val)];
    applyAcademicYearChange(reorderedYears, val, `Active Academic Year set to ${val}`);
    renderSyListInModal();
}

function renderSyListInModal() {
    const list = document.getElementById('sy-list-display');
    if (!list || !State.db.schoolYears) return;

    if (State.db.schoolYears.length === 0) {
        list.innerHTML = '<li class="py-2 text-center text-xs text-slate-400">No Academic Years found.</li>';
        return;
    }

    list.innerHTML = State.db.schoolYears.map((sy, idx) => {
        const isActive = idx === 0;
        return `
            <li class="py-1.5 px-2 flex items-center justify-between hover:bg-slate-100 rounded-lg transition-colors">
                <span class="font-medium text-slate-800 flex items-center text-xs">
                    ${sy}
                    ${isActive ? '<span class="ml-2 text-[10px] font-bold px-1.5 py-0.5 bg-green-100 text-green-700 rounded-full">ACTIVE</span>' : ''}
                </span>
                <div class="flex items-center gap-1.5">
                    ${!isActive ? `<button type="button" onclick="setActiveAcademicYear('${sy}')" class="text-[11px] text-blue-600 hover:text-blue-800 font-semibold px-2 py-0.5 rounded hover:bg-blue-50 transition-colors">Set Active</button>` : ''}
                    <button type="button" onclick="deleteSy('${sy}')" class="text-xs text-red-500 hover:text-red-700 p-1 rounded hover:bg-red-50 transition-colors" title="Delete Academic Year">
                        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                    </button>
                </div>
            </li>
        `;
    }).join('');

    if (window.lucide && typeof lucide.createIcons === 'function') {
        lucide.createIcons();
    }
}

function openAddSyModal() {
    const modal = document.getElementById('modal-manage-sy');
    const input = document.getElementById('new-sy-input');

    renderSyListInModal();

    if (input) input.value = '';

    if (modal) {
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        setTimeout(() => {
            modal.classList.remove('opacity-0');
            modal.querySelector('.transform').classList.remove('scale-95');
            if (input) input.focus();
        }, 10);
    }
}

function closeAddSyModal() {
    const modal = document.getElementById('modal-manage-sy');
    if (modal) {
        modal.classList.add('opacity-0');
        modal.querySelector('.transform').classList.add('scale-95');
        setTimeout(() => {
            modal.classList.remove('flex');
            modal.classList.add('hidden');
        }, 300);
    }
}

async function addNewSy() {
    const input = document.getElementById('new-sy-input');
    const addBtn = document.querySelector('#modal-manage-sy button[onclick="addNewSy()"]');
    if (!input || !input.value.trim()) {
        if (typeof showBanner === 'function') showBanner('Please enter a valid Academic Year', 'error');
        return;
    }

    const newSy = input.value.trim();
    if (!State.db.schoolYears) {
        State.db.schoolYears = [];
    }

    if (State.db.schoolYears.includes(newSy)) {
        if (typeof showBanner === 'function') showBanner('This Academic Year already exists!', 'error');
        return;
    }

    const originalBtnText = addBtn ? addBtn.innerText : '';
    if (addBtn) {
        addBtn.disabled = true;
        addBtn.innerText = 'Saving...';
    }

    try {
        // Persist to database via API
        if (typeof apiFetch === 'function') {
            await apiFetch('/api/school-years', {
                method: 'POST',
                body: JSON.stringify({ name: newSy })
            });
        } else {
            const userStr = sessionStorage.getItem('loggedInUser');
            let token = null;
            if (userStr) {
                try { token = JSON.parse(userStr).token; } catch (e) {}
            }
            const res = await fetch('/api/school-years', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { 'Authorization': `Bearer ${token}` } : {})
                },
                body: JSON.stringify({ name: newSy })
            });
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                throw new Error(body.error || body.message || `HTTP error ${res.status}`);
            }
        }

        const updatedYears = [newSy, ...State.db.schoolYears.filter(sy => sy !== newSy)];
        applyAcademicYearChange(updatedYears, newSy, `Academic Year "${newSy}" added and saved successfully!`);
        input.value = '';
        closeAddSyModal();
    } catch (err) {
        console.error('Failed to save Academic Year to database:', err);
        if (typeof showBanner === 'function') {
            showBanner(`Failed to save Academic Year: ${err.message}`, 'error');
        } else {
            alert(`Failed to save Academic Year: ${err.message}`);
        }
    } finally {
        if (addBtn) {
            addBtn.disabled = false;
            addBtn.innerText = originalBtnText;
        }
    }
}

async function deleteSy(sy) {
    if (!sy) return;
    if (State.db.schoolYears && State.db.schoolYears.length <= 1) {
        if (typeof showBanner === 'function') {
            showBanner('Cannot delete the only remaining Academic Year.', 'warning');
        } else {
            alert('Cannot delete the only remaining Academic Year.');
        }
        return;
    }

    if (!confirm(`Are you sure you want to delete "${sy}"?`)) {
        return;
    }

    try {
        if (typeof apiFetch === 'function') {
            await apiFetch(`/api/school-years/${encodeURIComponent(sy)}`, {
                method: 'DELETE'
            });
        } else {
            const userStr = sessionStorage.getItem('loggedInUser');
            let token = null;
            if (userStr) {
                try { token = JSON.parse(userStr).token; } catch (e) {}
            }
            const res = await fetch(`/api/school-years/${encodeURIComponent(sy)}`, {
                method: 'DELETE',
                headers: {
                    ...(token ? { 'Authorization': `Bearer ${token}` } : {})
                }
            });
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                throw new Error(body.error || body.message || `HTTP error ${res.status}`);
            }
        }

        const updatedYears = State.db.schoolYears.filter(item => item !== sy);
        const newActive = updatedYears[0] || '';
        applyAcademicYearChange(updatedYears, newActive, `Academic Year "${sy}" deleted successfully.`);
        renderSyListInModal();
    } catch (err) {
        console.error('Failed to delete Academic Year:', err);
        if (typeof showBanner === 'function') {
            showBanner(`Failed to delete Academic Year: ${err.message}`, 'error');
        } else {
            alert(`Failed to delete Academic Year: ${err.message}`);
        }
    }
}

// =========================================================================
// MULTI-CURRICULUM MANAGEMENT (OLD vs NEW CURRICULUM PER PROGRAM) & EXPORT
// =========================================================================

function getProgramCurriculumsObj(program) {
    if (!program) return { 'Default Curriculum': {} };
    const activeName = String(program.activeCurriculum || 'Default Curriculum').trim() || 'Default Curriculum';
    if (!program.curriculums || typeof program.curriculums !== 'object' || Object.keys(program.curriculums).length === 0) {
        program.curriculums = { [activeName]: program.subjects || {} };
        program.activeCurriculum = activeName;
    } else if (!program.curriculums[activeName]) {
        program.curriculums[activeName] = program.subjects || {};
    }
    return program.curriculums;
}

function renderProgramCurriculumSelector() {
    const select = document.getElementById('resource-curriculum-select');
    const badge = document.getElementById('resource-curriculum-active-badge');
    const activateBtn = document.getElementById('btn-activate-curriculum');
    const addBtn = document.getElementById('btn-add-curriculum');
    const deleteBtn = document.getElementById('btn-delete-curriculum');
    if (!select) return;

    const programName = State.activeProgram;
    const program = State.db.programs?.[programName];
    if (!program) return;

    const curriculums = getProgramCurriculumsObj(program);
    const activeName = program.activeCurriculum || 'Default Curriculum';
    const names = Object.keys(curriculums);

    if (!State.viewedCurriculumByProgram) State.viewedCurriculumByProgram = {};
    let viewedName = State.viewedCurriculumByProgram[programName];
    if (!viewedName || !curriculums[viewedName]) {
        viewedName = activeName;
        State.viewedCurriculumByProgram[programName] = viewedName;
    }

    select.innerHTML = names.map(name => {
        const isAct = name === activeName;
        return `<option value="${escapeHtml(name)}" ${name === viewedName ? 'selected' : ''}>${escapeHtml(name)}${isAct ? ' (Active)' : ''}</option>`;
    }).join('');
    select.value = viewedName;

    const isViewingActive = viewedName === activeName;
    const isHead = typeof isAcademicHeadUser === 'function' ? isAcademicHeadUser() : false;

    if (badge) {
        if (isViewingActive) {
            badge.textContent = 'ACTIVE';
            badge.className = 'inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold';
        } else {
            badge.textContent = 'INACTIVE';
            badge.className = 'inline-flex items-center rounded-full bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 text-[10px] font-bold';
        }
    }

    if (activateBtn) {
        activateBtn.classList.toggle('hidden', isViewingActive || !isHead);
    }
    if (addBtn) {
        addBtn.classList.toggle('hidden', !isHead);
    }
    if (deleteBtn) {
        deleteBtn.classList.toggle('hidden', isViewingActive || !isHead || names.length <= 1);
    }

    if (window.lucide && typeof lucide.createIcons === 'function') {
        lucide.createIcons();
    }
}
window.renderProgramCurriculumSelector = renderProgramCurriculumSelector;

function selectViewedProgramCurriculum(curriculumName) {
    const programName = State.activeProgram;
    if (!programName || !curriculumName) return;
    if (!State.viewedCurriculumByProgram) State.viewedCurriculumByProgram = {};
    State.viewedCurriculumByProgram[programName] = curriculumName;
    State.resourceYearLevel = '';
    State.resourceSemester = '';
    renderProgramResources();
}
window.selectViewedProgramCurriculum = selectViewedProgramCurriculum;

async function activateViewedProgramCurriculum() {
    const programName = State.activeProgram;
    const program = State.db.programs?.[programName];
    if (!program) return;
    if (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) {
        showBanner('Only the Academic Head can switch the Active Curriculum.', 'error');
        return;
    }
    const viewedName = (State.viewedCurriculumByProgram && State.viewedCurriculumByProgram[programName]) || program.activeCurriculum || 'Default Curriculum';
    if (viewedName === program.activeCurriculum) return;

    const btn = document.getElementById('btn-activate-curriculum');
    if (btn) btn.disabled = true;

    try {
        await apiFetch('/api/programs/active-curriculum', {
            method: 'PATCH',
            body: JSON.stringify({
                program_name: programName,
                curriculum_name: viewedName
            })
        });

        const curriculums = getProgramCurriculumsObj(program);
        program.activeCurriculum = viewedName;
        program.subjects = curriculums[viewedName] || {};
        if (typeof syncProgramBridgingSubjects === 'function') {
            syncProgramBridgingSubjects(program);
        }
        if (typeof persistState === 'function') persistState();
        renderProgramResources();
        if (typeof renderDashboard === 'function') renderDashboard();
        showBanner(`"${viewedName}" is now the Active Curriculum for ${programName}.`, 'success');
    } catch (err) {
        console.error('Failed to set active curriculum:', err);
        showBanner(`Failed to set active curriculum: ${err.message || 'Server error'}`, 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}
window.activateViewedProgramCurriculum = activateViewedProgramCurriculum;

function openAddCurriculumVersionModal() {
    const programName = State.activeProgram;
    const program = State.db.programs?.[programName];
    if (!program) {
        showBanner('Select a program first.', 'error');
        return;
    }
    if (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) {
        showBanner('Only the Academic Head can add new curriculum versions.', 'error');
        return;
    }

    const existingNames = Object.keys(getProgramCurriculumsObj(program));
    const cloneOptions = `<option value="">Start Empty (Add subjects manually or upload via File Management)</option>` +
        existingNames.map(n => `<option value="${escapeHtml(n)}">Copy subjects from "${escapeHtml(n)}"</option>`).join('');

    openModal({
        title: `Add Course Curriculum — ${programName}`,
        submitLabel: 'Create Curriculum',
        body: `
            <div class="space-y-4">
                <div class="rounded-2xl bg-indigo-50 border border-indigo-200 p-3.5 text-xs text-indigo-900">
                    Maintain multiple curriculum versions (e.g., <strong>Old Curriculum</strong> and <strong>New Curriculum</strong>) for <strong>${escapeHtml(programName)}</strong> and switch which one is active anytime.
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-1.5">Curriculum Preset / Type</label>
                    <select id="modal-curr-preset" onchange="(function(el){ var c=document.getElementById('modal-curr-custom'); if(!c) return; if(el.value==='__custom__'){c.classList.remove('hidden');c.focus();} else {c.classList.add('hidden');} })(this)"
                        class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                        <option value="New Curriculum">New Curriculum</option>
                        <option value="Old Curriculum">Old Curriculum</option>
                        <option value="__custom__">Custom Curriculum Name...</option>
                    </select>
                    <input id="modal-curr-custom" type="text" placeholder="e.g. New Curriculum (2025) or Old Curriculum (2018)"
                        class="hidden mt-2.5 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-1.5">Initial Subjects</label>
                    <select id="modal-curr-clone" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                        ${cloneOptions}
                    </select>
                </div>
                <label class="flex items-center gap-2.5 cursor-pointer select-none pt-1">
                    <input id="modal-curr-set-active" type="checkbox" checked class="w-4 h-4 accent-[#7f0000] rounded" />
                    <span class="text-sm font-semibold text-slate-800">Set as the Active Curriculum for ${escapeHtml(programName)} immediately</span>
                </label>
            </div>
        `,
        onSubmit: async () => {
            const preset = document.getElementById('modal-curr-preset')?.value || 'New Curriculum';
            const customVal = document.getElementById('modal-curr-custom')?.value?.trim() || '';
            const curriculumName = preset === '__custom__' ? customVal : preset;
            const cloneFrom = document.getElementById('modal-curr-clone')?.value || '';
            const setActive = Boolean(document.getElementById('modal-curr-set-active')?.checked);

            if (!curriculumName) {
                showBanner('Please enter a name for the curriculum.', 'error');
                return;
            }
            const currs = getProgramCurriculumsObj(program);
            if (currs[curriculumName]) {
                showBanner(`Curriculum "${curriculumName}" already exists for ${programName}.`, 'error');
                return;
            }

            const submitBtn = document.getElementById('global-modal-submit');
            if (submitBtn) submitBtn.disabled = true;

            try {
                await apiFetch('/api/programs/curriculums', {
                    method: 'POST',
                    body: JSON.stringify({
                        program_name: programName,
                        curriculum_name: curriculumName,
                        clone_from: cloneFrom,
                        set_active: setActive
                    })
                });

                const clonedSubjects = cloneFrom && currs[cloneFrom]
                    ? JSON.parse(JSON.stringify(currs[cloneFrom]))
                    : {};
                currs[curriculumName] = clonedSubjects;
                if (setActive) {
                    program.activeCurriculum = curriculumName;
                    program.subjects = clonedSubjects;
                    if (typeof syncProgramBridgingSubjects === 'function') syncProgramBridgingSubjects(program);
                }
                if (!State.viewedCurriculumByProgram) State.viewedCurriculumByProgram = {};
                State.viewedCurriculumByProgram[programName] = curriculumName;
                State.resourceYearLevel = '';
                State.resourceSemester = '';
                if (typeof persistState === 'function') persistState();
                renderProgramResources();
                if (typeof renderDashboard === 'function') renderDashboard();
                closeModal();
                showBanner(`Curriculum "${curriculumName}" created for ${programName}${setActive ? ' and set as Active' : ''}.`, 'success');
            } catch (err) {
                console.error('Create curriculum error:', err);
                showBanner(`Unable to create curriculum: ${err.message || 'Server error'}`, 'error');
                if (submitBtn) submitBtn.disabled = false;
            }
        }
    });
}
window.openAddCurriculumVersionModal = openAddCurriculumVersionModal;

async function deleteViewedProgramCurriculum() {
    const programName = State.activeProgram;
    const program = State.db.programs?.[programName];
    if (!program) return;
    if (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) {
        showBanner('Only the Academic Head can delete curriculum versions.', 'error');
        return;
    }
    const viewedName = (State.viewedCurriculumByProgram && State.viewedCurriculumByProgram[programName]) || program.activeCurriculum || 'Default Curriculum';
    if (viewedName === program.activeCurriculum) {
        showBanner('Cannot delete the Active Curriculum. Switch to another curriculum first.', 'error');
        return;
    }
    if (!confirm(`Delete curriculum "${viewedName}" from ${programName}? This will remove all subjects stored in this curriculum version.`)) {
        return;
    }

    try {
        await apiFetch('/api/programs/curriculums', {
            method: 'DELETE',
            body: JSON.stringify({
                program_name: programName,
                curriculum_name: viewedName
            })
        });
        const currs = getProgramCurriculumsObj(program);
        delete currs[viewedName];
        if (!State.viewedCurriculumByProgram) State.viewedCurriculumByProgram = {};
        State.viewedCurriculumByProgram[programName] = program.activeCurriculum || Object.keys(currs)[0] || 'Default Curriculum';
        if (typeof persistState === 'function') persistState();
        renderProgramResources();
        showBanner(`Curriculum "${viewedName}" deleted from ${programName}.`, 'success');
    } catch (err) {
        console.error('Delete curriculum error:', err);
        showBanner(`Unable to delete curriculum: ${err.message || 'Server error'}`, 'error');
    }
}
window.deleteViewedProgramCurriculum = deleteViewedProgramCurriculum;

function openExportCurriculumModal() {
    const programs = Object.keys(State.db.programs || {}).sort();
    const activeProg = State.activeProgram || programs[0] || '';
    const schoolYears = (State.db.schoolYears && State.db.schoolYears.length) ? State.db.schoolYears : ['AY 2025-2026'];
    const activeSy = document.getElementById('active-sy-dropdown')?.value || localStorage.getItem('activeAcademicYear') || schoolYears[0];

    const buildCurrOptionsHtml = (progKey) => {
        if (progKey === 'All') {
            return '<option value="">Active Curriculum per Program</option>';
        }
        const prog = State.db.programs?.[progKey];
        const currs = getProgramCurriculumsObj(prog);
        const activeCurr = prog?.activeCurriculum || 'Default Curriculum';
        const viewedCurr = State.viewedCurriculumByProgram?.[progKey] || activeCurr;
        return Object.keys(currs).map(name => {
            const label = name === activeCurr ? `${name} (Active)` : name;
            return `<option value="${escapeHtml(name)}" ${name === viewedCurr ? 'selected' : ''}>${escapeHtml(label)}</option>`;
        }).join('');
    };

    const programOptionsHtml = [
        ...programs.map(p => `<option value="${escapeHtml(p)}" ${p === activeProg ? 'selected' : ''}>${escapeHtml(p)}</option>`),
        `<option value="All">All Programs</option>`
    ].join('');

    const syOptionsHtml = schoolYears.map(sy => `<option value="${escapeHtml(sy)}" ${sy === activeSy ? 'selected' : ''}>${escapeHtml(sy)}</option>`).join('');

    openModal({
        title: 'Export Course Curriculum (.xlsx)',
        submitLabel: 'Download Excel',
        body: `
            <div class="space-y-4">
                <p class="text-xs text-slate-500">Choose a specific Academic Year, Semester, Program, and Curriculum Version to export.</p>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">Program</label>
                        <select id="export-curr-program" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-[#7f0000]">
                            ${programOptionsHtml}
                        </select>
                    </div>
                    <div>
                        <label class="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">Curriculum Version</label>
                        <select id="export-curr-version" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-[#7f0000]">
                            ${buildCurrOptionsHtml(activeProg)}
                        </select>
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">Academic Year</label>
                        <select id="export-curr-sy" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-[#7f0000]">
                            ${syOptionsHtml}
                        </select>
                    </div>
                    <div>
                        <label class="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">Semester</label>
                        <select id="export-curr-semester" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-[#7f0000]">
                            <option value="All">All Semesters</option>
                            <option value="1">1st Semester</option>
                            <option value="2">2nd Semester</option>
                            <option value="3">Summer Term</option>
                            <option value="Bridging">Bridging Subjects Only</option>
                        </select>
                    </div>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const progChoice = document.getElementById('export-curr-program')?.value || activeProg;
            const currVersion = document.getElementById('export-curr-version')?.value || '';
            const schoolYear = document.getElementById('export-curr-sy')?.value || activeSy;
            const semester = document.getElementById('export-curr-semester')?.value || 'All';

            if (typeof window.exportProgramCurriculum !== 'function') {
                showBanner('Excel export module is still loading. Please try again.', 'error');
                return;
            }
            closeModal();
            await window.exportProgramCurriculum(progChoice, {
                schoolYear,
                semester,
                curriculumName: currVersion || undefined
            });
        }
    });

    const progSel = document.getElementById('export-curr-program');
    const currSel = document.getElementById('export-curr-version');
    if (progSel && currSel) {
        progSel.addEventListener('change', () => {
            currSel.innerHTML = buildCurrOptionsHtml(progSel.value);
        });
    }
}
window.openExportCurriculumModal = openExportCurriculumModal;

