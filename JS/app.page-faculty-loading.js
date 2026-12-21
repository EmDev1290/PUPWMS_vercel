/**
 * Faculty Loading Page Controller Module (Professor-First Interactive Calendar Design)
 */

let selectedDay = null;
let selectedTime = null;

function getAssignedProgramName() {
    return document.getElementById('ld-program')?.value || State.activeProgram || '';
}

function getPreferredProgramForProfessor(profName) {
    const programNames = Object.keys(State.db.programs || {}).sort((a, b) => a.localeCompare(b));
    if (!programNames.length) return '';

    const programFilter = document.getElementById('load-program-selector')?.value || 'All';
    if (programFilter !== 'All' && programNames.includes(programFilter)) {
        return programFilter;
    }

    const faculty = facultyRegistry.find(f => f.name === profName);
    if (faculty && faculty.program) {
        // Prefer a degree program (that has sections) matching the professor's assigned program(s)
        const matchingWithSections = programNames.find(p =>
            matchesProgram(faculty.program, p) && (State.db.programs[p]?.sections?.length || 0) > 0
        );
        if (matchingWithSections) return matchingWithSections;

        const matchingAny = programNames.find(p => matchesProgram(faculty.program, p));
        if (matchingAny) return matchingAny;
    }

    if (State.activeProgram && programNames.includes(State.activeProgram)) {
        return State.activeProgram;
    }
    return programNames.find(p => (State.db.programs[p]?.sections?.length || 0) > 0) || programNames[0];
}

// Populate global selectors on boot
function initGlobalDropdowns() {
    const programFilterSelect = document.getElementById('load-program-selector');
    const assignProgramSelect = document.getElementById('ld-program');
    const sectionSelect = document.getElementById('load-section-selector');
    const semesterSelect = document.getElementById('load-semester-selector');
    const sySelect = document.getElementById('sy-selector');
    const profSelect = document.getElementById('ld-prof');
    const buildingSelect = document.getElementById('ld-building');

    if (!programFilterSelect || !sectionSelect || !semesterSelect || !sySelect || !profSelect) return;

    // 1. Populate Academic Year
    if (State.db.schoolYears && State.db.schoolYears.length > 0) {
        sySelect.innerHTML = State.db.schoolYears.map(sy => `<option value="${escapeHtml(sy)}">${escapeHtml(sy)}</option>`).join('');
        const activeSy = localStorage.getItem('activeAcademicYear');
        if (activeSy && State.db.schoolYears.includes(activeSy)) {
            sySelect.value = activeSy;
        }
    }

    // 2. Semester defaults to '1'
    semesterSelect.value = semesterSelect.value || '1';

    // 3. Populate Top Program Filter (like Faculty Workloads) + Right-Panel Program selector
    const programs = Object.keys(State.db.programs || {}).sort((a, b) => a.localeCompare(b));
    programFilterSelect.innerHTML = [
        '<option value="All">All Programs</option>',
        ...programs.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`)
    ].join('');
    programFilterSelect.value = 'All';

    if (assignProgramSelect) {
        assignProgramSelect.innerHTML = programs.length
            ? programs.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('')
            : '<option disabled>No programs available</option>';
        if (programs.includes(State.activeProgram)) {
            assignProgramSelect.value = State.activeProgram;
        } else if (programs.length > 0) {
            State.activeProgram = programs[0];
            assignProgramSelect.value = programs[0];
        }
    }

    // 4. Populate Professor dropdown (top header, filtered by Program Filter)
    updateProfessorDropdown();

    // 5. Sync assignment program & sections for the selected professor
    syncAssignmentProgramForSelectedProfessor();

    // 6. Populate Building dropdown
    if (buildingSelect && State.db.buildings && State.db.buildings.length > 0) {
        buildingSelect.innerHTML = State.db.buildings.map(b => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
        buildingSelect.onchange = updateRoomByBuilding;
    }

    // Initialize rooms, load type, subjects, hints, and summary
    updateRoomByBuilding();
    updateLoadCategoryDropdown();
    populateModalSubjects();
    updateSelectedSubjectHours();
    updatePreferredHints();
    updateProfessorWorkloadSummary();
}

function updateProfessorDropdown() {
    const profSelect = document.getElementById('ld-prof');
    if (!profSelect) return;

    const currentVal = profSelect.value;
    const programFilter = document.getElementById('load-program-selector')?.value || 'All';

    let filteredProfs = [...facultyRegistry].filter(f => Boolean(f && f.name));
    if (programFilter !== 'All') {
        filteredProfs = filteredProfs.filter(f => {
            if (!f.program) return false;
            if (typeof matchesProgram === 'function' && matchesProgram(f.program, programFilter)) {
                return true;
            }
            const programs = f.program.split(',').map(p => p.trim().toLowerCase());
            return programs.includes(programFilter.toLowerCase()) || programs.includes('general education');
        });
    }

    filteredProfs.sort((a, b) => {
        const aActive = a.active !== false;
        const bActive = b.active !== false;
        if (aActive !== bActive) return aActive ? -1 : 1;
        return a.name.localeCompare(b.name);
    });

    if (!filteredProfs.length) {
        profSelect.innerHTML = '<option disabled selected value="">No professors available for this program</option>';
        updateLoadCategoryDropdown();
        updatePreferredHints();
        updateProfessorWorkloadSummary();
        return;
    }

    profSelect.innerHTML = filteredProfs.map(f => {
        const isGenEd = String(f.program || '').toLowerCase().includes('general education');
        const isInactive = f.active === false;
        const label = `${f.name}${isGenEd ? ' (GE)' : ''}${isInactive ? ' (Inactive - Disabled)' : ''}`;
        return `<option value="${escapeHtml(f.name)}" ${isInactive ? 'disabled class="text-gray-400 bg-gray-100 italic cursor-not-allowed"' : ''}>${escapeHtml(label)}</option>`;
    }).join('');

    // Preserve currently selected professor if still in list and active; else pick first active
    const existingActive = currentVal
        ? filteredProfs.find(f => f.name === currentVal && f.active !== false)
        : null;
    if (existingActive) {
        profSelect.value = existingActive.name;
    } else {
        const firstActive = filteredProfs.find(f => f.active !== false);
        if (firstActive) {
            profSelect.value = firstActive.name;
        }
    }
}

function syncAssignmentProgramForSelectedProfessor() {
    const assignProgramSelect = document.getElementById('ld-program');
    const profName = document.getElementById('ld-prof')?.value;
    if (!assignProgramSelect) {
        updateSectionSelector();
        return;
    }
    const preferredProgram = getPreferredProgramForProfessor(profName);
    if (preferredProgram && State.db.programs?.[preferredProgram]) {
        assignProgramSelect.value = preferredProgram;
        State.activeProgram = preferredProgram;
    }
    updateSectionSelector();
}

function updateSectionSelector() {
    const sectionSelect = document.getElementById('load-section-selector');
    if (!sectionSelect) return;

    const currentSection = sectionSelect.value;
    const assignedProgram = getAssignedProgramName();
    const program = State.db.programs[assignedProgram];
    const sections = program?.sections || [];
    sectionSelect.innerHTML = sections.length
        ? sections.map(sec => `<option value="${escapeHtml(sec)}">${escapeHtml(sec)}</option>`).join('')
        : '<option disabled value="">No sections available</option>';

    if (currentSection && sections.includes(currentSection)) {
        sectionSelect.value = currentSection;
    }
}

// Top header handlers (matching Faculty Workloads header)
function handleGlobalProgramFilterChange(val) {
    if (val && val !== 'All' && State.db.programs?.[val]) {
        State.activeProgram = val;
        localStorage.setItem('activeProgram', val);
    }
    updateProfessorDropdown();
    syncAssignmentProgramForSelectedProfessor();
    updateLoadCategoryDropdown();
    populateModalSubjects();
    updateSelectedSubjectHours();
    updatePreferredHints();
    updateProfessorWorkloadSummary();
    renderTimetableGrid();
    clearFormSelection();
}

function handleGlobalProfessorChange() {
    const profSelect = document.getElementById('ld-prof');
    if (!profSelect) return;

    const selectedProf = facultyRegistry.find(f => f.name === profSelect.value);
    if (selectedProf && selectedProf.active === false) {
        showBanner(`${selectedProf.name} is inactive and cannot be assigned loads.`, 'error');
        const firstActive = facultyRegistry.find(f => f.active !== false);
        if (firstActive) profSelect.value = firstActive.name;
    }

    syncAssignmentProgramForSelectedProfessor();
    updateLoadCategoryDropdown();
    populateModalSubjects();
    updateSelectedSubjectHours();
    updatePreferredHints();
    updateProfessorWorkloadSummary();
    renderTimetableGrid();
    clearFormSelection();
}

function handleGlobalSemesterChange() {
    populateModalSubjects();
    updateSelectedSubjectHours();
    updateProfessorWorkloadSummary();
    renderTimetableGrid();
    clearFormSelection();
}

function handleGlobalSYChange() {
    populateModalSubjects();
    updateSelectedSubjectHours();
    updateProfessorWorkloadSummary();
    renderTimetableGrid();
    clearFormSelection();
}

// Right-panel form handlers (Program & Section do NOT wipe selected calendar slot)
function handleAssignProgramChange(val) {
    if (val && State.db.programs?.[val]) {
        State.activeProgram = val;
        localStorage.setItem('activeProgram', val);
    }
    updateSectionSelector();
    populateModalSubjects();
    updateSelectedSubjectHours();
}

function handleAssignSectionChange() {
    populateModalSubjects();
    updateSelectedSubjectHours();
}

// Filter rooms dropdown based on selected building
function updateRoomByBuilding() {
    const building = document.getElementById('ld-building')?.value;
    const roomSelect = document.getElementById('ld-room');
    if (!roomSelect) return;

    const rooms = (State.db.rooms || []).filter(r => {
        if (typeof r === 'string') {
            return !building || building === 'All';
        }
        return !building || r.building === building;
    });

    const roomNames = rooms.map(r => typeof r === 'string' ? r : r.name);
    roomSelect.innerHTML = roomNames.length
        ? roomNames.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('')
        : '<option disabled value="">No rooms in this building</option>';
}

// Update load type dropdown based on professor's classification
function updateLoadCategoryDropdown() {
    const profName = document.getElementById('ld-prof')?.value;
    const categorySelect = document.getElementById('ld-category');
    if (!profName || !categorySelect) return;

    const faculty = facultyRegistry.find(f => f.name === profName);
    if (!faculty) return;

    const availableTypes = getAvailableLoadTypes(faculty);
    const currentType = categorySelect.value;
    categorySelect.innerHTML = availableTypes.length > 0
        ? availableTypes.map(type => `<option value="${escapeHtml(type)}">${escapeHtml(type)}</option>`).join('')
        : '<option disabled value="">No load types available</option>';

    if (currentType && availableTypes.includes(currentType)) {
        categorySelect.value = currentType;
    } else if (availableTypes.length > 0) {
        categorySelect.value = availableTypes[0];
    }
}

function updatePreferredHints() {
    const hint = document.getElementById('preferred-hint');
    if (!hint) return;
    const profName = document.getElementById('ld-prof')?.value;
    const faculty = facultyRegistry.find(f => f.name === profName);
    const summary = getPreferredSummary(faculty);
    if (summary) {
        hint.innerText = summary;
        hint.classList.remove('hidden');
    } else {
        hint.innerText = '';
        hint.classList.add('hidden');
    }
}

function updateProfessorWorkloadSummary() {
    const nameEl = document.getElementById('prof-summary-name');
    const progEl = document.getElementById('prof-summary-program');
    const classEl = document.getElementById('prof-summary-classification');
    const unitsEl = document.getElementById('prof-summary-units');
    if (!nameEl || !unitsEl) return;

    const profName = document.getElementById('ld-prof')?.value;
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || '';
    const sem = document.getElementById('load-semester-selector')?.value || '1';
    const faculty = facultyRegistry.find(f => f.name === profName);

    if (!profName || !faculty) {
        nameEl.textContent = 'Select a professor to begin loading';
        if (progEl) { progEl.textContent = ''; progEl.classList.add('hidden'); }
        if (classEl) { classEl.textContent = ''; classEl.classList.add('hidden'); }
        unitsEl.innerHTML = '';
        return;
    }

    nameEl.textContent = faculty.name;
    if (progEl) {
        const progText = faculty.program || 'Unassigned Program';
        progEl.textContent = progText;
        progEl.classList.remove('hidden');
    }
    if (classEl) {
        classEl.textContent = faculty.classification || 'Faculty';
        classEl.classList.remove('hidden');
    }

    const totals = typeof getProfessorLoadTotals === 'function'
        ? getProfessorLoadTotals(profName, sy, sem, null)
        : { total: 0, regular: 0, partTime: 0, substitute: 0 };
    const classConfig = CLASSIFICATION_SYSTEM?.[faculty.classification];
    const caps = classConfig?.loadLimits || {};
    const maxTotal = classConfig?.totalMaxLoad || GLOBAL_MAX_LOAD_CAP || 45;

    const badges = [];
    if (caps['Regular Load'] !== undefined) {
        badges.push(`<span class="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">Regular: ${totals.regular} / ${caps['Regular Load']}u</span>`);
    }
    const ptCap = caps['Part-Time Load'] ?? caps['Part-time Load'];
    if (ptCap !== undefined) {
        badges.push(`<span class="inline-flex items-center rounded-full bg-sky-50 border border-sky-200 px-2.5 py-0.5 text-[11px] font-bold text-sky-700">Part-Time: ${totals.partTime} / ${ptCap}u</span>`);
    }
    if (totals.substitute > 0) {
        badges.push(`<span class="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[11px] font-bold text-amber-700">Substitute: ${totals.substitute}u</span>`);
    }
    const totalColor = totals.total > maxTotal
        ? 'bg-red-50 border-red-200 text-red-700'
        : 'bg-slate-100 border-slate-200 text-slate-800';
    badges.push(`<span class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${totalColor}">Total: ${totals.total} / ${maxTotal}u</span>`);

    unitsEl.innerHTML = badges.join('');
}

function getCurrentSubjectLoadContext() {
    const assignedProgram = getAssignedProgramName();
    const program = State.db.programs[assignedProgram];
    const section = document.getElementById('load-section-selector')?.value;
    const semester = document.getElementById('load-semester-selector')?.value || '1';
    const year = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0];
    const semesterKey = semester === '2' ? '2nd Semester' : semester === '3' ? 'Summer Term' : '1st Semester';
    const yearKey = getYearLevelFromSection(section || '');
    const subjectName = document.getElementById('ld-sub')?.value;
    const subject = program?.subjects?.[yearKey]?.[semesterKey]?.find(item => item.name === subjectName);
    const loads = (State.db.loads || []).filter(load => load.sub === subjectName
        && load.sec === section
        && (!load.program || load.program === assignedProgram)
        && load.sy === year
        && String(load.semester || '1') === String(semester));
    return { subject, loads, semester, section, year, programName: assignedProgram };
}

function updateSelectedSubjectHours() {
    const componentSelect = document.getElementById('ld-component-type');
    const hoursInput = document.getElementById('ld-units');
    if (!componentSelect || !hoursInput) return;

    const { subject, loads } = getCurrentSubjectLoadContext();
    if (!subject) {
        Array.from(componentSelect.options).forEach(option => { option.disabled = false; });
        return;
    }

    const capacity = getSubjectScheduledComponents(subject, loads, currentLoadEditId);
    const remaining = capacity.remaining;
    const availableByType = {
        Lec: remaining.lec,
        Lab: remaining.lab,
        'Lec/Lab': remaining.lec > 0 && remaining.lab > 0 ? remaining.lec + remaining.lab : 0
    };
    Array.from(componentSelect.options).forEach(option => {
        option.disabled = availableByType[option.value] <= 0;
    });
    if (componentSelect.selectedOptions[0]?.disabled) {
        const nextAvailable = Array.from(componentSelect.options).find(option => !option.disabled);
        if (nextAvailable) componentSelect.value = nextAvailable.value;
    }

    const selectedType = componentSelect.value;
    const availableHours = availableByType[selectedType] || 0;
    hoursInput.max = String(Math.max(0.5, availableHours));
    hoursInput.value = String(availableHours > 0 ? availableHours : 0);
    hoursInput.dataset.componentRemaining = String(availableHours);
}

function setPresetHours(val) {
    const hoursInput = document.getElementById('ld-units');
    if (hoursInput) {
        hoursInput.value = val;
        hoursInput.dispatchEvent(new Event('input'));
        hoursInput.dispatchEvent(new Event('change'));
    }
}

// Generate rows and overlay scheduled workload block cards FOR THE SELECTED PROFESSOR
function renderTimetableGrid() {
    const container = document.getElementById('calendar-grid-body');
    if (!container) return;

    const SLOT_HEIGHT = 40;
    // Strictly 07:30 AM to 09:00 PM (last 30-min slot starts at 08:30 PM and ends at 09:00 PM)
    const rowsTimes = TimeStarts.filter(t => {
        const mins = parseTimeStr(t);
        return mins >= 450 && mins < 1260;
    });
    const selectedProfName = document.getElementById('ld-prof')?.value;
    const selectedProfessor = facultyRegistry.find(f => f.name === selectedProfName);

    const titleEl = document.getElementById('calendar-title-desc');
    if (titleEl) {
        titleEl.textContent = selectedProfName
            ? `Weekly Schedule Grid — ${selectedProfName}`
            : 'Weekly Schedule Grid';
    }

    let gridHtml = '';

    // Render Time slots and Day cells
    rowsTimes.forEach((startStr) => {
        const endStr = formatTime(parseTimeStr(startStr) + 30);
        gridHtml += `
            <div class="grid grid-cols-[80px_repeat(7,minmax(0,1fr))] border-b border-slate-100 h-10 select-none relative z-0">
                <div class="px-1 py-0.5 border-r border-slate-200 bg-slate-50 text-[9px] leading-tight font-bold text-slate-600 text-center w-[80px] flex flex-col items-center justify-center sticky left-0 z-20">
                    <span>${startStr}</span>
                    <span class="text-[8px] font-medium text-slate-400">${endStr}</span>
                </div>
                ${Days.map(day => {
            const isPreferred = selectedProfessor && selectedProfessor.preferredTimes && isPreferredCalendarSlot(day, startStr, selectedProfessor.preferredTimes);
            const isSelectedCell = !currentLoadEditId && selectedDay === day && selectedTime === startStr;
            const cellHighlight = isSelectedCell
                ? 'bg-red-100/80 ring-2 ring-inset ring-[#7f0000]'
                : (isPreferred ? 'bg-amber-100/70 border-amber-300' : '');
            const title = isPreferred ? 'Preferred time for selected professor' : 'Click to select slot';
            return `
                        <div onclick="selectCalendarCell('${day}', '${startStr}')" 
                             class="calendar-cell border-r border-slate-100 hover:bg-slate-50 transition-colors cursor-pointer flex items-center justify-center ${cellHighlight}"
                             title="${title}">
                        </div>
                    `;
        }).join('')}
            </div>
        `;
    });

    // Draw ALL scheduled workload cards for the selected Professor (across all programs & sections)
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears[0];
    const sem = document.getElementById('load-semester-selector')?.value || '1';

    if (selectedProfName) {
        const matchedLoads = (State.db.loads || []).filter(l =>
            l.sy === sy &&
            String(l.semester || '1') === String(sem) &&
            l.prof === selectedProfName
        );

        matchedLoads.forEach(load => {
            const dayIndex = Days.indexOf(load.day);
            if (dayIndex === -1) return;

            const target = parseTimeRange(load.time);
            // Calculate slots from 07:30 AM (450 mins)
            const startOffsetSlot = (target.start - 450) / 30;
            const durationSlots = (target.end - target.start) / 30;

            const top = startOffsetSlot * SLOT_HEIGHT + 2;
            const height = Math.max(durationSlots * SLOT_HEIGHT - 4, 24);
            const left = `calc(80px + (100% - 80px) * ${dayIndex} / 7 + 2px)`;
            const width = `calc((100% - 80px) / 7 - 4px)`;

            const isBridging = typeof getSubjectBridgingStatus === 'function'
                ? getSubjectBridgingStatus(load.program || State.activeProgram, load.sub)
                : false;
            const bridgingBadge = isBridging
                ? '<span class="inline-block bg-orange-100 text-orange-800 border border-orange-300 px-1 py-0.5 rounded text-[8px] font-black uppercase tracking-wider mr-1">BRIDGING</span>'
                : '';
            const cleanSub = String(load.sub || '').replace(/^\[\s*BRIDGING\s*\]\s*/i, '');
            const compHours = Number(load.units) || 0;
            const compType = load.component_type || 'Lec';
            const bldgRoom = typeof formatBuildingRoom === 'function' ? formatBuildingRoom(load) : `${load.building || ''} - ${load.room || ''}`;
            const loadType = load.loadType || 'Regular Load';
            const isEditingCard = currentLoadEditId && String(currentLoadEditId) === String(load.id);

            let bgClass = 'bg-slate-50 text-slate-800 border-slate-200';
            if (isBridging) {
                bgClass = 'bg-orange-50 text-orange-950 border-orange-200 hover:bg-orange-100/80';
            } else if (load.loadType === 'Regular Load') {
                bgClass = 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100/80';
            } else if (load.loadType === 'Part-Time Load' || load.loadType === 'Part-time Load') {
                bgClass = 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100/80';
            } else if (load.loadType === 'Temporary Substitute Load') {
                bgClass = 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100/80';
            }
            const editingRing = isEditingCard ? ' ring-2 ring-[#7f0000] shadow-md' : '';

            gridHtml += `
                <div onclick="editSelectedLoad('${load.id}', event)" 
                     class="absolute rounded-xl p-2 border text-left shadow-sm transition-all hover:shadow-md cursor-pointer overflow-hidden z-10 flex flex-col justify-between ${bgClass}${editingRing}"
                     style="top: ${top}px; height: ${height}px; left: ${left}; width: ${width};">
                    <div>
                        <div class="text-[10px] font-bold leading-tight text-slate-900">${bridgingBadge}${escapeHtml(cleanSub)}</div>
                        <div class="text-[9px] font-semibold text-slate-700 leading-tight mt-0.5">${escapeHtml(loadType)}</div>
                        <div class="text-[9px] font-semibold text-slate-700 leading-tight mt-0.5">${escapeHtml(load.sec || '')}${load.program ? ` <span class="font-normal text-slate-500">· ${escapeHtml(normalizeProgramCode(load.program))}</span>` : ''}</div>
                        <div class="text-[9px] text-slate-600 leading-tight mt-0.5"><span class="font-bold text-slate-800">${compHours} hours</span> - <span class="rounded bg-white/80 border border-slate-200 px-1 font-semibold text-[8px] text-slate-700">${escapeHtml(compType)}</span></div>
                        <div class="text-[9px] text-slate-600 font-medium leading-tight mt-0.5 truncate">${escapeHtml(bldgRoom)}</div>
                    </div>
                    <div class="text-[8px] font-bold text-right mt-1 text-slate-700">${escapeHtml(load.time || '')}</div>
                </div>
            `;
        });
    }

    container.innerHTML = gridHtml;
}

// User selects calendar cell
function selectCalendarCell(day, startStr) {
    selectedDay = day;
    selectedTime = startStr;
    currentLoadEditId = null;

    document.getElementById('form-selected-slot-display').innerText = `${day} @ ${startStr}`;
    document.getElementById('panel-form-title').innerText = 'Assign Workload';
    document.getElementById('save-load-button').innerText = (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) ? 'Request Load' : 'Apply Load';

    // Reset component & hide edit actions
    const componentSelect = document.getElementById('ld-component-type');
    if (componentSelect) componentSelect.value = 'Lec';

    document.getElementById('form-edit-actions').classList.add('hidden');
    const newDelBtn = document.getElementById('delete-load-button');
    if (newDelBtn) newDelBtn.classList.add('hidden');

    // Refresh category, subjects, hours, and highlight selected cell
    updateLoadCategoryDropdown();
    populateModalSubjects();
    updateSelectedSubjectHours();
    renderTimetableGrid();
}

// User clicks a card on the professor's calendar to edit it
function editSelectedLoad(id, event) {
    if (event) event.stopPropagation();

    const load = State.db.loads.find(l => String(l.id) === String(id));
    if (!load) return;

    currentLoadEditId = id;
    selectedDay = load.day;
    selectedTime = load.time.split(' - ')[0];

    document.getElementById('form-selected-slot-display').innerText = `${load.day} @ ${selectedTime}`;
    document.getElementById('panel-form-title').innerText = 'Edit Workload';
    document.getElementById('save-load-button').innerText = (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) ? 'Request Update' : 'Update Load';

    // Keep top professor selector synced to this load's professor
    const profSelect = document.getElementById('ld-prof');
    if (profSelect && load.prof) {
        profSelect.value = load.prof;
    }

    // Set Program -> Section -> Subject in right-hand form
    const assignProgramSelect = document.getElementById('ld-program');
    if (assignProgramSelect && load.program && State.db.programs?.[load.program]) {
        assignProgramSelect.value = load.program;
        State.activeProgram = load.program;
    }
    updateSectionSelector();
    const sectionSelect = document.getElementById('load-section-selector');
    if (sectionSelect && load.sec) {
        sectionSelect.value = load.sec;
    }

    updateLoadCategoryDropdown();
    document.getElementById('ld-category').value = load.loadType;

    populateModalSubjects();
    document.getElementById('ld-sub').value = load.sub;
    const componentSelect = document.getElementById('ld-component-type');
    if (componentSelect) componentSelect.value = load.component_type || 'Lec';
    updateSelectedSubjectHours();

    document.getElementById('ld-building').value = load.building;
    updateRoomByBuilding();
    document.getElementById('ld-room').value = load.room;
    document.getElementById('ld-units').value = load.units || 3;

    // Show edit action buttons & highlight active card
    document.getElementById('form-edit-actions').classList.remove('hidden');
    const newDelBtn = document.getElementById('delete-load-button');
    if (newDelBtn) newDelBtn.classList.remove('hidden');

    renderTimetableGrid();
}

// Clear selected slot and form values
function clearFormSelection() {
    selectedDay = null;
    selectedTime = null;
    currentLoadEditId = null;

    document.getElementById('form-selected-slot-display').innerText = 'Please click a slot on calendar';
    document.getElementById('panel-form-title').innerText = 'Assign Workload';
    document.getElementById('save-load-button').innerText = (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) ? 'Request Load' : 'Apply Load';
    document.getElementById('ld-units').value = 3;
    const componentSelect = document.getElementById('ld-component-type');
    if (componentSelect) componentSelect.value = 'Lec';

    // Hide edit actions
    document.getElementById('form-edit-actions').classList.add('hidden');
    const newDelBtn = document.getElementById('delete-load-button');
    if (newDelBtn) newDelBtn.classList.add('hidden');

    updateSelectedSubjectHours();
    renderTimetableGrid();
}

// Delete Selected load from form
async function deleteSelectedLoad() {
    if (!currentLoadEditId) return;

    const load = State.db.loads.find(l => String(l.id) === String(currentLoadEditId));
    if (!load) return;

    // Phase 4: Academic Aide workload deletions must pass through Academic Head approval
    if (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) {
        if (String(window.systemSettings?.schedule_locked) === 'true') {
            showBanner('Schedules are currently locked by the Academic Head.', 'error');
            return;
        }
        const queued = queueApprovalAction('load_delete', { loadId: load.id, load });
        if (!queued) return;
        clearFormSelection();
        showBanner(`Removal request for ${load.sub} (${load.sec}) sent to the Academic Head for approval.`, 'info');
        return;
    }

    if (!confirm(`Delete workload: ${load.sub} (${load.sec}) for ${load.prof}?`)) return;

    try {
        await deleteLoadFromAPI(load.id);
        State.db.loads = State.db.loads.filter(l => String(l.id) !== String(currentLoadEditId));
        await persistState();
        clearFormSelection();
        populateModalSubjects();
        updateSelectedSubjectHours();
        updateProfessorWorkloadSummary();
        renderTimetableGrid();
        showBanner('Workload deleted successfully!', 'success');
    } catch (error) {
        showBanner(error?.message || 'Could not remove the workload from the database.', 'error');
    }
}

// Save Workload (same validation, component hour limits, load caps, and conflict checks)
async function saveLoad() {
    if (!selectedDay || !selectedTime) {
        showBanner('Please select a slot on the calendar grid first.', 'error');
        return;
    }

    const prof = document.getElementById('ld-prof')?.value;
    const assignedProgram = getAssignedProgramName();
    const sub = document.getElementById('ld-sub')?.value;
    const componentType = document.getElementById('ld-component-type')?.value;
    const loadCategory = document.getElementById('ld-category')?.value;
    const building = document.getElementById('ld-building')?.value;
    const room = document.getElementById('ld-room')?.value;
    const rawUnits = Number(document.getElementById('ld-units')?.value || 3);
    const units = Math.max(0.5, Math.round(rawUnits * 10) / 10);

    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears[0];
    const semester = document.getElementById('load-semester-selector')?.value || '1';
    const section = document.getElementById('load-section-selector')?.value;

    if (!prof || !assignedProgram || !sub || !componentType || !loadCategory || !building || !room || !section) {
        showBanner('Please fill out all assignment fields.', 'error');
        return;
    }

    const faculty = facultyRegistry.find(f => f.name === prof || String(f.id) === String(prof));
    if (faculty && faculty.active === false) {
        showBanner(`Cannot assign load: ${faculty.name} is currently inactive and cannot be scheduled.`, 'error');
        return;
    }

    // Calculate time range
    const startMinutes = parseTimeStr(selectedTime);
    const endMinutes = startMinutes + Math.round(units * 60);

    if (startMinutes < 450 || endMinutes > 1260) {
        showBanner('Schedules must stay within 07:30 AM to 09:00 PM!', 'error');
        return;
    }

    const timeRangeStr = `${selectedTime} - ${formatTime(endMinutes)}`;

    const { subject: subjectData, loads: subjectLoads } = getCurrentSubjectLoadContext();
    if (!subjectData) {
        showBanner(`Subject details for ${sub} were not found under ${assignedProgram} (${section}).`, 'error');
        return;
    }
    const subjectHours = getSubjectHourParts(subjectData);
    const capacity = getSubjectScheduledComponents(subjectData, subjectLoads, currentLoadEditId);
    const showComponentError = (title, message) => {
        if (typeof showErrorModal === 'function') showErrorModal(title, message);
        else showBanner(message, 'error');
    };
    if (componentType === 'Lec' && units > capacity.remaining.lec) {
        showComponentError('Lecture Hours Limit Reached', `Lecture hours limit reached (${capacity.scheduled.lec}/${subjectHours.lec} hrs completed). Only ${capacity.remaining.lec} lecture hours remain.`);
        return;
    }
    if (componentType === 'Lab' && units > capacity.remaining.lab) {
        showComponentError('Laboratory Hours Limit Reached', `Laboratory hours limit reached (${capacity.scheduled.lab}/${subjectHours.lab} hrs completed). Only ${capacity.remaining.lab} laboratory hours remain.`);
        return;
    }
    if (componentType === 'Lec/Lab') {
        if (capacity.remaining.lec <= 0 || capacity.remaining.lab <= 0) {
            showComponentError('Combined Hours Not Available', `A combined Lec/Lab block requires remaining lecture and laboratory hours (${capacity.remaining.lec} Lec, ${capacity.remaining.lab} Lab remain).`);
            return;
        }
        const combinedRemaining = capacity.remaining.lec + capacity.remaining.lab;
        if (units !== combinedRemaining) {
            showComponentError('Combined Hours Must Match', `A Lec/Lab block must schedule all remaining components together: ${capacity.remaining.lec} Lec + ${capacity.remaining.lab} Lab = ${combinedRemaining} hours.`);
            return;
        }
    }

    // Validate professor workload limit checks
    const validation = canAssignLoad(prof, loadCategory, units, sy, semester, currentLoadEditId);
    if (!validation.allowed) {
        if (typeof showErrorModal === 'function') {
            showErrorModal('Load Limit Exceeded', validation.reason);
        } else {
            showBanner(`Cannot assign load: ${validation.reason}`, 'error');
        }
        return;
    }

    // Conflict detection (Professor, Room, and Section across ALL programs)
    const proposed = { start: startMinutes, end: endMinutes };
    const conflict = State.db.loads.find(l => {
        if (String(l.id) === String(currentLoadEditId)) return false;
        if (l.sy !== sy || String(l.semester || '1') !== String(semester)) return false;
        if (l.day !== selectedDay) return false;

        const other = parseTimeRange(l.time);
        if (!rangesOverlap(proposed, other)) return false;

        if (l.prof === prof) return true;
        if (l.room === room) return true;
        if (l.sec === section) return true;

        return false;
    });

    if (conflict) {
        let reason = 'Schedule conflict detected!';
        if (conflict.prof === prof) reason = `Conflict: ${prof} is already scheduled at this time (${conflict.sub} · ${conflict.sec})!`;
        else if (conflict.room === room) reason = `Conflict: Room ${room} is already booked at this time (${conflict.prof} · ${conflict.sec})!`;
        else if (conflict.sec === section) reason = `Conflict: Section ${section} is already scheduled at this time (${conflict.prof} · ${conflict.sub})!`;

        showBanner(reason, 'error');
        return;
    }

    const load = {
        id: currentLoadEditId || Date.now(),
        prof,
        sub,
        units,
        component_type: componentType,
        loadType: loadCategory,
        sec: section,
        room,
        building,
        day: selectedDay,
        time: timeRangeStr,
        sy,
        semester,
        program: assignedProgram
    };

    // Phase 4: Academic Aide schedule/workload modifications must pass through Academic Head approval
    if (typeof isAcademicHeadUser === 'function' && !isAcademicHeadUser()) {
        if (String(window.systemSettings?.schedule_locked) === 'true') {
            showBanner('Schedules are currently locked by the Academic Head.', 'error');
            return;
        }
        const requestType = currentLoadEditId ? 'load_edit' : 'load_add';
        const queued = queueApprovalAction(requestType, { load });
        if (!queued) return;
        clearFormSelection();
        showBanner(`Workload ${currentLoadEditId ? 'update' : 'assignment'} for ${prof} (${section} · ${sub}) sent to the Academic Head for approval.`, 'info');
        return;
    }

    const previousLoads = [...State.db.loads];
    if (currentLoadEditId) {
        const index = State.db.loads.findIndex(l => String(l.id) === String(currentLoadEditId));
        if (index !== -1) {
            State.db.loads[index] = load;
        } else {
            State.db.loads.push(load);
        }
    } else {
        State.db.loads.push(load);
    }

    try {
        await persistLoadToAPI(load);
        await persistState();
        clearFormSelection();
        populateModalSubjects();
        updateSelectedSubjectHours();
        updateProfessorWorkloadSummary();
        renderTimetableGrid();
        showBanner(`Workload assigned to ${prof} (${section} · ${sub})!`, 'success');
    } catch (error) {
        State.db.loads = previousLoads;
        showBanner(error?.message || 'Could not save the workload to the database.', 'error');
    }
}

// Bind load table & live-sync rendering wrappers to our professor calendar renderer
function renderLoadTable() {
    updateProfessorWorkloadSummary();
    renderTimetableGrid();
}

function renderFacultyLoadingPage() {
    updateProfessorWorkloadSummary();
    populateModalSubjects();
    renderTimetableGrid();
}
window.renderFacultyLoadingPage = renderFacultyLoadingPage;

// Initialize everything on DOMContentLoaded
document.addEventListener('DOMContentLoaded', function () {
    // 1. Bind top header listeners (Academic Year, Semester, Professor, Program Filter)
    const sySelect = document.getElementById('sy-selector');
    if (sySelect) {
        sySelect.onchange = (e) => handleGlobalSYChange(e.target.value);
    }

    const semesterSelect = document.getElementById('load-semester-selector');
    if (semesterSelect) {
        semesterSelect.onchange = (e) => handleGlobalSemesterChange(e.target.value);
    }

    const profSelect = document.getElementById('ld-prof');
    if (profSelect) {
        profSelect.onchange = () => handleGlobalProfessorChange();
    }

    const programFilterSelect = document.getElementById('load-program-selector');
    if (programFilterSelect) {
        programFilterSelect.onchange = (e) => handleGlobalProgramFilterChange(e.target.value);
    }

    // 2. Bind right-hand assignment panel listeners (Program, Section, Subject, Building)
    const assignProgramSelect = document.getElementById('ld-program');
    if (assignProgramSelect) {
        assignProgramSelect.onchange = (e) => handleAssignProgramChange(e.target.value);
    }

    const sectionSelect = document.getElementById('load-section-selector');
    if (sectionSelect) {
        sectionSelect.onchange = (e) => handleAssignSectionChange(e.target.value);
    }

    const subSelect = document.getElementById('ld-sub');
    if (subSelect) {
        subSelect.onchange = () => updateSelectedSubjectHours();
    }

    const buildingSelect = document.getElementById('ld-building');
    if (buildingSelect) {
        buildingSelect.onchange = updateRoomByBuilding;
    }

    // 3. Initialize dropdowns and render grid once database has loaded
    function runInitialization() {
        initGlobalDropdowns();
        renderTimetableGrid();
    }

    if (window.State && window.State.isLoaded) {
        runInitialization();
    } else {
        document.addEventListener('appStateLoaded', runInitialization);
    }

    // 4. React to faculty active/inactive status changes across tabs/modules
    window.addEventListener('facultyStatusChanged', () => {
        updateProfessorDropdown();
        updateLoadCategoryDropdown();
        updatePreferredHints();
        updateProfessorWorkloadSummary();
        renderTimetableGrid();
    });
});
