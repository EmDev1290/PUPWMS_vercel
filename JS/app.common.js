
// Global Cloud API Router (Directs cloud frontend traffic to Render backend)
const CLOUD_BACKEND_URL = 'https://pupwms-vercel.onrender.com';
const BACKEND_URL = (typeof window !== 'undefined' && window.location && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'))
    ? ''
    : CLOUD_BACKEND_URL;

if (typeof window !== 'undefined' && BACKEND_URL && window.fetch) {
    const _originalFetch = window.fetch;
    window.fetch = function (input, init) {
        try {
            if (typeof input === 'string') {
                if (input.startsWith('/api')) {
                    input = BACKEND_URL + input;
                } else if (input.startsWith('api/')) {
                    input = BACKEND_URL + '/' + input;
                }
            } else if (input instanceof URL && input.pathname.startsWith('/api')) {
                input = new URL(BACKEND_URL + input.pathname + input.search);
            } else if (typeof Request !== 'undefined' && input instanceof Request && input.url.startsWith('/api')) {
                input = new Request(BACKEND_URL + input.url, init);
            }
        } catch (e) {
            console.warn('API router proxy warning:', e);
        }
        return _originalFetch.call(this, input, init);
    };
}

const TEMP_DATABASE = window.TEMP_DATABASE || null;
const facultyRegistry = TEMP_DATABASE?.facultyRegistry || [];
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>'"]/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
    }[character]));
}

function normalizeProgramCode(name) {
    if (!name) return '';
    const s = String(name).toUpperCase().trim();
    if (s.includes('INFORMATION TECHNOLOGY') || s === 'BSIT' || s === 'IT') return 'BSIT';
    if (s.includes('COMPUTER ENGINEERING') || s === 'BSCPE' || s === 'BSCP' || s === 'COE' || s === 'CPE') return 'BSCPE';
    if (s.includes('HOSPITALITY') || s === 'BSHM' || s === 'HM') return 'BSHM';
    if (s.includes('OFFICE ADMINISTRATION') || s === 'BSOA' || s === 'OA') return 'BSOA';
    if (s.includes('GENERAL EDUCATION') || s.includes('GEN-ED') || s.includes('GEN ED') || s === 'GENED') return 'GEN-ED';
    return s;
}

function matchesProgram(facultyProgramStr, targetProgram) {
    if (!facultyProgramStr || !targetProgram) return false;
    const targetCode = normalizeProgramCode(targetProgram);
    const assignedCodes = String(facultyProgramStr)
        .split(',')
        .map(p => normalizeProgramCode(p.trim()));
    return assignedCodes.includes(targetCode);
}

function isFacultyActive(f) {
    if (!f) return false;
    if (f.active === false || f.active === 0 || f.active === '0' || f.active === 'false' || f.active === 'inactive') return false;
    return true;
}

function findSubjectInfo(subjectName, programName) {
    if (!subjectName || !State || !State.db || !State.db.programs) return null;
    const cleanSub = String(subjectName).replace(/^\[\s*BRIDGING\s*\]\s*/i, '').trim().toLowerCase();

    // Check in specified program first
    if (programName && State.db.programs[programName]) {
        const prog = State.db.programs[programName];
        if (Array.isArray(prog.bridgingSubjects)) {
            const found = prog.bridgingSubjects.find(s => (s.name || '').trim().toLowerCase() === cleanSub);
            if (found) return found;
        }
        if (prog.subjects) {
            for (const y of Object.keys(prog.subjects)) {
                for (const sem of Object.keys(prog.subjects[y] || {})) {
                    const found = (prog.subjects[y][sem] || []).find(s => (s.name || '').trim().toLowerCase() === cleanSub);
                    if (found) return found;
                }
            }
        }
    }

    // Check across all programs
    for (const pKey of Object.keys(State.db.programs)) {
        const prog = State.db.programs[pKey];
        if (Array.isArray(prog.bridgingSubjects)) {
            const found = prog.bridgingSubjects.find(s => (s.name || '').trim().toLowerCase() === cleanSub);
            if (found) return found;
        }
        if (prog.subjects) {
            for (const y of Object.keys(prog.subjects)) {
                for (const sem of Object.keys(prog.subjects[y] || {})) {
                    const found = (prog.subjects[y][sem] || []).find(s => (s.name || '').trim().toLowerCase() === cleanSub);
                    if (found) return found;
                }
            }
        }
    }
    return null;
}

function getSubjectBridgingStatus(programName, subjectName) {
    if (!subjectName) return false;
    const subStr = String(subjectName);
    if (/\[\s*BRIDGING\s*\]/i.test(subStr) || /\bbridging\b/i.test(subStr)) return true;
    const info = findSubjectInfo(subjectName, programName);
    if (info) return !!info.is_bridging;
    return false;
}

function getLoadSubjectHours(load) {
    if (!load) return { lec: 0, lab: 0, units: 0, componentType: 'Lec' };
    const componentType = load.component_type || 'Lec';
    let lec = load.lec_units ?? load.lec;
    let lab = load.lab_units ?? load.lab;

    if (lec == null && lab == null) {
        const subInfo = findSubjectInfo(load.sub, load.program);
        if (subInfo) {
            lec = subInfo.lec_units ?? subInfo.lec;
            lab = subInfo.lab_units ?? subInfo.lab;
        }
    }

    let numLec = Number(lec) || 0;
    let numLab = Number(lab) || 0;
    let totalUnits = (numLec + numLab) > 0 ? (numLec + numLab) : (Number(load.units) || 3);

    if (numLec === 0 && numLab === 0) {
        if (componentType === 'Lab') {
            numLab = totalUnits;
        } else if (componentType === 'Lec/Lab') {
            numLec = Math.ceil(totalUnits / 2);
            numLab = Math.floor(totalUnits / 2);
        } else {
            numLec = totalUnits;
        }
    }

    return {
        lec: numLec,
        lab: numLab,
        units: totalUnits,
        componentType
    };
}

function formatBuildingRoom(load) {
    if (!load) return 'Room TBA';
    const room = (load.room || '').trim();
    const bldg = (load.building || '').trim();
    if (bldg && room) {
        if (room.toLowerCase().startsWith(bldg.toLowerCase())) return room;
        return `${bldg} - ${room}`;
    }
    return room || bldg || 'Room TBA';
}

// RE-ORGANIZED DESIGNATION RANK SELECTION STRATEGY
const designationOptions = [
    "None (Regular Faculty Line)",
    "Campus Director",
    "Program Chairperson - Information Technology (IT)",
    "Program Chairperson - Hospitality Management (HM)",
    "Program Chairperson - Computer Engineering (COE)",
    "Laboratory Custodian Coordinator",
    "Area Sector Coordinator"
];

// PROFESSOR CLASSIFICATION SYSTEM WITH LOAD DISTRIBUTION RULES
const CLASSIFICATION_SYSTEM = {
    'Designee': {
        ranks: [
            { label: 'Instructor (Mr./Ms.)', value: 'instructor' },
            { label: 'Assistant Professor (Asst. Prof)', value: 'asst_prof' },
            { label: 'Associate Professor (Assoc Prof)', value: 'assoc_prof' },
            { label: 'Professor (Prof)', value: 'prof' },
            { label: 'University Professor (UNIV Prof)', value: 'univ_prof' }
        ],
        loadLimits: {
            'Regular Load': 6,
            'Part-Time Load': 12,
            'Temporary Substitute Load': 'flexible'
        },
        totalMaxLoad: 45,
        minWeeklyLoad: 42
    },
    'Regular': {
        ranks: [
            { label: 'Instructor (Mr./Ms.)', value: 'instructor' },
            { label: 'Assistant Professor (Asst. Prof)', value: 'asst_prof' },
            { label: 'Associate Professor (Assoc Prof)', value: 'assoc_prof' },
            { label: 'Professor (Prof)', value: 'prof' },
            { label: 'University Professor (UNIV Prof)', value: 'univ_prof' }
        ],
        loadLimits: {
            'Regular Load': 15,
            'Part-Time Load': 12,
            'Temporary Substitute Load': 'flexible'
        },
        totalMaxLoad: 45,
        minWeeklyLoad: 42
    },
    'Part-Time': {
        ranks: [
            { label: 'Listing (Lecturer)', value: 'listing' },
            { label: 'Exchange (Lecturer)', value: 'exchange' },
            { label: 'Special (Lecturer)', value: 'special' },
            { label: 'Part-Time (Lecturer)', value: 'part_time' },
            { label: 'Assistant (Lecturer)', value: 'assistant' },
            { label: 'Associate (Lecturer)', value: 'associate' },
            { label: 'Professorial (Lecturer)', value: 'professorial' }
        ],
        loadLimits: {
            'Part-Time Load': 12,
            'Temporary Substitute Load': 'flexible'
        },
        totalMaxLoad: 45,
        minWeeklyLoad: 42
    },
    'Director': {
        ranks: [
            { label: 'Campus Director', value: 'campus_director' }
        ],
        loadLimits: {
            'Regular Load': 3,
            'Part-time Load': 12,
            'Temporary Substitute Load': 'flexible'
        },
        totalMaxLoad: 45,
        minWeeklyLoad: 42
    }
};

// INSTITUTIONAL GLOBAL UNIT LOADING CEILING DATABASE MAP
const workloadDatabase = [
    { facultyId: "prof-jefferson", program: "HM", courseCode: "PATHFIT 1", units: 3 },
    { facultyId: "prof-jefferson", program: "IT", courseCode: "PATHFIT 1", units: 3 },
    { facultyId: "prof-jefferson", program: "COE", courseCode: "PATHFIT 1", units: 3 },
    { facultyId: "prof-jefferson", program: "IT", courseCode: "CC102 (Computer Programming)", units: 3 },
    { facultyId: "prof-delacruz", program: "IT", courseCode: "IT311 (Database Systems)", units: 3 },
    { facultyId: "prof-santos", program: "COE", courseCode: "COE412 (Microprocessor Systems)", units: 4 }
];

const GLOBAL_MAX_LOAD_CAP = 45;

// FIXED INITIAL PARAMETER SETTERS
const State = {
    activeProgram: 'Information Technology',
    subjectSemesterFilter: 'All',
    facultyTypeFilter: 'All',
    facultyFilter: 'all',          // Tracks classification: 'all', 'regular', 'designee', 'part-time'
    facultyStatusFilter: 'all',    // Tracks status toggle: 'all', 'active', 'inactive'
    db: TEMP_DATABASE?.db || {
        schoolYears: [],
        rooms: [],
        buildings: [],
        programs: {},
        loads: [],
        noClassDays: {}
    }
};

window.State = State;
window.facultyRegistry = facultyRegistry;
window.TEMP_DATABASE = TEMP_DATABASE;
window.designationOptions = designationOptions;
window.CLASSIFICATION_SYSTEM = CLASSIFICATION_SYSTEM;
window.workloadDatabase = workloadDatabase;
window.GLOBAL_MAX_LOAD_CAP = GLOBAL_MAX_LOAD_CAP;

const Days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// STRICT 30-MINUTE INTERVAL GENERATOR RECONCILIATOR
function generateTimeStarts(start = '07:00 AM', end = '09:00 PM', slotMinutes = 30) {
    const slots = [];
    function toMinutes(t) {
        const [time, period] = t.split(' ');
        let [h, m] = time.split(':').map(Number);
        if (period === 'PM' && h !== 12) h += 12;
        if (period === 'AM' && h === 12) h = 0;
        return h * 60 + m;
    }
    let s = toMinutes(start);
    const e = toMinutes(end);
    for (let t = s; t <= e; t += slotMinutes) {
        const period = t >= 720 ? 'PM' : 'AM';
        let h = Math.floor(t / 60);
        const m = t % 60;
        if (h === 0) h = 12;
        if (h > 12) h -= 12;
        slots.push(`${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')} ${period}`);
    }
    return slots;
}

const TimeStarts = generateTimeStarts('07:30 AM', '08:30 PM', 30);
const PreferredTimeRanges = [
    '07:30 AM - 09:30 AM',
    '10:00 AM - 12:00 PM',
    '12:30 PM - 02:30 PM',
    '03:00 PM - 05:00 PM',
    '05:30 PM - 07:30 PM',
    '07:00 PM - 09:00 PM'
];

let currentLoadEditId = null;

function getAllSubjectNames() {
    const names = new Set();
    Object.values(State.db.programs || {}).forEach(program => {
        Object.values(program.subjects || {}).forEach(year => {
            Object.values(year || {}).forEach(sem => {
                (sem || []).forEach(sub => {
                    if (sub && sub.name) names.add(sub.name);
                });
            });
        });
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
}

function getSubjectHourParts(subject = {}) {
    let lecture = subject.lec_units ?? subject.lec ?? subject.lectureHours;
    let lab = subject.lab_units ?? subject.lab ?? subject.labHours;
    if (lecture === undefined && lab === undefined) {
        const subName = typeof subject === 'string' ? subject : subject?.name;
        if (subName && typeof findSubjectInfo === 'function') {
            const info = findSubjectInfo(subName, State.activeProgram);
            if (info && (info.lec_units !== undefined || info.lab_units !== undefined)) {
                lecture = info.lec_units ?? info.lec;
                lab = info.lab_units ?? info.lab;
            }
        }
    }
    if (lecture === undefined && lab === undefined) {
        return { lec: Number(subject.units) || 0, lab: 0, units: Number(subject.units) || 0 };
    }
    const lec = Number(lecture) || 0;
    const labHours = Number(lab) || 0;
    return { lec, lab: labHours, units: (lec + labHours) > 0 ? (lec + labHours) : (Number(subject.units) || 0) };
}

function getSubjectScheduledComponents(subject, loads = [], excludeLoadId = null) {
    const totals = getSubjectHourParts(subject);
    const scheduled = { lec: 0, lab: 0 };
    const orderedLoads = [...loads]
        .filter(load => String(load.id) !== String(excludeLoadId))
        .sort((first, second) => Number(first.id) - Number(second.id));

    orderedLoads.forEach(load => {
        const hours = Math.max(0, Number(load.units) || 0);
        const component = load.component_type || load.componentType || 'Lec/Lab';
        if (component === 'Lec') {
            scheduled.lec += hours;
        } else if (component === 'Lab') {
            scheduled.lab += hours;
        } else {
            const lecRemaining = Math.max(0, totals.lec - scheduled.lec);
            const lecUsed = Math.min(lecRemaining, hours);
            scheduled.lec += lecUsed;
            scheduled.lab += Math.min(Math.max(0, totals.lab - scheduled.lab), hours - lecUsed);
        }
    });

    return {
        scheduled,
        remaining: {
            lec: Math.max(0, totals.lec - scheduled.lec),
            lab: Math.max(0, totals.lab - scheduled.lab)
        },
        total: totals.units
    };
}
if (typeof window !== 'undefined') {
    window.getSubjectScheduledComponents = getSubjectScheduledComponents;
}

function getPreferredSubjectOptions(selected = '', includeNone = false) {
    const subjects = getAllSubjectNames();
    const selectedArray = Array.isArray(selected)
        ? selected
        : selected ? selected.split(',').map(s => s.trim()).filter(Boolean) : [];

    const options = [];
    if (includeNone) {
        const noneSelected = selectedArray.length === 0;
        options.push(`<option value="" ${noneSelected ? 'selected' : ''}>None</option>`);
    }

    options.push(...subjects.map(name => {
        const isSelected = selectedArray.includes(name);
        return `<option value="${name}" ${isSelected ? 'selected' : ''}>${name}${isSelected ? ' (Preferred)' : ''}</option>`;
    }));

    return options.join('');
}

function getPreferredDayOptions(selected = '') {
    return ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(day => `
        <option value="${day}" ${day === selected ? 'selected' : ''}>${day || 'Choose day'}</option>`
    ).join('');
}

function getPreferredTimeSlots(startMinutes = 7 * 60, endMinutes = 22 * 60) {
    const slots = [];
    for (let m = startMinutes; m < endMinutes; m += 30) {
        slots.push({
            start: m,
            end: m + 30,
            label: `${formatTime(m)} - ${formatTime(m + 30)}`
        });
    }
    return slots;
}

function getPreferredTimeOptions(selected = '') {
    const slots = getPreferredTimeSlots();
    return ['<option value="">Choose time range</option>']
        .concat(slots.map(s => `<option value="${s.label}" ${s.label === selected ? 'selected' : ''}>${s.label}</option>`))
        .join('');
}

function formatPreferredTime(day, range) {
    if (!day) return '';
    if (!range) return day;
    return `${day} ${range}`;
}

function parsePreferredTimeEntries(preferredTimes) {
    if (!preferredTimes || !preferredTimes.trim()) return [];
    return preferredTimes.split(',').map(item => item.trim()).filter(Boolean);
}

function preferredTimeSlotsByDay(entries) {
    const slotsByDay = new Map();
    entries.forEach(entry => {
        const separatorIndex = entry.indexOf(' ');
        if (separatorIndex < 0) return;
        const day = entry.slice(0, separatorIndex).trim();
        const range = entry.slice(separatorIndex + 1).trim();
        const [startText, endText] = range.split(' - ');
        if (!startText || !endText) return;

        let start, end;
        try {
            start = parseTimeStr(startText);
            end = parseTimeStr(endText);
        } catch (error) {
            return;
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;

        const daySlots = slotsByDay.get(day) || new Set();
        for (let slotStart = start; slotStart < end; slotStart += 30) {
            daySlots.add(slotStart);
        }
        slotsByDay.set(day, daySlots);
    });
    return slotsByDay;
}

function preferredTimeEntriesFromSlots(slotsByDay) {
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const entries = [];
    days.forEach(day => {
        const starts = [...(slotsByDay.get(day) || [])].sort((a, b) => a - b);
        if (!starts.length) return;

        let rangeStart = starts[0];
        let previous = starts[0];
        starts.slice(1).forEach(start => {
            if (start !== previous + 30) {
                entries.push(`${day} ${formatTime(rangeStart)} - ${formatTime(previous + 30)}`);
                rangeStart = start;
            }
            previous = start;
        });
        entries.push(`${day} ${formatTime(rangeStart)} - ${formatTime(previous + 30)}`);
    });
    return entries;
}

function renderPreferredIntervalBoxes(containerId, day, currentEntries = []) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!day) {
        container.innerHTML = '<div class="col-span-full py-2 text-xs text-slate-400 italic">Select a Preferred Day to see 30-min intervals.</div>';
        return;
    }
    const slots = getPreferredTimeSlots();
    const selectedSlots = preferredTimeSlotsByDay(currentEntries).get(day) || new Set();

    container.innerHTML = slots.map(slot => {
        const isChecked = selectedSlots.has(slot.start);
        return `
            <label class="flex items-center gap-1.5 p-1.5 rounded-lg border text-xs cursor-pointer select-none transition-all ${isChecked ? 'bg-red-50 border-red-300 text-red-900 font-semibold' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}">
                <input type="checkbox" class="pref-interval-slot h-3.5 w-3.5 rounded accent-[#7f0000]" value="${slot.start}" ${isChecked ? 'checked' : ''} onchange="this.parentElement.className = this.checked ? 'flex items-center gap-1.5 p-1.5 rounded-lg border text-xs cursor-pointer select-none transition-all bg-red-50 border-red-300 text-red-900 font-semibold' : 'flex items-center gap-1.5 p-1.5 rounded-lg border text-xs cursor-pointer select-none transition-all bg-white border-slate-200 text-slate-700 hover:bg-slate-50'">
                <span class="text-[11px]">${slot.label}</span>
            </label>
        `;
    }).join('');
}

function renderPreferredTimeList(listId, entries = [], hiddenInputId) {
    const listContainer = document.getElementById(listId);
    const hiddenInput = document.getElementById(hiddenInputId);
    if (!listContainer) return;

    listContainer.innerHTML = entries.map(entry => {
        const [day, ...timeParts] = entry.split(' ');
        const time = timeParts.join(' ');
        return `
            <div class="inline-flex items-center gap-2 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-xs text-red-900 mr-2 mb-2 font-medium" data-day="${day}" data-time="${time}">
                <span>${day} ${time}</span>
                <button type="button" class="font-bold text-red-500 hover:text-red-800 ml-1">×</button>
            </div>`;
    }).join('');

    if (hiddenInput) {
        hiddenInput.value = entries.join(', ');
    }

    listContainer.querySelectorAll('button').forEach(button => {
        button.addEventListener('click', () => {
            const item = button.closest('[data-day][data-time]');
            if (!item) return;
            const removedDay = item.dataset.day;
            const removedTime = item.dataset.time;
            item.remove();
            if (hiddenInput) {
                const remaining = Array.from(listContainer.querySelectorAll('[data-day][data-time]'))
                    .map(el => `${el.dataset.day} ${el.dataset.time}`);
                hiddenInput.value = remaining.join(', ');

                // Refresh interval checkboxes if currently showing the removed day
                const editDaySelect = document.getElementById('faculty-update-pref-day');
                if (editDaySelect && editDaySelect.value === removedDay) {
                    renderPreferredIntervalBoxes('faculty-update-pref-intervals', removedDay, remaining);
                }
                const newDaySelect = document.getElementById('new-faculty-pref-day');
                if (newDaySelect && newDaySelect.value === removedDay) {
                    renderPreferredIntervalBoxes('new-faculty-pref-intervals', removedDay, remaining);
                }
            }
        });
    });
}

function applyPreferredIntervalSelection(daySelectId, containerId, listId, hiddenInputId) {
    const day = document.getElementById(daySelectId)?.value;
    const container = document.getElementById(containerId);
    const hiddenInput = document.getElementById(hiddenInputId);
    if (!day) return showBanner('Please select a Preferred Day first.', 'error');
    if (!container || !hiddenInput) return;

    const selectedStarts = [...container.querySelectorAll('.pref-interval-slot:checked')]
        .map(cb => Number(cb.value))
        .filter(Number.isFinite);

    if (!selectedStarts.length) {
        return showBanner('Please check at least one 30-minute interval.', 'error');
    }

    // Update slots for the selected day
    const currentEntries = parsePreferredTimeEntries(hiddenInput.value);
    const slotsByDay = preferredTimeSlotsByDay(currentEntries);
    slotsByDay.set(day, new Set(selectedStarts));

    const mergedEntries = preferredTimeEntriesFromSlots(slotsByDay);
    renderPreferredTimeList(listId, mergedEntries, hiddenInputId);
    renderPreferredIntervalBoxes(containerId, day, mergedEntries);
    showBanner(`Preferred time for ${day} updated (${mergedEntries.filter(e => e.startsWith(day)).join(', ')}).`, 'success');
}

function populateNewFacultyPreferredDropdowns() {
    const subjectSelect = document.getElementById('new-faculty-pref-subjects');
    if (subjectSelect) subjectSelect.innerHTML = getPreferredSubjectOptions('');
    const daySelect = document.getElementById('new-faculty-pref-day');
    if (daySelect) {
        daySelect.innerHTML = getPreferredDayOptions('');
        daySelect.onchange = () => {
            renderPreferredIntervalBoxes('new-faculty-pref-intervals', daySelect.value, parsePreferredTimeEntries(document.getElementById('new-faculty-pref-times-hidden')?.value || ''));
        };
    }
    renderPreferredIntervalBoxes('new-faculty-pref-intervals', daySelect ? daySelect.value : '', []);
    renderPreferredTimeList('new-faculty-pref-time-list', [], 'new-faculty-pref-times-hidden');
    const addButton = document.getElementById('new-faculty-pref-time-add');
    if (addButton) {
        addButton.onclick = () => applyPreferredIntervalSelection('new-faculty-pref-day', 'new-faculty-pref-intervals', 'new-faculty-pref-time-list', 'new-faculty-pref-times-hidden');
    }
}

function parsePreferredTimeComponents(preferredTimes = '') {
    const entries = parsePreferredTimeEntries(preferredTimes);
    if (entries.length === 0) return { day: '', time: '' };
    const [firstEntry] = entries;
    const [day, ...timeParts] = firstEntry.split(' ');
    return { day: day || '', time: timeParts.join(' ') || '' };
}

function populateFacultyEditPreferredDropdowns(faculty) {
    const subjectSelect = document.getElementById('faculty-update-pref-subjects');
    if (subjectSelect) subjectSelect.innerHTML = getPreferredSubjectOptions(faculty.preferredSubjects || '', true);

    const currentEntries = parsePreferredTimeEntries(faculty.preferredTimes || '');
    const { day } = parsePreferredTimeComponents(faculty.preferredTimes || '');
    const daySelect = document.getElementById('faculty-update-pref-day');
    if (daySelect) {
        daySelect.innerHTML = getPreferredDayOptions(day);
        daySelect.onchange = () => {
            renderPreferredIntervalBoxes('faculty-update-pref-intervals', daySelect.value, parsePreferredTimeEntries(document.getElementById('faculty-update-pref-times-hidden')?.value || ''));
        };
    }

    renderPreferredIntervalBoxes('faculty-update-pref-intervals', day, currentEntries);
    renderPreferredTimeList('faculty-update-pref-time-list', currentEntries, 'faculty-update-pref-times-hidden');

    const addButton = document.getElementById('faculty-update-pref-time-add');
    if (addButton) {
        addButton.onclick = () => applyPreferredIntervalSelection('faculty-update-pref-day', 'faculty-update-pref-intervals', 'faculty-update-pref-time-list', 'faculty-update-pref-times-hidden');
    }
}

function parseTimeStr(timeStr) {
    const [time, period] = timeStr.split(' ');
    let [hours, minutes] = time.split(':').map(Number);
    if (period === 'PM' && hours !== 12) hours += 12;
    if (period === 'AM' && hours === 12) hours = 0;
    return hours * 60 + minutes;
}

function formatTime(minutes) {
    const normalizedMinutes = minutes % 1440;
    const period = normalizedMinutes >= 720 ? 'PM' : 'AM';
    let h = Math.floor(normalizedMinutes / 60);
    const m = normalizedMinutes % 60;
    h = h % 12;
    if (h === 0) h = 12;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')} ${period}`;
}

// STRICT ALIGNED SYSTEM TITLE RESOLVER FOR CATEGORIZATION MAPS
function getTitleLabel(f) {
    if (!f) return 'PROFESSOR';
    const empType = (f.employmentType || '').toUpperCase();
    const designation = (f.baseDesignation || '').toUpperCase();

    // Condition 1: Rule for Part-Timers (Always output exactly "PROFESSOR")
    if (empType.includes('PART-TIME') || empType.includes('PARTTIME')) {
        return 'PROFESSOR';
    }

    // Condition 2: Regular & Designee parsing matrices matches
    if (designation.includes('UNIVERSITY PROFESSOR') || designation.includes('UNIV. PROF')) return 'UNIV. PROF';
    if (designation.includes('ASSOCIATE PROFESSOR') || designation.includes('ASSC. PROF')) return 'ASSC. PROF';
    if (designation.includes('ASSISTANT PROFESSOR') || designation.includes('ASST. PROF')) return 'ASST. PROF';
    if (designation.includes('PROFESSOR') || designation.includes('PROF')) return 'PROF';
    if (designation.includes('INSTRUCTOR')) return 'INSTRUCTOR';

    return 'INSTRUCTOR'; // System structural fallback default
}

// CLASSIFICATION LOAD MANAGEMENT SYSTEM
function getLoadLimitsForFaculty(faculty) {
    if (!faculty || !faculty.classification) return null;
    const classification = CLASSIFICATION_SYSTEM[faculty.classification];
    if (!classification) return null;
    return {
        loadLimits: classification.loadLimits,
        totalMaxLoad: classification.totalMaxLoad
    };
}

function getAvailableLoadTypes(faculty) {
    if (!faculty) return [];
    if (faculty.classification === 'Part-Time') {
        return ['Part-Time Load', 'Temporary Substitute Load'];
    }
    return Object.keys(CLASSIFICATION_SYSTEM[faculty.classification]?.loadLimits || {});
}

// canAssignLoad is defined near renderLoadTable - see below


function getClassificationRankLabel(classification, rank) {
    const config = CLASSIFICATION_SYSTEM[classification];
    if (!config || !config.ranks) return rank;
    const rankObj = config.ranks.find(r => r.value === rank);
    return rankObj ? rankObj.label : rank;
}


function getTimeRange(start, units) {
    const startMinutes = parseTimeStr(start);
    const endMinutes = startMinutes + Math.round(units * 60);
    return `${start} - ${formatTime(endMinutes)}`;
}

function parseTimeRange(range) {
    let start = parseTimeStr(`${range.split(' - ')[0]}`);
    let end = parseTimeStr(`${range.split(' - ')[1]}`);

    if (end === 0 && start > 0) {
        end = 1440;
    }
    if (end < start) {
        end += 1440;
    }
    return { start, end };
}

function rangesOverlap(a, b) {
    return a.start < b.end && b.start < a.end;
}

function findConflict(day, target, prof, room, sec, ignoreLoadId = null) {
    if (!day || !target || !prof || !room || !sec) return null;
    return State.db.loads.find(l => {
        if (ignoreLoadId && l.id === ignoreLoadId) return false;
        if (l.day !== day) return false;
        const other = parseTimeRange(l.time);
        if (!rangesOverlap(target, other)) return false;
        if (l.prof === prof) return true;
        if (l.room === room) return true;
        if (l.sec === sec) return true;
        return false;
    }) || null;
}

function getRoomsByBuilding(building) {
    if (!building || building === 'All') return getAllRoomNames();
    return State.db.rooms.filter(room => {
        if (typeof room === 'string') {
            return false;
        }
        return room.building === building;
    }).map(room => room.name);
}

function getAllRoomNames() {
    return State.db.rooms.map(room => typeof room === 'string' ? room : room.name);
}

function isLoginPagePath() {
    if (typeof window === 'undefined') return false;
    const p = (window.location.pathname || '').toLowerCase();
    const file = p.split('/').pop() || '';
    return file === '' || file === 'index.html';
}

function isJwtTokenExpired(token) {
    if (!token || typeof token !== 'string') return true;
    try {
        const parts = token.split('.');
        if (parts.length !== 3) return true;
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(atob(base64));
        if (!payload || !payload.exp) return false;
        return (payload.exp * 1000) <= Date.now();
    } catch (_) {
        return true;
    }
}

function clearSensitiveClientCaches() {
    try { sessionStorage.removeItem('loggedInUser'); } catch (_) { }
    try { sessionStorage.removeItem('schedulerData'); } catch (_) { }
    try { localStorage.removeItem('schedulerData'); } catch (_) { }
    try { localStorage.removeItem('pendingApprovals'); } catch (_) { }
    try { localStorage.removeItem('approvalHistory'); } catch (_) { }
    try {
        const keysToDelete = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && (k.startsWith('pup_class_pres_') || k === 'schedulerData')) {
                keysToDelete.push(k);
            }
        }
        keysToDelete.forEach(k => localStorage.removeItem(k));
    } catch (_) { }
}
window.clearSensitiveClientCaches = clearSensitiveClientCaches;

function enforceAuthenticatedRoute() {
    if (typeof window === 'undefined' || isLoginPagePath()) return true;
    const user = getCurrentUserFromSession();
    if (!user || !user.token || isJwtTokenExpired(user.token)) {
        clearSensitiveClientCaches();
        const reason = user && user.token ? 'session_expired' : 'auth_required';
        window.location.replace(`index.html?reason=${reason}`);
        return false;
    }
    return true;
}

// Immediately enforce authentication before confidential page data can render
if (typeof window !== 'undefined' && !isLoginPagePath()) {
    try {
        const rawUser = sessionStorage.getItem('loggedInUser');
        const parsedUser = rawUser ? JSON.parse(rawUser) : null;
        if (!parsedUser || !parsedUser.token || isJwtTokenExpired(parsedUser.token)) {
            clearSensitiveClientCaches();
            window.location.replace(`index.html?reason=${parsedUser?.token ? 'session_expired' : 'auth_required'}`);
        }
    } catch (_) {
        clearSensitiveClientCaches();
        window.location.replace('index.html?reason=auth_required');
    }
}

function logClientAuditEvent(action, category = 'Data Export', target = '', details = '') {
    try {
        const user = getCurrentUserFromSession();
        if (!user || !user.token) return;
        fetch('/api/audit-logs/client', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ action, category, target, details })
        }).catch(() => { });
    } catch (_) { }
}
window.logClientAuditEvent = logClientAuditEvent;

function getAuthHeaders() {
    const userStr = sessionStorage.getItem('loggedInUser');
    if (userStr) {
        try {
            const user = JSON.parse(userStr);
            if (user.token) {
                return {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${user.token}`
                };
            }
        } catch (e) { }
    }
    return { 'Content-Type': 'application/json' };
}

async function persistState() {
    State.db.facultyRegistry = facultyRegistry;
    localStorage.setItem('activeProgram', State.activeProgram);
    // RA 10173: Keep confidential faculty/schedule cache in sessionStorage only (never persistent localStorage)
    try {
        sessionStorage.setItem('schedulerData', JSON.stringify({ ...State.db, facultyRegistry }));
        localStorage.removeItem('schedulerData');
    } catch (_) { }

    const activeAcademicYear = State.db.schoolYears?.[0] || '';
    if (activeAcademicYear) {
        localStorage.setItem('activeAcademicYear', activeAcademicYear);
    }
}

async function persistLoadToAPI(loadEntry) {
    try {
        const response = await fetch('/api/loads', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(loadEntry)
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(errorText || 'Failed to save load');
        }

        return true;
    } catch (error) {
        console.error('Unable to persist load to API:', error);
        throw error;
    }
}

async function deleteLoadFromAPI(loadId) {
    try {
        const response = await fetch(`/api/loads/${loadId}`, {
            method: 'DELETE',
            headers: getAuthHeaders()
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(errorText || 'Failed to delete load');
        }

        return true;
    } catch (error) {
        console.error('Unable to delete load from API:', error);
        throw error;
    }
}

async function updateFacultyAPI(facultyObj) {
    try {
        const response = await fetch('/api/faculty', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(facultyObj)
        });

        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(errorText || 'Failed to update faculty via API');
        }

        return true;
    } catch (err) {
        console.error('API Error:', err);
        throw err;
    }
}

async function updateFacultyStatusAPI(facultyId, isActive) {
    try {
        const response = await fetch(`/api/faculty/${encodeURIComponent(facultyId)}/status`, {
            method: 'PATCH',
            headers: getAuthHeaders(),
            body: JSON.stringify({ active: isActive })
        });
        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(errorText || 'Failed to update faculty status');
        }
        return await response.json();
    } catch (err) {
        console.error('API Error in updateFacultyStatusAPI:', err);
        throw err;
    }
}
async function loadSavedState() {
    const savedAcademicYear = localStorage.getItem('activeAcademicYear');
    const savedProgram = localStorage.getItem('activeProgram');

    // Do not attempt to fetch confidential state without an authenticated token
    const currentUser = getCurrentUserFromSession();
    if (!currentUser || !currentUser.token) {
        return;
    }

    try {
        const response = await fetch('/api/initial-state', {
            headers: getAuthHeaders(),
            cache: 'no-store'
        });
        if (response.status === 401) {
            clearSensitiveClientCaches();
            if (!isLoginPagePath()) {
                window.location.replace('index.html?reason=session_expired');
            }
            return;
        }
        if (response.ok) {
            const data = await response.json();
            State.db.schoolYears = data.db.schoolYears || State.db.schoolYears;
            State.db.rooms = data.db.rooms || State.db.rooms;
            State.db.buildings = data.db.buildings || State.db.buildings;
            State.db.programs = data.db.programs || State.db.programs;
            State.db.loads = Array.isArray(data.db.loads) ? data.db.loads : [];
            State.db.noClassDays = data.db.noClassDays || State.db.noClassDays;

            if (savedAcademicYear && State.db.schoolYears.includes(savedAcademicYear)) {
                State.db.schoolYears = [savedAcademicYear, ...State.db.schoolYears.filter(sy => sy !== savedAcademicYear)];
            }

            // Restore faculty registry with any new faculty that was added
            if (data.facultyRegistry && Array.isArray(data.facultyRegistry)) {
                facultyRegistry.splice(0, facultyRegistry.length, ...data.facultyRegistry);
            }
        }
    } catch (error) {
        console.warn('Unable to load database state, using session fallback', error);

        // Fallback to sessionStorage only (RA 10173: never read persistent localStorage PII)
        const saved = sessionStorage.getItem('schedulerData');
        if (saved) {
            try {
                const savedData = JSON.parse(saved);
                State.db.schoolYears = savedData.schoolYears || State.db.schoolYears;
                State.db.rooms = savedData.rooms || State.db.rooms;
                State.db.buildings = savedData.buildings || State.db.buildings;
                State.db.programs = savedData.programs || State.db.programs;
                State.db.loads = Array.isArray(savedData.loads) ? savedData.loads : [];
                State.db.noClassDays = savedData.noClassDays || State.db.noClassDays;
                if (savedData.facultyRegistry && Array.isArray(savedData.facultyRegistry)) {
                    facultyRegistry.splice(0, facultyRegistry.length, ...savedData.facultyRegistry);
                }
            } catch (e) {
                console.warn('Unable to parse fallback saved scheduler data', e);
            }
        }
    }

    if (savedAcademicYear && State.db.schoolYears.includes(savedAcademicYear)) {
        State.db.schoolYears = [savedAcademicYear, ...State.db.schoolYears.filter(sy => sy !== savedAcademicYear)];
    }

    if (savedProgram && State.db.programs[savedProgram]) {
        State.activeProgram = savedProgram;
    }
}

function showBanner(message, type = 'info', timeout = 4000) {
    try {
        let existing = document.getElementById('app-banner');
        if (existing) existing.remove();
        const banner = document.createElement('div');
        banner.id = 'app-banner';
        const base = 'fixed top-6 left-1/2 -translate-x-1/2 z-50 max-w-3xl w-[90%] rounded-2xl p-3 shadow-lg text-sm font-medium';
        const color = type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : type === 'error' ? 'bg-red-50 text-red-800 border border-red-200' : 'bg-slate-50 text-slate-800 border border-slate-200';
        banner.className = `${base} ${color}`;
        banner.innerText = message;
        document.body.appendChild(banner);
        setTimeout(() => { banner.classList.add('opacity-0'); setTimeout(() => banner.remove(), 300); }, timeout);
    } catch (e) { }
}

function showErrorModal(title, message) {
    const modalId = 'dynamic-error-modal';
    let existing = document.getElementById(modalId);
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = modalId;
    overlay.className = 'fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[100] flex items-center justify-center p-4 opacity-0 transition-opacity duration-300';

    overlay.innerHTML = `
        <div class="bg-white rounded-3xl w-full max-w-xl shadow-2xl overflow-hidden scale-95 transition-transform duration-300 relative">
            <div class="p-10 text-center">
                <div class="mx-auto w-20 h-20 bg-red-100 rounded-full flex items-center justify-center mb-6">
                    <svg xmlns="http://www.w3.org/2000/svg" class="w-10 h-10 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                </div>
                <h3 class="text-2xl font-bold text-gray-900 mb-4">${title}</h3>
                <p class="text-lg text-gray-600 leading-relaxed">${message}</p>
                <div class="mt-8">
                    <button onclick="document.getElementById('${modalId}').remove()" class="w-full px-6 py-4 bg-red-600 hover:bg-red-700 text-white rounded-2xl text-base font-bold transition shadow-md">
                        Understood
                    </button>
                </div>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);

    // Trigger animations
    requestAnimationFrame(() => {
        overlay.classList.remove('opacity-0');
        overlay.querySelector('div').classList.remove('scale-95');
    });
}

const PASSWORD_POLICY_HINT = 'Must be 8+ characters with uppercase (A-Z), lowercase (a-z), number (0-9), and special character (!@#$...).';

function validatePassword(password) {
    if (!password || typeof password !== 'string') {
        return { valid: false, message: 'Password is required.' };
    }
    if (password.length < 8) {
        return { valid: false, message: 'Password must be at least 8 characters long.' };
    }
    if (password.length > 128) {
        return { valid: false, message: 'Password must not exceed 128 characters.' };
    }
    if (!/[A-Z]/.test(password)) {
        return { valid: false, message: 'Password must include at least one uppercase letter (A-Z).' };
    }
    if (!/[a-z]/.test(password)) {
        return { valid: false, message: 'Password must include at least one lowercase letter (a-z).' };
    }
    if (!/[0-9]/.test(password)) {
        return { valid: false, message: 'Password must include at least one number (0-9).' };
    }
    if (!/[^A-Za-z0-9\s]/.test(password)) {
        return { valid: false, message: 'Password must include at least one special character (e.g., !@#$%^&*).' };
    }
    if (/\s/.test(password)) {
        return { valid: false, message: 'Password must not contain spaces.' };
    }
    return { valid: true };
}

const LOGIN_LOCK_INFO_KEY = 'loginLockInfo';
const MAX_FAILED_LOGINS = 5;
const LOGIN_LOCK_DURATION_MS = 120000;

function getLoginLockInfo() {
    const raw = sessionStorage.getItem(LOGIN_LOCK_INFO_KEY);
    if (!raw) return { failedAttempts: 0, lockoutUntil: 0 };
    try {
        const info = JSON.parse(raw);
        return {
            failedAttempts: Number(info.failedAttempts || 0),
            lockoutUntil: Number(info.lockoutUntil || 0)
        };
    } catch (e) {
        return { failedAttempts: 0, lockoutUntil: 0 };
    }
}

function setLoginLockInfo(info) {
    sessionStorage.setItem(LOGIN_LOCK_INFO_KEY, JSON.stringify(info));
}

function resetLoginLockInfo() {
    sessionStorage.removeItem(LOGIN_LOCK_INFO_KEY);
}

function getLoginElements() {
    return {
        button: document.getElementById('login-button'),
        username: document.getElementById('login-user'),
        password: document.getElementById('login-pass'),
        error: document.getElementById('login-error')
    };
}

function renderLoginLockState() {
    const info = getLoginLockInfo();
    const now = Date.now();
    const { button, username, password, error } = getLoginElements();
    if (info.lockoutUntil && info.lockoutUntil > now) {
        const secondsLeft = Math.ceil((info.lockoutUntil - now) / 1000);
        if (button) button.disabled = true;
        if (username) username.disabled = true;
        if (password) password.disabled = true;
        if (error) {
            error.innerText = `Too many failed attempts. Try again in ${secondsLeft} second${secondsLeft === 1 ? '' : 's'}.`;
            error.classList.remove('hidden');
        }
        window.setTimeout(renderLoginLockState, 500);
        return;
    }

    if (button) button.disabled = false;
    if (username) username.disabled = false;
    if (password) password.disabled = false;
    if (info.lockoutUntil) {
        resetLoginLockInfo();
    }
    if (error) {
        error.classList.add('hidden');
    }
}

function recordLoginFailure(message) {
    const info = getLoginLockInfo();
    info.failedAttempts = (info.failedAttempts || 0) + 1;
    if (info.failedAttempts >= MAX_FAILED_LOGINS) {
        info.lockoutUntil = Date.now() + LOGIN_LOCK_DURATION_MS;
    }
    setLoginLockInfo(info);
    renderLoginLockState();
    const { error } = getLoginElements();
    if (error) {
        if (info.lockoutUntil && info.lockoutUntil > Date.now()) {
            error.innerText = `Too many failed attempts. Login locked for ${Math.ceil(LOGIN_LOCK_DURATION_MS / 1000)} seconds.`;
        } else {
            error.innerText = `${message} (${info.failedAttempts}/${MAX_FAILED_LOGINS})`;
        }
        error.classList.remove('hidden');
    }
}

async function attemptLogin() {
    const user = document.getElementById('login-user')?.value.trim();
    const pass = document.getElementById('login-pass')?.value.trim();
    const errMsg = document.getElementById('login-error');

    if (user) {
        try { sessionStorage.setItem('lastAttemptedLoginUser', user); } catch (_) { }
    }

    const lockInfo = getLoginLockInfo();
    if (lockInfo.lockoutUntil && lockInfo.lockoutUntil > Date.now()) {
        renderLoginLockState();
        return;
    }

    if (!user || !pass) {
        if (errMsg) {
            errMsg.innerText = "Please enter both username and password.";
            errMsg.classList.remove('hidden');
        }
        return;
    }

    try {
        const response = await fetch('/api/login', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ username: user, password: pass })
        });

        if (response.ok) {
            const data = await response.json();
            clearSensitiveClientCaches();
            sessionStorage.setItem('loggedInUser', JSON.stringify({
                username: data.username,
                displayName: data.displayName,
                role: data.role,
                token: data.token
            }));
            resetLoginLockInfo();
            if (errMsg) errMsg.classList.add('hidden');
            window.location.href = 'dashboard.html';
        } else {
            const data = await response.json().catch(() => ({}));
            if (response.status === 429 && data.retryAfterSeconds) {
                setLoginLockInfo({
                    failedAttempts: MAX_FAILED_LOGINS,
                    lockoutUntil: Date.now() + (Number(data.retryAfterSeconds) * 1000)
                });
                renderLoginLockState();
            } else {
                recordLoginFailure(data.error || "Invalid username or password.");
            }
        }
    } catch (err) {
        console.error('Login request failed', err);
        recordLoginFailure('Unable to login. Please try again later.');
    }
}

function openForgotPasswordModal() {
    let prefilledUsername = document.getElementById('login-user')?.value.trim() || '';
    if (!prefilledUsername) {
        try {
            prefilledUsername = sessionStorage.getItem('lastAttemptedLoginUser') || '';
        } catch (_) { }
    }

    openModal({
        title: 'Forgot Password',
        submitLabel: 'Reset Password',
        body: `
            <div class="space-y-4">
                <div id="forgot-password-error" class="hidden rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"></div>
                <div id="forgot-password-success" class="hidden rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700"></div>
                <div>
                    <label class="block text-sm font-semibold text-slate-700 mb-2">Username</label>
                    <input id="forgot-password-username" type="text" autocomplete="username" value="${escapeHtml(prefilledUsername)}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" placeholder="Enter your username" />
                </div>
                <div>
                    <label class="block text-sm font-semibold text-slate-700 mb-2">ID Number</label>
                    <input id="forgot-password-id" type="text" autocomplete="off" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" placeholder="Enter your ID Number" />
                </div>
                <div>
                    <label class="block text-sm font-semibold text-slate-700 mb-2">New Password</label>
                    <input id="forgot-password-new" type="password" autocomplete="new-password" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" placeholder="8+ chars, A-Z, a-z, 0-9 & symbol" />
                    <p class="text-[11px] text-slate-500 mt-1">${PASSWORD_POLICY_HINT}</p>
                </div>
                <div>
                    <label class="block text-sm font-semibold text-slate-700 mb-2">Confirm New Password</label>
                    <input id="forgot-password-confirm" type="password" autocomplete="new-password" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" placeholder="Repeat your new password" />
                </div>
                <p class="text-xs text-slate-500">For account security, use this only for your own account. Contact an Academic Head if you do not know your ID Number.</p>
            </div>
        `,
        onSubmit: async () => {
            const username = document.getElementById('forgot-password-username')?.value.trim();
            const idNumber = document.getElementById('forgot-password-id')?.value.trim();
            const newPassword = document.getElementById('forgot-password-new')?.value;
            const confirmation = document.getElementById('forgot-password-confirm')?.value;
            const error = document.getElementById('forgot-password-error');
            const success = document.getElementById('forgot-password-success');

            if (error) error.classList.add('hidden');
            if (success) success.classList.add('hidden');
            if (!username || !idNumber || !newPassword || !confirmation) {
                if (error) {
                    error.textContent = 'Username, ID Number, and new password fields are all required.';
                    error.classList.remove('hidden');
                }
                return;
            }
            const passwordValidation = validatePassword(newPassword);
            if (!passwordValidation.valid) {
                if (error) {
                    error.textContent = passwordValidation.message;
                    error.classList.remove('hidden');
                }
                return;
            }
            if (newPassword !== confirmation) {
                if (error) {
                    error.textContent = 'The password confirmation does not match.';
                    error.classList.remove('hidden');
                }
                return;
            }

            const submitButton = document.getElementById('global-modal-submit');
            if (submitButton) submitButton.disabled = true;
            try {
                const response = await fetch('/api/forgot-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, idNumber, newPassword })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Unable to reset password.');
                closeModal();
                if (data.pendingApproval) {
                    showBanner(data.message || 'Password reset request submitted! Please wait for Academic Head approval.', 'info', 6000);
                } else {
                    showBanner(data.message || 'Password reset successfully. You can now log in with your new password.', 'success');
                }
            } catch (err) {
                if (error) {
                    error.textContent = err.message || 'Unable to reset password.';
                    error.classList.remove('hidden');
                }
                if (submitButton) submitButton.disabled = false;
            }
        }
    });

    // Focus ID Number immediately if Username was auto-filled
    setTimeout(() => {
        const targetField = prefilledUsername
            ? document.getElementById('forgot-password-id')
            : document.getElementById('forgot-password-username');
        if (targetField) targetField.focus();
    }, 50);
}

window.openForgotPasswordModal = openForgotPasswordModal;

async function logout(reason = '') {
    try {
        const headers = getAuthHeaders();
        if (headers.Authorization) {
            await fetch('/api/logout', {
                method: 'POST',
                headers,
                keepalive: true
            }).catch(() => undefined);
        }
    } catch (_) { }
    clearSensitiveClientCaches();
    window.location.replace(reason ? `index.html?reason=${encodeURIComponent(reason)}` : 'index.html');
}
window.logout = logout;

function getCurrentUserFromSession() {
    const userStr = sessionStorage.getItem('loggedInUser');
    if (!userStr) return null;
    try {
        return JSON.parse(userStr);
    } catch (e) {
        return null;
    }
}

function isAcademicHeadUser() {
    const user = getCurrentUserFromSession();
    if (!user) return false;
    const role = String(user.role || '').toLowerCase();
    const username = String(user.username || '').toLowerCase();
    return role.includes('head') || role.includes('academic head') || username === 'head_pq';
}

function isAcademicAideUser() {
    const user = getCurrentUserFromSession();
    if (!user) return false;
    const role = String(user.role || '').toLowerCase();
    const username = String(user.username || '').toLowerCase();
    return role.includes('aide') || role.includes('academic aide') || username === 'aide_pq';
}

async function deleteFacultyFromAPI(facultyId) {
    const response = await fetch(`/api/faculty/${encodeURIComponent(facultyId)}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
    });
    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to delete faculty');
    }
    return response.json();
}

window._pendingResourceWrites = window._pendingResourceWrites || 0;

async function parseApiErrorMessage(response, fallback) {
    try {
        const text = await response.text();
        if (!text) return fallback;
        try {
            const parsed = JSON.parse(text);
            return parsed.error || parsed.message || fallback;
        } catch (_) {
            return text;
        }
    } catch (_) {
        return fallback;
    }
}

function syncProgramBridgingSubjects(program) {
    if (!program) return;
    const bridging = [];
    Object.values(program.subjects || {}).forEach(yearObj => {
        Object.values(yearObj || {}).forEach(semArr => {
            (Array.isArray(semArr) ? semArr : []).forEach(sub => {
                if (sub && sub.is_bridging) bridging.push(sub);
            });
        });
    });
    program.bridgingSubjects = bridging;
}

async function createProgramAPI(name) {
    window._pendingResourceWrites++;
    try {
        const response = await fetch('/api/programs', {
            method: 'POST', headers: getAuthHeaders(),
            body: JSON.stringify({ name })
        });
        if (!response.ok) throw new Error(await parseApiErrorMessage(response, 'Failed to add program'));
        return response.json();
    } finally {
        window._pendingResourceWrites = Math.max(0, window._pendingResourceWrites - 1);
    }
}

async function renameProgramAPI(oldName, newName) {
    window._pendingResourceWrites++;
    try {
        const response = await fetch('/api/programs/rename', {
            method: 'PATCH', headers: getAuthHeaders(),
            body: JSON.stringify({ old_name: oldName, new_name: newName })
        });
        if (!response.ok) throw new Error(await parseApiErrorMessage(response, 'Failed to rename program'));
        return response.json();
    } finally {
        window._pendingResourceWrites = Math.max(0, window._pendingResourceWrites - 1);
    }
}

async function createSectionAPI(programName, sectionName) {
    window._pendingResourceWrites++;
    try {
        const response = await fetch('/api/sections', {
            method: 'POST', headers: getAuthHeaders(),
            body: JSON.stringify({ program_name: programName, section_name: sectionName })
        });
        if (!response.ok) throw new Error(await parseApiErrorMessage(response, 'Failed to add section'));
        return response.json();
    } finally {
        window._pendingResourceWrites = Math.max(0, window._pendingResourceWrites - 1);
    }
}

async function deleteSectionAPI(programName, sectionName) {
    window._pendingResourceWrites++;
    try {
        const response = await fetch('/api/sections', {
            method: 'DELETE', headers: getAuthHeaders(),
            body: JSON.stringify({ program_name: programName, section_name: sectionName })
        });
        if (!response.ok) throw new Error(await parseApiErrorMessage(response, 'Failed to delete section'));
        return response.json();
    } finally {
        window._pendingResourceWrites = Math.max(0, window._pendingResourceWrites - 1);
    }
}

async function createSubjectAPI(payload) {
    window._pendingResourceWrites++;
    try {
        const response = await fetch('/api/subjects', {
            method: 'POST', headers: getAuthHeaders(), body: JSON.stringify(payload)
        });
        if (!response.ok) throw new Error(await parseApiErrorMessage(response, 'Failed to add subject'));
        return response.json();
    } finally {
        window._pendingResourceWrites = Math.max(0, window._pendingResourceWrites - 1);
    }
}

async function updateSubjectAPI(payload) {
    window._pendingResourceWrites++;
    try {
        const response = await fetch('/api/subjects', {
            method: 'PATCH', headers: getAuthHeaders(), body: JSON.stringify(payload)
        });
        if (!response.ok) throw new Error(await parseApiErrorMessage(response, 'Failed to update subject'));
        return response.json();
    } finally {
        window._pendingResourceWrites = Math.max(0, window._pendingResourceWrites - 1);
    }
}

async function deleteSubjectAPI(payload) {
    window._pendingResourceWrites++;
    try {
        const response = await fetch('/api/subjects', {
            method: 'DELETE', headers: getAuthHeaders(), body: JSON.stringify(payload)
        });
        if (!response.ok) throw new Error(await parseApiErrorMessage(response, 'Failed to delete subject'));
        return response.json();
    } finally {
        window._pendingResourceWrites = Math.max(0, window._pendingResourceWrites - 1);
    }
}

window._inFlightApprovalIds = window._inFlightApprovalIds || new Set();
window._lastKnownApprovalSnapshot = null;
window._crossDeviceSyncStarted = false;

function getPendingApprovals() {
    try {
        const raw = localStorage.getItem('pendingApprovals');
        return raw ? JSON.parse(raw) : [];
    } catch (e) {
        return [];
    }
}

function savePendingApprovals(items) {
    localStorage.setItem('pendingApprovals', JSON.stringify(items));
}

function getApprovalHistory() {
    try {
        const raw = localStorage.getItem('approvalHistory');
        return raw ? JSON.parse(raw) : [];
    } catch (e) {
        return [];
    }
}

function saveApprovalHistory(items) {
    localStorage.setItem('approvalHistory', JSON.stringify(items.slice(-100)));
}

function recordApprovalHistory(item, status) {
    const history = getApprovalHistory();
    const existingIndex = history.findIndex(entry => entry.id === item.id);
    const entry = {
        ...item,
        status,
        updatedAt: new Date().toISOString()
    };
    if (existingIndex === -1) history.push(entry);
    else history[existingIndex] = entry;
    saveApprovalHistory(history);
}

async function persistApprovalToServer(item) {
    const user = getCurrentUserFromSession();
    if (!user?.token) return;
    window._inFlightApprovalIds.add(item.id);
    try {
        const response = await fetch('/api/request-history', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({
                id: item.id,
                type: item.type,
                requestedBy: item.requestedBy,
                requestedByUsername: item.requestedByUsername,
                remarks: item.remarks || '',
                summary: approvalHistorySummary(item),
                status: 'Pending',
                payload: item.payload || {}
            })
        });
        if (!response.ok) {
            const errText = await response.text().catch(() => '');
            throw new Error(errText || `HTTP ${response.status}`);
        }
    } catch (err) {
        console.error('Unable to sync change request to server:', err);
        showBanner('Change request saved locally, but failed to sync to cloud. Please check your connection.', 'error');
    } finally {
        window._inFlightApprovalIds.delete(item.id);
    }
}

async function updateApprovalStatusOnServer(itemId, status) {
    const user = getCurrentUserFromSession();
    if (!user?.token || !itemId) return;
    try {
        if (status === 'Approved') {
            const res = await fetch(`/api/request-history/${encodeURIComponent(itemId)}/approve`, {
                method: 'POST',
                headers: getAuthHeaders()
            });
            if (!res.ok) throw new Error(await parseApiErrorMessage(res, 'Failed to approve request'));
            return;
        }
        if (status === 'Rejected') {
            const res = await fetch(`/api/request-history/${encodeURIComponent(itemId)}/reject`, {
                method: 'POST',
                headers: getAuthHeaders()
            });
            if (!res.ok) throw new Error(await parseApiErrorMessage(res, 'Failed to reject request'));
            return;
        }
        await fetch(`/api/request-history/${encodeURIComponent(itemId)}/status`, {
            method: 'PATCH',
            headers: getAuthHeaders(),
            body: JSON.stringify({ status })
        });
    } catch (err) {
        console.warn(`Unable to sync status "${status}" for request ${itemId}:`, err);
    }
}

function rerenderActivePageViews() {
    try {
        if (typeof populateSyDropdown === 'function') populateSyDropdown();
        if (typeof renderFacultyStatusPage === 'function') renderFacultyStatusPage();
        if (typeof renderDashboard === 'function') renderDashboard();
        if (typeof renderProgramResources === 'function') renderProgramResources();
        if (typeof renderRoomManagement === 'function') renderRoomManagement();
        if (typeof renderFacultyProfilePage === 'function') renderFacultyProfilePage();
        if (typeof renderFacultyLoadingPage === 'function') renderFacultyLoadingPage();
        if (typeof renderFacultyWorkloadsPage === 'function') renderFacultyWorkloadsPage();
        if (typeof renderSectionTimetablesPage === 'function') renderSectionTimetablesPage();
        if (typeof renderRoomSchedulesPage === 'function') renderRoomSchedulesPage();
    } catch (err) {
        console.warn('Live page re-render warning:', err);
    }
}

async function refreshLivePageData() {
    if (window._liveStateRefreshInProgress || (window._pendingResourceWrites || 0) > 0) return;
    window._liveStateRefreshInProgress = true;
    try {
        await loadSavedState();
        if ((window._pendingResourceWrites || 0) === 0) {
            rerenderActivePageViews();
        }
    } catch (err) {
        console.warn('Live state refresh warning:', err);
    } finally {
        window._liveStateRefreshInProgress = false;
    }
}
window.refreshLivePageData = refreshLivePageData;

async function syncApprovalsFromServer(options = {}) {
    const { notify = false, forceRerenderModal = false } = options;
    const user = getCurrentUserFromSession();
    if (!user?.token) return getPendingApprovals();
    if (window._approvalSyncInProgress) return getPendingApprovals();

    window._approvalSyncInProgress = true;
    try {
        const response = await fetch('/api/request-history', {
            headers: getAuthHeaders()
        });
        if (!response.ok) return getPendingApprovals();
        const data = await response.json();
        const serverRecords = Array.isArray(data?.records) ? data.records : [];

        // Keep any newly created local item whose POST is still in-flight
        const localPending = getPendingApprovals();
        const serverIds = new Set(serverRecords.map(r => String(r.id)));
        const inFlightOnly = localPending.filter(item =>
            window._inFlightApprovalIds.has(item.id) && !serverIds.has(String(item.id))
        );

        const normalizedServer = serverRecords.map(r => ({
            id: String(r.id),
            type: r.type,
            payload: r.payload || {},
            requestedBy: r.requestedBy || 'Academic Aide',
            requestedByUsername: r.requestedByUsername || '',
            remarks: r.remarks || '',
            summary: r.summary || '',
            status: r.status || 'Pending',
            createdAt: r.createdAt || new Date().toISOString(),
            updatedAt: r.updatedAt || r.createdAt || new Date().toISOString()
        }));

        const allHistoryAsc = [...normalizedServer].reverse();
        inFlightOnly.forEach(item => {
            allHistoryAsc.push({ ...item, status: 'Pending', updatedAt: item.createdAt });
        });

        const nextPending = [
            ...normalizedServer.filter(r => r.status === 'Pending').reverse(),
            ...inFlightOnly
        ];

        const prevSnapshot = window._lastKnownApprovalSnapshot;
        const nextStatusMap = new Map(allHistoryAsc.map(r => [String(r.id), r.status]));
        const nextPendingIds = new Set(nextPending.map(r => String(r.id)));

        savePendingApprovals(nextPending);
        saveApprovalHistory(allHistoryAsc);
        updateApprovalButtonState();

        let stateChangedExternally = false;

        if (prevSnapshot && notify) {
            if (isAcademicHeadUser()) {
                const newPendingItems = nextPending.filter(item => !prevSnapshot.pendingIds.has(String(item.id)));
                if (newPendingItems.length > 0) {
                    showBanner(
                        newPendingItems.length === 1
                            ? `New change request received from ${newPendingItems[0].requestedBy || 'Academic Aide'}!`
                            : `${newPendingItems.length} new change requests received for approval!`,
                        'info',
                        5000
                    );
                }
            } else if (isAcademicAideUser()) {
                const currentUsername = String(user.username || '').toLowerCase();
                let approvedCount = 0;
                let rejectedCount = 0;
                allHistoryAsc.forEach(item => {
                    const prevStatus = prevSnapshot.statusMap.get(String(item.id));
                    const isMine = !item.requestedByUsername || String(item.requestedByUsername).toLowerCase() === currentUsername;
                    if (isMine && prevStatus === 'Pending' && item.status === 'Approved') {
                        approvedCount++;
                        stateChangedExternally = true;
                    } else if (isMine && prevStatus === 'Pending' && item.status === 'Rejected') {
                        rejectedCount++;
                    }
                });
                if (approvedCount > 0) {
                    showBanner(
                        approvedCount === 1
                            ? 'Your change request was approved by the Academic Head! Updating view...'
                            : `${approvedCount} of your change requests were approved! Updating view...`,
                        'success',
                        5000
                    );
                } else if (rejectedCount > 0) {
                    showBanner(
                        rejectedCount === 1
                            ? 'Your change request was rejected by the Academic Head.'
                            : `${rejectedCount} of your change requests were rejected.`,
                        'info',
                        5000
                    );
                }
            }
        }

        const pendingListChanged = !prevSnapshot ||
            prevSnapshot.pendingIds.size !== nextPendingIds.size ||
            [...nextPendingIds].some(id => !prevSnapshot.pendingIds.has(id));
        const historyStatusChanged = !prevSnapshot ||
            prevSnapshot.statusMap.size !== nextStatusMap.size ||
            [...nextStatusMap.entries()].some(([id, st]) => prevSnapshot.statusMap.get(id) !== st);

        window._lastKnownApprovalSnapshot = {
            pendingIds: nextPendingIds,
            statusMap: nextStatusMap
        };

        // Live-update open approval or history modals if data changed
        if ((pendingListChanged || forceRerenderModal) && document.getElementById('approval-queue-modal-body')) {
            renderApprovalQueueModalBody();
        }
        if ((historyStatusChanged || forceRerenderModal) && document.getElementById('approval-history-modal-body')) {
            renderApprovalHistoryModalBody();
        }

        if (stateChangedExternally) {
            await refreshLivePageData();
        }

        return nextPending;
    } catch (err) {
        console.warn('Cross-device approval sync warning:', err);
        return getPendingApprovals();
    } finally {
        window._approvalSyncInProgress = false;
    }
}
window.syncApprovalsFromServer = syncApprovalsFromServer;

function startCrossDeviceSync() {
    if (window._crossDeviceSyncStarted) return;
    if (!getCurrentUserFromSession()?.token) return;
    window._crossDeviceSyncStarted = true;

    // Poll change requests every 5 seconds while tab is visible
    setInterval(() => {
        if (document.visibilityState === 'visible' && getCurrentUserFromSession()?.token) {
            syncApprovalsFromServer({ notify: true });
        }
    }, 5000);

    // Refresh main database state every 15 seconds when no modal/form input is actively open
    setInterval(() => {
        if (document.visibilityState !== 'visible' || !getCurrentUserFromSession()?.token) return;
        const modalRoot = document.getElementById('global-modal-root');
        const isModalOpen = modalRoot && !modalRoot.classList.contains('hidden');
        const activeTag = document.activeElement?.tagName;
        const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
        if (!isModalOpen && !isTyping) {
            refreshLivePageData();
        }
    }, 15000);

    // Instant sync when switching back to browser tab or unlocking mobile device
    window.addEventListener('focus', () => {
        if (getCurrentUserFromSession()?.token) {
            syncApprovalsFromServer({ notify: true });
        }
    });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && getCurrentUserFromSession()?.token) {
            syncApprovalsFromServer({ notify: true });
        }
    });
}

function normalizeRequestRemarks(value) {
    return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function queueApprovalAction(type, payload = {}) {
    const currentUser = getCurrentUserFromSession() || {};
    const currentUsername = currentUser.username || 'aide_pq';
    const currentDisplayName = currentUser.displayName || currentUsername || 'Academic Aide';

    if (!isAcademicHeadUser() && !payload.remarks && typeof window !== 'undefined' && window.prompt) {
        const remarkPrompt = window.prompt('Add an aide remark for the Academic Head before submitting this request (required):', '');
        if (remarkPrompt === null) {
            return null;
        }

        const remarks = normalizeRequestRemarks(remarkPrompt);
        if (!remarks) {
            showBanner('Aide remarks are required before submitting a request.', 'error');
            return null;
        }

        payload.remarks = remarks;
    }

    const pending = getPendingApprovals();
    const item = {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        type,
        payload,
        requestedBy: currentDisplayName,
        requestedByUsername: currentUsername,
        remarks: normalizeRequestRemarks(payload.remarks || ''),
        createdAt: new Date().toISOString()
    };

    pending.push(item);
    savePendingApprovals(pending);
    recordApprovalHistory(item, 'Pending');
    updateApprovalButtonState();
    persistApprovalToServer(item);
    return item;
}

function requestFacultyStatusChange(facultyId, requestedActiveState) {
    const faculty = facultyRegistry.find(f => f.id === facultyId);
    if (!faculty) {
        showBanner('Faculty record not found.', 'error');
        return;
    }

    const actionText = requestedActiveState ? 'activate' : 'deactivate';
    const queued = queueApprovalAction('faculty_status', {
        facultyId: faculty.id,
        name: faculty.name,
        active: Boolean(requestedActiveState)
    });

    if (queued) {
        showBanner(`${faculty.name} status change to ${actionText} is pending Academic Head approval.`, 'info');
    }
    if (typeof renderFacultyStatusPage === 'function') {
        renderFacultyStatusPage();
    }
}

function updateApprovalButtonState() {
    const button = document.getElementById('changes-for-approval-button');
    const historyButton = document.getElementById('request-history-button');
    const approvals = getPendingApprovals();
    const historyIds = new Set(getApprovalHistory().map(item => item.id));
    approvals.forEach(item => {
        if (!historyIds.has(item.id)) recordApprovalHistory(item, 'Pending');
    });
    if (historyButton) {
        const isAide = isAcademicAideUser();
        historyButton.classList.toggle('hidden', !isAide);
        historyButton.setAttribute('aria-hidden', String(!isAide));
    }
    if (!button) return;
    const isHead = isAcademicHeadUser();
    if (!isHead) {
        button.classList.add('hidden');
        button.setAttribute('aria-hidden', 'true');
        return;
    }
    button.classList.remove('hidden');
    button.setAttribute('aria-hidden', 'false');
    button.innerHTML = approvals.length
        ? `<span class="inline-flex items-center gap-2"><i data-lucide="badge-check" class="w-4 h-4"></i>Changes for Approval (${approvals.length})</span>`
        : '<span class="inline-flex items-center gap-2"><i data-lucide="check-check" class="w-4 h-4"></i>Changes for Approval</span>';
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

async function applySingleApprovalItem(item) {
    if (item.type === 'faculty_status') {
        const faculty = facultyRegistry.find(f => f.id === item.payload.facultyId);
        const targetId = faculty ? faculty.id : item.payload.facultyId;
        const nextState = Boolean(item.payload.active);
        await updateFacultyStatusAPI(targetId, nextState);
        if (faculty) {
            faculty.active = nextState;
            if (!nextState) {
                State.db.loads = (State.db.loads || []).filter(load => load.prof !== faculty.name);
            }
        }
    } else if (item.type === 'faculty_delete') {
        const faculty = facultyRegistry.find(f => f.id === item.payload.facultyId);
        await deleteFacultyFromAPI(item.payload.facultyId);
        if (faculty) {
            const facultyIndex = facultyRegistry.indexOf(faculty);
            if (facultyIndex !== -1) facultyRegistry.splice(facultyIndex, 1);
            State.db.loads = (State.db.loads || []).filter(load => load.prof !== item.payload.name);
            Object.values(State.db.programs || {}).forEach(program => {
                if (program.profs) {
                    program.profs = program.profs.filter(name => name !== item.payload.name);
                }
            });
        }
    } else if (item.type === 'faculty_add') {
        await updateFacultyAPI(item.payload.faculty);
        const faculty = item.payload.faculty;
        if (!facultyRegistry.some(existing => existing.id === faculty.id)) facultyRegistry.push(faculty);
        (faculty.program || '').split(',').map(programName => programName.trim()).filter(Boolean).forEach(programName => {
            if (!State.db.programs[programName]) State.db.programs[programName] = { profs: [], sections: [], subjects: {} };
            if (!State.db.programs[programName].profs.includes(faculty.name)) State.db.programs[programName].profs.push(faculty.name);
        });
    } else if (item.type === 'faculty_edit') {
        await updateFacultyAPI(item.payload.faculty);
        const faculty = facultyRegistry.find(existing => existing.id === item.payload.facultyId);
        if (faculty) {
            const oldName = faculty.name;
            const oldProgram = faculty.program || '';
            Object.assign(faculty, item.payload.faculty);
            oldProgram.split(',').map(programName => programName.trim()).filter(Boolean).forEach(programName => {
                const program = State.db.programs[programName];
                if (program) program.profs = (program.profs || []).filter(name => name !== oldName);
            });
            (faculty.program || '').split(',').map(programName => programName.trim()).filter(Boolean).forEach(programName => {
                if (!State.db.programs[programName]) State.db.programs[programName] = { profs: [], sections: [], subjects: {} };
                const program = State.db.programs[programName];
                if (!program.profs.includes(faculty.name)) program.profs.push(faculty.name);
            });
        }
    } else if (item.type === 'section_add') {
        await createSectionAPI(item.payload.programName, item.payload.sectionName);
        const program = State.db.programs[item.payload.programName];
        if (program) {
            if (!Array.isArray(program.sections)) program.sections = [];
            if (!program.sections.includes(item.payload.sectionName)) program.sections.push(item.payload.sectionName);
        }
    } else if (item.type === 'section_delete') {
        await deleteSectionAPI(item.payload.programName, item.payload.sectionName);
        const program = State.db.programs[item.payload.programName];
        if (program) program.sections = (program.sections || []).filter(section => section !== item.payload.sectionName);
    } else if (item.type === 'subject_add') {
        await createSubjectAPI(item.payload.apiPayload);
        const program = State.db.programs[item.payload.programName];
        if (program) {
            if (!program.subjects) program.subjects = {};
            if (!program.subjects[item.payload.yearLevel]) program.subjects[item.payload.yearLevel] = {};
            if (!program.subjects[item.payload.yearLevel][item.payload.semester]) program.subjects[item.payload.yearLevel][item.payload.semester] = [];
            const apiP = item.payload.apiPayload || {};
            const lecUnits = Number(item.payload.lec_units ?? apiP.lec_units ?? item.payload.units) || 0;
            const labUnits = Number(item.payload.lab_units ?? apiP.lab_units ?? 0) || 0;
            const totalUnits = (lecUnits + labUnits) > 0 ? (lecUnits + labUnits) : (Number(item.payload.units ?? apiP.units) || 0);
            const isBridging = Boolean(item.payload.is_bridging ?? apiP.is_bridging);
            const targetArr = program.subjects[item.payload.yearLevel][item.payload.semester];
            const existingIdx = targetArr.findIndex(s => s.name === item.payload.subjectName);
            const nextSub = { name: item.payload.subjectName, lec_units: lecUnits, lab_units: labUnits, units: totalUnits, is_bridging: isBridging };
            if (existingIdx !== -1) targetArr[existingIdx] = nextSub;
            else targetArr.push(nextSub);
            syncProgramBridgingSubjects(program);
        }
    } else if (item.type === 'subject_edit') {
        await updateSubjectAPI(item.payload.apiPayload);
        const program = State.db.programs[item.payload.programName];
        const oldSubjects = program?.subjects?.[item.payload.oldYearLevel]?.[item.payload.oldSemester];
        const subject = oldSubjects?.find(entry => entry.name === item.payload.oldSubjectName);
        if (subject && oldSubjects) {
            oldSubjects.splice(oldSubjects.indexOf(subject), 1);
            if (oldSubjects.length === 0) delete program.subjects[item.payload.oldYearLevel][item.payload.oldSemester];
            if (Object.keys(program.subjects[item.payload.oldYearLevel] || {}).length === 0) delete program.subjects[item.payload.oldYearLevel];
        }
        if (program) {
            if (!program.subjects) program.subjects = {};
            if (!program.subjects[item.payload.yearLevel]) program.subjects[item.payload.yearLevel] = {};
            if (!program.subjects[item.payload.yearLevel][item.payload.semester]) program.subjects[item.payload.yearLevel][item.payload.semester] = [];
            const apiP = item.payload.apiPayload || {};
            const lecUnits = Number(item.payload.lec_units ?? apiP.lec_units ?? item.payload.units) || 0;
            const labUnits = Number(item.payload.lab_units ?? apiP.lab_units ?? 0) || 0;
            const totalUnits = (lecUnits + labUnits) > 0 ? (lecUnits + labUnits) : (Number(item.payload.units ?? apiP.units) || 0);
            const isBridging = Boolean(item.payload.is_bridging ?? apiP.is_bridging);
            program.subjects[item.payload.yearLevel][item.payload.semester].push({
                name: item.payload.subjectName,
                lec_units: lecUnits,
                lab_units: labUnits,
                units: totalUnits,
                is_bridging: isBridging
            });
            syncProgramBridgingSubjects(program);
        }
    } else if (item.type === 'subject_delete') {
        await deleteSubjectAPI(item.payload.apiPayload);
        const program = State.db.programs[item.payload.programName];
        const subjects = program?.subjects?.[item.payload.yearLevel]?.[item.payload.semester];
        if (subjects) {
            const subjectIndex = subjects.findIndex(entry => entry.name === item.payload.subjectName);
            if (subjectIndex !== -1) subjects.splice(subjectIndex, 1);
            if (subjects.length === 0) delete program.subjects[item.payload.yearLevel][item.payload.semester];
            if (Object.keys(program.subjects[item.payload.yearLevel] || {}).length === 0) delete program.subjects[item.payload.yearLevel];
            syncProgramBridgingSubjects(program);
        }
    } else if (item.type === 'room_add') {
        const response = await fetch('/api/rooms', {
            method: 'POST', headers: getAuthHeaders(),
            body: JSON.stringify({ name: item.payload.roomName, building: item.payload.building })
        });
        if (!response.ok) throw new Error(await response.text() || 'Failed to add room');
        if (!State.db.rooms.some(room => room.name === item.payload.roomName && room.building === item.payload.building)) {
            State.db.rooms.push({ name: item.payload.roomName, building: item.payload.building });
        }
    } else if (item.type === 'room_delete') {
        const response = await fetch('/api/rooms', {
            method: 'DELETE', headers: getAuthHeaders(),
            body: JSON.stringify({ name: item.payload.roomName })
        });
        if (!response.ok) throw new Error(await response.text() || 'Failed to delete room');
        State.db.rooms = State.db.rooms.filter(room => !(room.name === item.payload.roomName && room.building === item.payload.building));
    } else if ((item.type === 'load_add' || item.type === 'load_edit') && item.payload?.load) {
        const load = item.payload.load;
        await persistLoadToAPI(load);
        const existingIdx = (State.db.loads || []).findIndex(l => String(l.id) === String(load.id));
        if (existingIdx !== -1) State.db.loads[existingIdx] = load;
        else State.db.loads.push(load);
    } else if (item.type === 'load_delete') {
        const targetId = item.payload?.loadId || item.payload?.load?.id;
        if (!targetId) throw new Error('Missing target load ID');
        await deleteLoadFromAPI(targetId);
        State.db.loads = (State.db.loads || []).filter(l => String(l.id) !== String(targetId));
    } else if (item.type === 'file_delete' && item.payload?.fileName) {
        const response = await fetch('/api/delete-system-file', {
            method: 'DELETE',
            headers: getAuthHeaders(),
            body: JSON.stringify({ filename: item.payload.fileName })
        });
        if (!response.ok) throw new Error(await response.text() || 'Failed to delete file');
    } else if (item.type === 'database_scan') {
        const response = await fetch('/api/scan-system-files', {
            method: 'POST',
            headers: getAuthHeaders()
        });
        if (!response.ok) throw new Error(await response.text() || 'Failed to scan and sync database');
    }
}

function formatApprovalSummary(item) {
    const payload = item.payload || {};
    if (item.type === 'faculty_status') return `${payload.name || 'Faculty'} marked as ${payload.active ? 'Active' : 'Inactive'}`;
    if (item.type === 'faculty_delete') return `Delete faculty record: ${payload.name || 'Faculty'}`;
    if (item.type === 'faculty_add') return `Add faculty profile: ${payload.faculty?.name || 'Faculty'}`;
    if (item.type === 'faculty_edit') return `Edit faculty profile: ${payload.faculty?.name || 'Faculty'}`;
    if (item.type === 'section_add') return `Add section: ${payload.sectionName || 'Section'}`;
    if (item.type === 'section_delete') return `Delete section: ${payload.sectionName || 'Section'}`;
    if (item.type === 'subject_add') return `Add subject: ${payload.subjectName || 'Subject'}`;
    if (item.type === 'subject_edit') return `Edit subject: ${payload.subjectName || 'Subject'}`;
    if (item.type === 'subject_delete') return `Delete subject: ${payload.subjectName || 'Subject'}`;
    if (item.type === 'room_add') return `Add room: ${payload.roomName || 'Room'} (${payload.building || 'Building'})`;
    if (item.type === 'room_delete') return `Delete room: ${payload.roomName || 'Room'} (${payload.building || 'Building'})`;
    if (item.type === 'database_scan') return 'Database sync request';
    if (item.type === 'file_upload') return `File uploaded: ${payload.fileName || 'spreadsheet'}`;
    if (item.type === 'file_delete') return `File deleted: ${payload.fileName || 'spreadsheet'}`;
    return item.summary || 'System change request';
}

function renderApprovalQueueModalBody() {
    const container = document.getElementById('approval-queue-modal-body');
    if (!container) return;

    const approvals = getPendingApprovals();
    const submitBtn = document.getElementById('global-modal-submit');
    if (submitBtn) {
        submitBtn.textContent = approvals.length ? 'Approve All' : 'Close';
    }

    const toolbar = `
        <div class="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-3 py-2">
            <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>Live Cross-Device Sync</span>
            </span>
            <button type="button" id="refresh-approval-queue-btn" class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-950 bg-white hover:bg-slate-100 border border-slate-200 px-3 py-1 rounded-xl shadow-sm transition">
                <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                <span>Refresh</span>
            </button>
        </div>
    `;

    if (!approvals.length) {
        container.innerHTML = toolbar + `<div class="text-sm text-slate-500 text-center py-8 bg-slate-50 rounded-2xl border border-slate-200">There are no pending changes waiting for approval.</div>`;
    } else {
        const currentUsername = getCurrentUserFromSession()?.username || 'aide_pq';
        const rows = approvals.map((item, index) => {
            const summary = formatApprovalSummary(item);
            const requestedBy = item.requestedBy || 'Academic Aide';
            const dateStr = item.createdAt ? new Date(item.createdAt).toLocaleString() : '';
            const remarks = item.remarks ? `<div class="mt-2 text-[11px] text-slate-600"><span class="font-semibold">Aide remark:</span> ${escapeHtml(item.remarks)}</div>` : '<div class="mt-2 text-[11px] text-slate-500">No aide remark provided.</div>';
            const isCurrentRequester = !isAcademicHeadUser() && (item.requestedByUsername === currentUsername);

            return `
                <li class="flex flex-col sm:flex-row sm:items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                    <div>
                        <div class="text-xs font-semibold uppercase tracking-[0.15em] text-slate-400">#${index + 1} ${dateStr ? `&middot; ${escapeHtml(dateStr)}` : ''}</div>
                        <div class="text-sm font-semibold text-slate-800 mt-1">${escapeHtml(summary)}</div>
                        <div class="mt-1 text-[11px] text-slate-500">Requested by: ${escapeHtml(requestedBy)}</div>
                        ${remarks}
                    </div>
                    <div class="flex items-center gap-1.5 flex-shrink-0">
                        <span class="text-[10px] font-semibold uppercase text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-2 py-1">Pending</span>
                        ${isCurrentRequester
                    ? `<button type="button" data-cancel-approval-id="${escapeHtml(item.id)}" class="rounded-lg border border-orange-200 bg-white px-2.5 py-1 text-[10px] font-bold uppercase text-orange-700 hover:bg-orange-50">Cancel</button>`
                    : `<button type="button" data-approve-single-id="${escapeHtml(item.id)}" class="rounded-lg border border-emerald-200 bg-emerald-600 px-2.5 py-1 text-[10px] font-bold uppercase text-white hover:bg-emerald-700">Approve</button>
                               <button type="button" data-reject-approval-id="${escapeHtml(item.id)}" class="rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[10px] font-bold uppercase text-red-700 hover:bg-red-50">Reject</button>`}
                    </div>
                </li>
            `;
        }).join('');

        container.innerHTML = toolbar + `
            <p class="text-sm text-slate-600">Review pending change requests below. Approving them applies the changes immediately across all devices.</p>
            <ul class="space-y-3">${rows}</ul>
        `;
    }

    const refreshBtn = document.getElementById('refresh-approval-queue-btn');
    if (refreshBtn) {
        refreshBtn.onclick = () => syncApprovalsFromServer({ notify: false, forceRerenderModal: true });
    }
    container.querySelectorAll('[data-approve-single-id]').forEach(button => {
        button.addEventListener('click', () => approveSingleApprovalRequest(button.dataset.approveSingleId));
    });
    container.querySelectorAll('[data-reject-approval-id]').forEach(button => {
        button.addEventListener('click', () => rejectApprovalRequest(button.dataset.rejectApprovalId));
    });
    container.querySelectorAll('[data-cancel-approval-id]').forEach(button => {
        button.addEventListener('click', () => cancelApprovalRequest(button.dataset.cancelApprovalId));
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

async function approveSingleApprovalRequest(approvalId) {
    const pending = getPendingApprovals();
    const item = pending.find(entry => entry.id === approvalId);
    if (!item) return;

    try {
        await applySingleApprovalItem(item);
        recordApprovalHistory(item, 'Approved');
        await updateApprovalStatusOnServer(item.id, 'Approved');
        savePendingApprovals(pending.filter(entry => entry.id !== approvalId));
        await persistState();
        updateApprovalButtonState();
        await refreshLivePageData();
        renderApprovalQueueModalBody();
        showBanner('Change request approved and synced across devices.', 'success');
    } catch (error) {
        console.error('Unable to approve change request:', error);
        showBanner(`Failed to approve change request: ${error.message || 'Server error'}`, 'error');
    }
}

async function openApprovalQueueModal() {
    openModal({
        title: 'Changes for Approval',
        body: `<div id="approval-queue-modal-body" class="space-y-4"><div class="text-sm text-slate-400 text-center py-6 animate-pulse">Syncing latest change requests...</div></div>`,
        submitLabel: getPendingApprovals().length ? 'Approve All' : 'Close',
        onSubmit: async () => {
            const pending = getPendingApprovals();
            if (!pending.length) {
                closeModal();
                return;
            }

            const failed = [];
            for (const item of pending) {
                try {
                    await applySingleApprovalItem(item);
                    recordApprovalHistory(item, 'Approved');
                    await updateApprovalStatusOnServer(item.id, 'Approved');
                } catch (error) {
                    console.error(`Unable to approve ${item.type}:`, error);
                    failed.push(item);
                }
            }

            if (failed.length) {
                savePendingApprovals(failed);
                updateApprovalButtonState();
                showBanner('Some changes could not be applied. Please review and retry failing requests.', 'error');
            } else {
                savePendingApprovals([]);
                showBanner('Pending changes approved and synced across all devices.', 'success');
            }

            await persistState();
            updateApprovalButtonState();
            await refreshLivePageData();
            closeModal();
        }
    });

    renderApprovalQueueModalBody();
    await syncApprovalsFromServer({ notify: false, forceRerenderModal: true });
}

async function rejectApprovalRequest(approvalId) {
    const pending = getPendingApprovals();
    const rejected = pending.find(item => item.id === approvalId);
    if (!rejected) return;

    recordApprovalHistory(rejected, 'Rejected');
    savePendingApprovals(pending.filter(item => item.id !== approvalId));
    updateApprovalButtonState();
    await updateApprovalStatusOnServer(approvalId, 'Rejected');
    showBanner('Change request rejected.', 'info');
    if (document.getElementById('approval-queue-modal-body')) {
        renderApprovalQueueModalBody();
    }
}

async function cancelApprovalRequest(approvalId) {
    const pending = getPendingApprovals();
    const cancelled = pending.find(item => item.id === approvalId);
    if (!cancelled) return;

    recordApprovalHistory({ ...cancelled, status: 'Cancelled' }, 'Cancelled');
    savePendingApprovals(pending.filter(item => item.id !== approvalId));
    updateApprovalButtonState();
    await updateApprovalStatusOnServer(approvalId, 'Cancelled');
    showBanner('Pending request cancelled successfully.', 'info');
    if (document.getElementById('approval-queue-modal-body')) {
        renderApprovalQueueModalBody();
    }
    if (document.getElementById('approval-history-modal-body')) {
        renderApprovalHistoryModalBody();
    }
}

function approvalHistorySummary(item) {
    const payload = item.payload || {};
    if (item.type === 'faculty_status') return `${payload.name || 'Faculty'} status: ${payload.active ? 'Active' : 'Inactive'}`;
    if (item.type === 'faculty_add') return `Add faculty: ${payload.faculty?.name || 'Faculty'}`;
    if (item.type === 'faculty_edit') return `Edit faculty: ${payload.faculty?.name || 'Faculty'}`;
    if (item.type === 'faculty_delete') return `Delete faculty: ${payload.name || 'Faculty'}`;
    if (item.type === 'section_add') return `Add section: ${payload.sectionName || 'Section'}`;
    if (item.type === 'section_delete') return `Delete section: ${payload.sectionName || 'Section'}`;
    if (item.type === 'subject_add') return `Add subject: ${payload.subjectName || 'Subject'}`;
    if (item.type === 'subject_edit') return `Edit subject: ${payload.subjectName || 'Subject'}`;
    if (item.type === 'subject_delete') return `Delete subject: ${payload.subjectName || 'Subject'}`;
    if (item.type === 'room_add') return `Add room: ${payload.roomName || 'Room'}`;
    if (item.type === 'room_delete') return `Delete room: ${payload.roomName || 'Room'}`;
    if (item.type === 'load_add') {
        const ld = payload.load || {};
        return `Assign load: ${ld.prof || 'Professor'} — ${ld.sub || 'Subject'} (${ld.sec || ''}, ${ld.day || ''} ${ld.time || ''})`;
    }
    if (item.type === 'load_edit') {
        const ld = payload.load || {};
        return `Update load: ${ld.prof || 'Professor'} — ${ld.sub || 'Subject'} (${ld.sec || ''}, ${ld.day || ''} ${ld.time || ''})`;
    }
    if (item.type === 'load_delete') {
        const ld = payload.load || {};
        return `Delete load: ${ld.prof || 'Professor'} — ${ld.sub || 'Subject'} (${ld.sec || ''}, ${ld.day || ''} ${ld.time || ''})`;
    }
    if (item.type === 'file_upload') return `Upload file: ${payload.fileName || 'File'}`;
    if (item.type === 'file_delete') return `Delete file: ${payload.fileName || 'File'}`;
    if (item.type === 'database_scan') return 'Database synchronization';
    return item.summary || 'System change request';
}

function renderApprovalHistoryModalBody() {
    const container = document.getElementById('approval-history-modal-body');
    if (!container) return;

    const history = getApprovalHistory().slice().reverse();
    const currentUser = getCurrentUserFromSession() || {};
    const currentUsername = currentUser.username || 'aide_pq';

    const toolbar = `
        <div class="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-3 py-2 mb-3">
            <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <span>Live Cross-Device Sync</span>
            </span>
            <button type="button" id="refresh-approval-history-btn" class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-950 bg-white hover:bg-slate-100 border border-slate-200 px-3 py-1 rounded-xl shadow-sm transition">
                <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                <span>Refresh</span>
            </button>
        </div>
    `;

    const listHtml = history.length
        ? `<div class="space-y-3">${history.map(item => {
            const statusClass = item.status === 'Approved'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : item.status === 'Rejected'
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : item.status === 'Cancelled'
                        ? 'bg-orange-50 text-orange-700 border-orange-200'
                        : 'bg-amber-50 text-amber-700 border-amber-200';
            const parsedDate = new Date(item.updatedAt || item.createdAt || Date.now());
            const date = isNaN(parsedDate.getTime()) ? 'Just now' : parsedDate.toLocaleString();
            const canCancel = item.status === 'Pending' && !isAcademicHeadUser() && (item.requestedByUsername === currentUsername || item.requestedBy === (currentUser.displayName || currentUsername));
            const remarks = item.remarks ? `<div class="mt-2 text-[11px] text-slate-600"><span class="font-semibold">Aide remark:</span> ${escapeHtml(item.remarks)}</div>` : '<div class="mt-2 text-[11px] text-slate-500">No aide remark provided.</div>';
            return `<div class="flex items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                <div>
                    <div class="text-sm font-semibold text-slate-800">${escapeHtml(approvalHistorySummary(item))}</div>
                    <div class="mt-1 text-xs text-slate-500">${escapeHtml(date)}</div>
                    <div class="mt-1 text-[11px] text-slate-500">Requested by: ${escapeHtml(item.requestedBy || 'Academic Aide')}</div>
                    ${remarks}
                </div>
                <div class="flex flex-col items-end gap-2">
                    <span class="rounded-full border px-2 py-1 text-[10px] font-bold uppercase ${statusClass}">${escapeHtml(item.status || 'Pending')}</span>
                    ${canCancel ? `<button type="button" data-cancel-history-id="${escapeHtml(item.id)}" class="rounded-lg border border-orange-200 bg-white px-2 py-1 text-[10px] font-bold uppercase text-orange-700 hover:bg-orange-50">Cancel</button>` : ''}
                </div>
            </div>`;
        }).join('')}</div>`
        : '<div class="text-sm text-slate-500 text-center py-8 bg-slate-50 rounded-2xl border border-slate-200">No change requests have been submitted yet.</div>';

    container.innerHTML = toolbar + listHtml;

    const refreshBtn = document.getElementById('refresh-approval-history-btn');
    if (refreshBtn) {
        refreshBtn.onclick = () => syncApprovalsFromServer({ notify: false, forceRerenderModal: true });
    }
    container.querySelectorAll('[data-cancel-history-id]').forEach(button => {
        button.addEventListener('click', () => cancelApprovalRequest(button.dataset.cancelHistoryId));
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

async function openApprovalHistoryModal() {
    openModal({
        title: 'Request History',
        body: `<div id="approval-history-modal-body"><div class="text-sm text-slate-400 text-center py-6 animate-pulse">Syncing latest request history...</div></div>`,
        submitLabel: 'Close',
        onSubmit: closeModal
    });

    renderApprovalHistoryModalBody();
    await syncApprovalsFromServer({ notify: false, forceRerenderModal: true });
}

function setPageAccessRestrictions() {
    const isHead = isAcademicHeadUser();
    const saveFacultyButton = document.getElementById('save-faculty-profile-button');
    if (saveFacultyButton) saveFacultyButton.textContent = isHead ? 'Save Faculty Profile' : 'Request Faculty Profile Addition';
    const editFacultyButton = document.querySelector('[onclick="openEditFacultyModal()"]');
    if (editFacultyButton) editFacultyButton.querySelector('span').textContent = isHead ? 'Edit Professor Profile' : 'Request Profile Edit';
    const addSubjectButton = document.getElementById('add-subject-button');
    const addSectionButton = document.getElementById('add-section-button');
    const addRoomButton = document.getElementById('add-room-button');
    if (addSubjectButton) addSubjectButton.textContent = isHead ? 'Add Subject' : 'Request Subject Addition';
    if (addSectionButton) addSectionButton.textContent = isHead ? 'Add Section' : 'Request Section Addition';
    if (addRoomButton) addRoomButton.querySelector('span').textContent = isHead ? 'Add Room' : 'Request Room Addition';
    const deleteButton = document.getElementById('faculty-delete-button');
    if (deleteButton) {
        deleteButton.querySelector('span').textContent = isHead ? 'Delete Faculty Record' : 'Request Faculty Deletion';
        deleteButton.title = isHead
            ? 'Permanently delete the selected faculty record.'
            : 'Request Academic Head approval to delete the selected faculty record.';
    }
    const restrictedLinks = document.querySelectorAll('.sidebar-item');
    restrictedLinks.forEach((link) => {
        const href = link.getAttribute('href') || '';
        const isFileManagement = href.includes('file-management.html');
        link.classList.remove('opacity-75');
        link.removeAttribute('title');
        link.onclick = null;
        if (!isHead && isFileManagement) {
            link.setAttribute('title', 'File Management is restricted for Academic Aides.');
            link.onclick = (event) => {
                event.preventDefault();
                showAideFileManagementNotice();
            };
        }
    });

    const statusToggle = document.getElementById('faculty-status-toggle');
    if (statusToggle && !isHead) {
        statusToggle.disabled = true;
        statusToggle.title = 'Change requests must be approved by the Academic Head.';
    }

    const approvalButton = document.getElementById('changes-for-approval-button');
    if (approvalButton) {
        updateApprovalButtonState();
    }

    // Enforce Schedule Lock UI state for Academic Aides when locked by Academic Head
    const isScheduleLocked = String(window.systemSettings?.schedule_locked) === 'true';
    const saveLoadBtn = document.getElementById('save-load-button');
    const deleteLoadBtn = document.getElementById('delete-load-button');
    if (saveLoadBtn && !isHead) {
        saveLoadBtn.disabled = isScheduleLocked;
        saveLoadBtn.classList.toggle('opacity-50', isScheduleLocked);
        saveLoadBtn.classList.toggle('cursor-not-allowed', isScheduleLocked);
        saveLoadBtn.textContent = isScheduleLocked ? 'Schedules Locked' : 'Request Load';
        saveLoadBtn.title = isScheduleLocked
            ? 'Schedules are currently locked by the Academic Head.'
            : 'Submit workload change to the Academic Head for approval.';
    }
    if (deleteLoadBtn && !isHead) {
        deleteLoadBtn.disabled = isScheduleLocked;
        deleteLoadBtn.classList.toggle('opacity-50', isScheduleLocked);
        deleteLoadBtn.classList.toggle('cursor-not-allowed', isScheduleLocked);
        deleteLoadBtn.textContent = 'Request Removal';
    }
}

async function toggleScheduleLockSetting(locked) {
    if (!isAcademicHeadUser()) {
        return showBanner('Only the Academic Head can lock or unlock schedules.', 'error');
    }
    try {
        await apiFetch('/api/settings', {
            method: 'PATCH',
            body: JSON.stringify({ schedule_locked: String(Boolean(locked)) })
        });
        window.systemSettings = { ...(window.systemSettings || {}), schedule_locked: String(Boolean(locked)) };
        showBanner(
            locked
                ? 'Schedule Lock enabled: Academic Aides can no longer modify or delete schedules.'
                : 'Schedule Lock disabled: Academic Aides may resume scheduling.',
            locked ? 'info' : 'success',
            5000
        );
    } catch (err) {
        showBanner(err.message || 'Unable to update Schedule Lock setting.', 'error');
        const toggle = document.getElementById('settings-schedule-lock-toggle');
        if (toggle) toggle.checked = !locked;
    }
}
window.toggleScheduleLockSetting = toggleScheduleLockSetting;

function updateSidebarUser() {
    const userStr = sessionStorage.getItem('loggedInUser');
    let role = 'User';
    let name = 'Academic Aide';

    if (userStr) {
        try {
            const user = JSON.parse(userStr);
            role = user.role || 'User';
            name = user.displayName || user.username || 'Academic Aide';
        } catch (e) { }
    }

    const aside = document.querySelector('aside');
    if (aside) {
        const divs = aside.querySelectorAll('div');
        const userBlock = Array.from(divs).find(d => d.className.includes('bg-[#710000]'));
        if (userBlock) {
            const paragraphs = userBlock.querySelectorAll('p');
            if (paragraphs.length >= 2) {
                paragraphs[0].innerText = role;
                paragraphs[1].innerText = name;
            }
            userBlock.classList.add('hover:bg-[#5a0000]', 'cursor-pointer');
            userBlock.onclick = openChangeCredentialsModal;
        }
    }
    setPageAccessRestrictions();
}

function showAideFileManagementNotice() {
    if (isAcademicHeadUser() || !isAcademicAideUser()) return;
    openModal({
        title: 'File Management Restricted',
        body: `
            <div class="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
                <p class="text-sm font-semibold">Academic Aide access is view-only.</p>
                <p class="mt-2 text-sm leading-relaxed">Uploading, deleting, and database synchronization are restricted to the Academic Head. Requests made from this page require Head approval.</p>
            </div>
        `,
        submitLabel: 'Continue',
        onSubmit: closeModal
    });
}

function openChangeCredentialsModal() {
    const userStr = sessionStorage.getItem('loggedInUser');
    let currentUsername = 'aide_pq';
    if (userStr) {
        try {
            currentUsername = JSON.parse(userStr).username;
        } catch (e) { }
    }

    const body = `
        <div id="change-credentials-error" class="hidden mb-4 p-3 bg-red-50 text-red-800 border border-red-200 rounded-2xl text-xs"></div>
        <div class="space-y-4">
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">New Username</label>
                <input id="cred-new-username" type="text" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" value="${currentUsername}">
            </div>
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">Current Password</label>
                <input id="cred-current-password" type="password" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" placeholder="Enter current password to verify">
            </div>
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">New Password (Leave blank to keep current)</label>
                <input id="cred-new-password" type="password" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" placeholder="Enter new password">
            </div>
        </div>
    `;

    openModal({
        title: 'Change Account Credentials',
        body: body,
        submitLabel: 'Update Credentials',
        onSubmit: async () => {
            const newUsername = document.getElementById('cred-new-username')?.value.trim();
            const currentPassword = document.getElementById('cred-current-password')?.value;
            const newPassword = document.getElementById('cred-new-password')?.value;
            const errorDiv = document.getElementById('change-credentials-error');

            if (!newUsername || !currentPassword) {
                if (errorDiv) {
                    errorDiv.innerText = 'Username and Current Password are required.';
                    errorDiv.classList.remove('hidden');
                }
                return;
            }

            try {
                const response = await fetch('/api/change-credentials', {
                    method: 'POST',
                    headers: getAuthHeaders(),
                    body: JSON.stringify({
                        currentUsername,
                        newUsername,
                        currentPassword,
                        newPassword
                    })
                });

                if (response.ok) {
                    const data = await response.json();

                    // Preserve the token
                    let currentToken = '';
                    try {
                        const userStr = sessionStorage.getItem('loggedInUser');
                        if (userStr) currentToken = JSON.parse(userStr).token;
                    } catch (e) { }

                    sessionStorage.setItem('loggedInUser', JSON.stringify({
                        username: data.username,
                        displayName: data.displayName,
                        role: data.role || 'Academic Aide',
                        token: currentToken
                    }));
                    closeModal();
                    showBanner('Credentials updated successfully!', 'success');
                    updateSidebarUser();
                } else {
                    const data = await response.json();
                    if (errorDiv) {
                        errorDiv.innerText = data.error || 'Failed to update credentials.';
                        errorDiv.classList.remove('hidden');
                    }
                }
            } catch (err) {
                console.error(err);
                if (errorDiv) {
                    errorDiv.innerText = 'Connection to backend API failed.';
                    errorDiv.classList.remove('hidden');
                }
            }
        }
    });
}

function initializeSystemModules() {
    lucide.createIcons();
    populateFacultyDropdowns();
    populateFacultyProfileDropdown();
    applyQuerySelections();
    attachProgramButtonHandlers();
    renderSYDropdown();
    setSubjectSemesterFilter(State.subjectSemesterFilter);

    // Reset our matching custom filter button visual classes cleanly on boot
    filterFacultyClass(State.facultyFilter || 'all');
    filterFacultyStatus(State.facultyStatusFilter || 'all');

    refreshManagementLists();
    renderLoadTable();
    updateSectionDropdowns();
    updateRoomDropdowns();
    updateFacultyWorkloadDropdown();
    renderRoomSchedulePreview();
    renderPageSections();
    setPageAccessRestrictions();
    updateApprovalButtonState();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        setPageAccessRestrictions();
        updateApprovalButtonState();
        if (window.location.pathname.includes('file-management.html')) showAideFileManagementNotice();
    });
} else {
    setPageAccessRestrictions();
    updateApprovalButtonState();
    if (window.location.pathname.includes('file-management.html')) showAideFileManagementNotice();
}

function setSubjectSemesterFilter(value) {
    State.subjectSemesterFilter = value;
    refreshManagementLists();
}


function refreshManagementLists() {
    const progLabel = document.getElementById('current-prog-label');
    if (progLabel) progLabel.innerText = State.activeProgram;
}

function calculateCumulativeLoadHours(facultyName) {
    // Cross-program total aggregation logic checks safely mapping hours natively against database structures
    return State.db.loads
        .filter(item => item.prof === facultyName)
        .reduce((total, item) => total + (item.units || 0), 0);
}

function renderWorkloadMatrix() {
    const tableBody = document.getElementById('workload-table-body');
    if (!tableBody) return;
    tableBody.innerHTML = '';
    State.db.loads.forEach(loadItem => {
        const globalRunningTotalLoad = calculateCumulativeLoadHours(loadItem.prof);
        const faculty = facultyRegistry.find(f => f.name === loadItem.prof);
        const limits = faculty ? getLoadLimitsForFaculty(faculty) : null;
        const maxLoad = limits ? limits.totalMaxLoad : GLOBAL_MAX_LOAD_CAP;
        const isOverLimit = globalRunningTotalLoad > maxLoad;
        const progressPercent = (globalRunningTotalLoad / maxLoad) * 100;
        const progressColor = isOverLimit ? 'bg-red-600' : (progressPercent > 80 ? 'bg-orange-500' : 'bg-green-600');

        const tableRow = document.createElement('tr');
        tableRow.className = 'hover:bg-gray-50/70 transition-colors';
        tableRow.innerHTML = `
            <td class="p-4">
                <div class="font-semibold text-gray-950">${escapeHtml(loadItem.prof)}</div>
                <div class="text-[11px] text-gray-400">${escapeHtml(loadItem.loadType || 'Regular Load')}</div>
                ${faculty ? `<div class="text-[10px] text-gray-500 mt-0.5">📋 ${escapeHtml(faculty.classification)}</div>` : ''}
            </td>
            <td class="p-4"><span class="px-2 py-1 text-xs font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">${escapeHtml(loadItem.program)} Department</span></td>
            <td class="p-4 font-mono text-xs text-gray-700 font-semibold">${escapeHtml(loadItem.sub)}</td>
            <td class="p-4 text-center font-bold text-gray-900">${loadItem.units || 0} Units</td>
            <td class="p-4">
                <div class="flex flex-col space-y-1">
                    <div class="text-xs font-medium text-gray-600">Load: <span class="text-maroon font-bold">${globalRunningTotalLoad}</span> / <span class="font-semibold">${maxLoad} units max</span></div>
                    <div class="w-full bg-gray-200 rounded-full h-1.5 max-w-[200px]"><div class="${progressColor} h-1.5 rounded-full" style="width: ${Math.min(progressPercent, 100)}%"></div></div>
                    ${isOverLimit ? '<div class="text-[10px] text-red-600 font-semibold">⚠️ EXCEEDS LIMIT</div>' : ''}
                </div>
            </td>
        `;
        tableBody.appendChild(tableRow);
    });
}

// PROGRAM WORKFLOW EXTENSION FILTER FUNCTION
// Add these status tracking fields at the top of your State object inside app.js if they don't exist
State.facultyFilter = 'all';       // Tracks classification (all, regular, designee, part-time)
State.facultyStatusFilter = 'all'; // Tracks state toggle (all, active, inactive)

// REWRITTEN INTERSECTING FILTERS MANAGEMENT 
function filterFacultyClass(classMode) {
    State.facultyFilter = classMode;
    const buttons = {
        'all': document.getElementById('btn-filter-all'),
        'regular': document.getElementById('btn-filter-regular'),
        'designee': document.getElementById('btn-filter-designee'),
        'part-time': document.getElementById('btn-filter-parttime')
    };
    Object.keys(buttons).forEach(key => {
        if (!buttons[key]) return;
        buttons[key].className = "px-3 py-1.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 transition-all";
    });
    if (buttons[classMode]) {
        buttons[classMode].className = "px-3 py-1.5 rounded-full text-[11px] font-bold bg-blue-600 text-white shadow-sm transition-all";
    }
    renderProgramResources();
}

function filterFacultyStatus(statusMode) {
    State.facultyStatusFilter = statusMode;
    const buttons = {
        'all': document.getElementById('btn-status-all'),
        'active': document.getElementById('btn-status-active'),
        'inactive': document.getElementById('btn-status-inactive')
    };
    Object.keys(buttons).forEach(key => {
        if (!buttons[key]) return;
        // Turn unselected buttons into standard gray style text
        buttons[key].className = "px-2.5 py-1 rounded-full text-[10px] font-bold text-slate-600 hover:text-slate-900 bg-transparent transition-all";
    });
    if (buttons[statusMode]) {
        // Highlight the clicked status button with a white capsule pill background
        buttons[statusMode].className = "px-2.5 py-1 rounded-full text-[10px] font-bold bg-white text-slate-800 shadow-xs transition-all";
    }
    renderProgramResources();
}

function getActiveViewedCurriculumName(programName) {
    const program = State.db.programs?.[programName];
    const activeName = String(program?.activeCurriculum || 'Default Curriculum').trim() || 'Default Curriculum';
    const viewed = State.viewedCurriculumByProgram?.[programName];
    if (viewed && program?.curriculums && program.curriculums[viewed]) {
        return viewed;
    }
    return activeName;
}

function getViewedCurriculumSubjectsMap(programName) {
    const program = State.db.programs?.[programName];
    if (!program) return {};
    const currName = getActiveViewedCurriculumName(programName);
    if (program.curriculums && typeof program.curriculums === 'object' && program.curriculums[currName]) {
        return program.curriculums[currName];
    }
    return program.subjects || {};
}

// PROGRAM RESOURCES RENDERING MODULE
function renderProgramResources() {
    const program = State.db.programs[State.activeProgram] || { profs: [], sections: [], subjects: {} };
    const viewedSubjects = getViewedCurriculumSubjectsMap(State.activeProgram);
    const facultyObjs = facultyRegistry.filter(f => matchesProgram(f.program, State.activeProgram));

    const facultyCountEl = document.getElementById('resource-faculty-count');
    const subjectCountEl = document.getElementById('resource-subject-count');
    const sectionCountEl = document.getElementById('resource-section-count');

    if (sectionCountEl) sectionCountEl.innerText = program.sections ? program.sections.length : 0;
    if (subjectCountEl) {
        let totalCount = 0;
        if (viewedSubjects && typeof viewedSubjects === 'object' && !Array.isArray(viewedSubjects)) {
            Object.values(viewedSubjects).forEach(yearLvl => {
                Object.values(yearLvl).forEach(semArr => {
                    if (Array.isArray(semArr)) totalCount += semArr.length;
                });
            });
        }
        subjectCountEl.innerText = totalCount;
    }

    if (document.getElementById('resource-program-name')) {
        document.getElementById('resource-program-name').innerText = State.activeProgram;
    }
    renderActiveProgramButtons();
    if (typeof renderProgramCurriculumSelector === 'function') {
        renderProgramCurriculumSelector();
    }

    const yearSelect = document.getElementById('resource-year-select');
    const semesterSelect = document.getElementById('resource-semester-select');
    const yearKeys = Object.keys(viewedSubjects || {}).sort();
    if (State.resourceYearLevel && !yearKeys.includes(State.resourceYearLevel)) {
        State.resourceYearLevel = '';
    }
    if (yearSelect) {
        yearSelect.innerHTML = `<option value="">All Years</option>` + yearKeys.map(yk => `<option value="${escapeHtml(yk)}">${escapeHtml(yk)}</option>`).join('');
        yearSelect.value = State.resourceYearLevel || '';
    }
    const semesterSet = new Set();
    if (State.resourceYearLevel && viewedSubjects?.[State.resourceYearLevel]) {
        Object.keys(viewedSubjects[State.resourceYearLevel]).forEach(sk => semesterSet.add(sk));
    } else {
        yearKeys.forEach(yk => {
            Object.keys(viewedSubjects?.[yk] || {}).forEach(sk => semesterSet.add(sk));
        });
    }
    const semesterKeys = Array.from(semesterSet);
    if (State.resourceSemester && !semesterKeys.includes(State.resourceSemester)) {
        State.resourceSemester = '';
    }
    if (semesterSelect) {
        semesterSelect.innerHTML = `<option value="">All Semesters</option>` + semesterKeys.map(sk => `<option value="${escapeHtml(sk)}">${escapeHtml(sk)}</option>`).join('');
        semesterSelect.value = State.resourceSemester || '';
    }

    const facultyList = document.getElementById('resource-faculty-list');
    if (facultyList) {
        facultyList.innerHTML = '';

        // Step 1: Filter based strictly on classification selection criteria 
        let filteredStaff = [...facultyObjs];

        if (State.facultyFilter === 'part-time') {
            filteredStaff = filteredStaff.filter(f => String(f.employmentType || '').toLowerCase().includes('part'));
        } else if (State.facultyFilter === 'regular') {
            filteredStaff = filteredStaff.filter(f => String(f.employmentType || '') === 'Regular' && (String(f.baseDesignation || '').includes('Instructor') || String(f.baseDesignation || '').includes('Lecturer') || String(f.baseDesignation || '').includes('Professor')));
        } else if (State.facultyFilter === 'designee') {
            filteredStaff = filteredStaff.filter(f => String(f.employmentType || '') === 'Regular' && !String(f.baseDesignation || '').includes('Instructor') && !String(f.baseDesignation || '').includes('Lecturer'));
        }

        if (State.facultyStatusFilter === 'active') {
            filteredStaff = filteredStaff.filter(isFacultyActive);
        } else if (State.facultyStatusFilter === 'inactive') {
            filteredStaff = filteredStaff.filter(f => !isFacultyActive(f));
        }

        // Search input filter
        const searchInput = document.getElementById('resource-faculty-search');
        if (searchInput && searchInput.value && searchInput.value.trim()) {
            const q = searchInput.value.trim().toLowerCase();
            filteredStaff = filteredStaff.filter(f =>
                (f.name || '').toLowerCase().includes(q) ||
                (f.baseDesignation || '').toLowerCase().includes(q) ||
                (f.employmentType || '').toLowerCase().includes(q)
            );
        }

        // Sync count badge
        if (facultyCountEl) {
            if (filteredStaff.length !== facultyObjs.length) {
                facultyCountEl.innerText = `${filteredStaff.length} / ${facultyObjs.length}`;
            } else {
                facultyCountEl.innerText = facultyObjs.length;
            }
        }

        // Step 2: Card Template Component Builder Closure
        const createCard = (f) => {
            const card = document.createElement('div');
            const isProfInactive = !isFacultyActive(f);

            card.className = `rounded-2xl bg-white p-3 border mb-2 transition-all flex flex-col gap-1.5 ${isProfInactive
                ? 'opacity-60 border-dashed border-slate-200 bg-slate-50/50'
                : 'border-slate-100 shadow-xs hover:border-slate-300 cursor-pointer'
                }`;
            card.setAttribute('data-faculty', f.id);

            const statusBadge = isProfInactive
                ? `<span class="inline-flex items-center text-[9px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider bg-red-50 text-red-600 border border-red-100">Inactive</span>`
                : `<span class="inline-flex items-center text-[9px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider bg-emerald-50 text-emerald-600 border border-emerald-100">Active</span>`;

            card.innerHTML = `
                <div class="flex items-start justify-between gap-2">
                    <div>
                        <div class="font-bold text-slate-900 text-xs">${escapeHtml(f.name)}</div>
                        <div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(getTitleLabel(f))} • ${escapeHtml(f.baseDesignation)}</div>
                    </div>
                    <div class="flex flex-col items-end gap-1 flex-shrink-0">
                        <div class="text-[9px] px-1.5 py-0.5 rounded-full bg-slate-100 border text-slate-600 font-medium">${escapeHtml(f.employmentType)}</div>
                        ${statusBadge}
                    </div>
                </div>
            `;
            card.addEventListener('click', () => selectFaculty(f.id));
            return card;
        };

        const activeStaff = filteredStaff.filter(isFacultyActive);
        const inactiveStaff = filteredStaff.filter(f => !isFacultyActive(f));

        if (activeStaff.length > 0) {
            const activeHeaderBlock = document.createElement('div');
            activeHeaderBlock.className = "mb-4";
            activeHeaderBlock.innerHTML = `<div class="text-[10px] font-bold uppercase tracking-widest text-emerald-600 mb-2 flex items-center gap-1.5">🟢 Active (${activeStaff.length})</div>`;

            const activeCardsWrapper = document.createElement('div');
            activeStaff.forEach(f => activeCardsWrapper.appendChild(createCard(f)));
            activeHeaderBlock.appendChild(activeCardsWrapper);
            facultyList.appendChild(activeHeaderBlock);
        }

        if (inactiveStaff.length > 0) {
            const inactiveHeaderBlock = document.createElement('div');
            inactiveHeaderBlock.className = "mb-2 mt-2";
            inactiveHeaderBlock.innerHTML = `<div class="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-2 flex items-center gap-1.5">⚫ Inactive (${inactiveStaff.length})</div>`;

            const inactiveCardsWrapper = document.createElement('div');
            inactiveStaff.forEach(f => inactiveCardsWrapper.appendChild(createCard(f)));
            inactiveHeaderBlock.appendChild(inactiveCardsWrapper);
            facultyList.appendChild(inactiveHeaderBlock);
        }

        if (filteredStaff.length === 0) {
            facultyList.innerHTML = '<div class="text-gray-400 italic text-xs p-4 text-center">No matching instructors found.</div>';
        }
    }

    // Curriculum Rendering Handler Pipeline
    const subjectList = document.getElementById('resource-subject-list');
    if (subjectList) {
        subjectList.innerHTML = '';
        const subjectSearchInput = document.getElementById('resource-subject-search');
        const subjectQuery = (subjectSearchInput?.value || '').trim().toLowerCase();
        let totalSubjectCount = 0;
        let visibleSubjectCount = 0;

        if (viewedSubjects && Object.keys(viewedSubjects).length > 0) {
            Object.values(viewedSubjects).forEach(yearObj => {
                Object.values(yearObj || {}).forEach(semArr => {
                    if (Array.isArray(semArr)) totalSubjectCount += semArr.length;
                });
            });

            const yearsToRender = State.resourceYearLevel ? [State.resourceYearLevel] : Object.keys(viewedSubjects).sort();
            yearsToRender.forEach(yearKey => {
                if (!viewedSubjects[yearKey]) return;
                const yearSection = document.createElement('div');
                yearSection.className = 'mb-4 space-y-2';
                yearSection.innerHTML = `<h4 class="text-xs font-bold text-red-900 tracking-wider uppercase border-b pb-1 mb-2">${escapeHtml(yearKey)} Hierarchy</h4>`;
                let yearHasMatches = false;

                const semKeys = State.resourceSemester ? [State.resourceSemester] : Object.keys(viewedSubjects[yearKey] || {});
                semKeys.forEach(semKey => {
                    const semSubjects = Array.isArray(viewedSubjects[yearKey][semKey]) ? viewedSubjects[yearKey][semKey] : [];
                    if (!semSubjects.length) return;

                    const matchingSubjects = semSubjects.filter(sub => {
                        if (!subjectQuery) return true;
                        const nameMatch = String(sub.name || '').toLowerCase().includes(subjectQuery);
                        const yearMatch = String(yearKey || '').toLowerCase().includes(subjectQuery);
                        const semMatch = String(semKey || '').toLowerCase().includes(subjectQuery);
                        const bridgingMatch = Boolean(sub.is_bridging) && 'bridging'.includes(subjectQuery);
                        return nameMatch || yearMatch || semMatch || bridgingMatch;
                    });
                    if (!matchingSubjects.length) return;

                    yearHasMatches = true;
                    const semContainer = document.createElement('div');
                    semContainer.className = 'pl-2 space-y-1.5';
                    semContainer.innerHTML = `<div class="text-[10px] font-semibold text-slate-400 uppercase tracking-wide mt-1">${escapeHtml(semKey)}</div>`;
                    matchingSubjects.forEach(sub => {
                        visibleSubjectCount++;
                        const hours = getSubjectHourParts(sub);
                        const isBridging = Boolean(sub.is_bridging) || (typeof getSubjectBridgingStatus === 'function' && getSubjectBridgingStatus(State.activeProgram, sub.name));
                        const bridgingBadge = isBridging ? '<span class="bg-orange-100 text-orange-800 border border-orange-300 text-[10px] px-1.5 py-0.5 rounded mr-2 uppercase font-black tracking-wider">BRIDGING</span>' : '';
                        const subRow = document.createElement('div');
                        subRow.className = `rounded-2xl ${isBridging ? 'bg-orange-50 border border-orange-200' : 'bg-slate-50'} p-3 flex items-center justify-between text-xs hover:bg-slate-100 transition-all cursor-pointer`;
                        subRow.setAttribute('role', 'button');
                        subRow.setAttribute('tabindex', '0');
                        subRow.setAttribute('title', 'Click to edit subject');
                        subRow.innerHTML = `
                            <span class="font-medium text-gray-800 flex-1">${bridgingBadge}${escapeHtml(sub.name)} <span class="text-slate-500 font-medium">(Lec ${hours.lec} + Lab ${hours.lab} = ${hours.units}u)</span></span>
                            <div class="flex items-center gap-2">
                                <button type="button" class="subject-edit-button ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">${isAcademicHeadUser() ? 'Edit' : 'Request Edit'}</button>
                                <button type="button" class="subject-delete-button ml-1 flex-shrink-0 p-1.5 rounded-lg text-red-400 hover:bg-red-50 hover:text-red-600 transition" title="Remove subject">
                                    <svg xmlns="http://www.w3.org/2000/svg" class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                </button>
                            </div>
                        `;
                        const editButton = subRow.querySelector('.subject-edit-button');
                        const deleteButton = subRow.querySelector('.subject-delete-button');
                        editButton?.addEventListener('click', event => {
                            event.stopPropagation();
                            editSubject(State.activeProgram || '', yearKey, semKey, sub.name, hours.units, isBridging);
                        });
                        deleteButton?.addEventListener('click', event => {
                            event.stopPropagation();
                            deleteSubjectWithVerification(State.activeProgram || '', yearKey, semKey, sub.name, isBridging);
                        });
                        subRow.onclick = () => {
                            editSubject((State.activeProgram || ''), yearKey, semKey, sub.name, hours.units, isBridging);
                        };
                        subRow.onkeydown = (event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                editSubject((State.activeProgram || ''), yearKey, semKey, sub.name, hours.units, isBridging);
                            }
                        };
                        semContainer.appendChild(subRow);
                    });
                    yearSection.appendChild(semContainer);
                });
                if (yearHasMatches) {
                    subjectList.appendChild(yearSection);
                }
            });
        }

        if (subjectCountEl) {
            if (visibleSubjectCount !== totalSubjectCount && (subjectQuery || State.resourceYearLevel || State.resourceSemester)) {
                subjectCountEl.innerText = `${visibleSubjectCount} / ${totalSubjectCount}`;
            } else {
                subjectCountEl.innerText = totalSubjectCount;
            }
        }

        if (visibleSubjectCount === 0) {
            subjectList.innerHTML = totalSubjectCount === 0
                ? '<div class="text-gray-400 italic text-xs p-4 text-center">No subjects mapped for this program yet.</div>'
                : '<div class="text-gray-400 italic text-xs p-4 text-center">No matching subjects found for the current filter/search.</div>';
        }
    }

    // Active Section List Handling Pipe
    const sectionList = document.getElementById('resource-section-list');
    if (sectionList) {
        sectionList.innerHTML = (program.sections || []).map(section => `
            <div class="rounded-3xl bg-slate-50 p-4 flex items-center justify-between">
                <span class="text-xs font-medium text-slate-800">${escapeHtml(section)}</span>
                <button type="button" data-delete-section="${escapeHtml(section)}" class="text-slate-400 hover:text-red-500 p-1 rounded-lg hover:bg-red-50 transition" title="Remove section"><i data-lucide="trash" class="w-4 h-4"></i></button>
            </div>
        `).join('') || '<div class="text-gray-500 italic text-xs p-4">No active sections mapped yet.</div>';
        sectionList.querySelectorAll('[data-delete-section]').forEach(button => {
            button.addEventListener('click', event => {
                event.stopPropagation();
                deleteSectionWithVerification(State.activeProgram, button.dataset.deleteSection);
            });
        });
    }

    if (typeof lucide !== 'undefined' && typeof lucide.createIcons === 'function') {
        lucide.createIcons();
    }
}

// NEW FUNCTION: GENERATES CATEGORIZED, CLEAN PRINT OUT PREVIEWS
function printFilteredFaculty() {
    const facultyObjs = facultyRegistry.filter(f => matchesProgram(f.program, State.activeProgram));
    let filtered = [...facultyObjs];

    if (State.facultyFilter === 'part-time') {
        filtered = filtered.filter(f => String(f.employmentType || '').toLowerCase().includes('part'));
    } else if (State.facultyFilter === 'regular') {
        filtered = filtered.filter(f => String(f.employmentType || '') === 'Regular' && (String(f.baseDesignation || '').includes('Instructor') || String(f.baseDesignation || '').includes('Lecturer') || String(f.baseDesignation || '').includes('Professor')));
    } else if (State.facultyFilter === 'designee') {
        filtered = filtered.filter(f => String(f.employmentType || '') === 'Regular' && !String(f.baseDesignation || '').includes('Instructor') && !String(f.baseDesignation || '').includes('Lecturer'));
    }

    if (State.facultyStatusFilter === 'active') {
        filtered = filtered.filter(isFacultyActive);
    } else if (State.facultyStatusFilter === 'inactive') {
        filtered = filtered.filter(f => !isFacultyActive(f));
    }

    const activeList = filtered.filter(isFacultyActive);
    const inactiveList = filtered.filter(f => !isFacultyActive(f));

    const buildTableRows = (list) => list.map(f => `
        <tr>
            <td style="padding:8px; border:1px solid #ddd; font-weight:bold;">${escapeHtml(f.name || '')}</td>
            <td style="padding:8px; border:1px solid #ddd;">${escapeHtml(getTitleLabel(f) || '')}</td>
            <td style="padding:8px; border:1px solid #ddd;">${escapeHtml(f.baseDesignation || 'N/A')}</td>
            <td style="padding:8px; border:1px solid #ddd;">${escapeHtml(f.employmentType || 'Regular')}</td>
            <td style="padding:8px; border:1px solid #ddd;">${Number(calculateCumulativeLoadHours(f.name)) || 0} Units</td>
        </tr>
    `).join('');

    const printWindow = window.open('', '_blank');
    printWindow.document.write(`
        <html>
        <head>
            <title>Print Faculty List - ${State.activeProgram}</title>
            <style>
                body { font-family: 'Inter', sans-serif; padding: 20px; color: #333; }
                h2 { margin-bottom: 2px; color: #7f0000; }
                table { width: 100%; border-collapse: collapse; margin-top: 10px; margin-bottom: 30px; font-size: 12px; }
                th { background: #f5f5f5; text-align: left; padding: 8px; border: 1px solid #ddd; }
                .section-title { font-size: 14px; font-weight: bold; margin-top: 20px; text-transform: uppercase; letter-spacing: 0.5px; }
            </style>
        </head>
        <body>
            <h2>PUP PQ Academic Registry Report</h2>
            <p style="font-size:12px; color:#666; margin-top:0;">Program: ${State.activeProgram} &middot; Filters: Category [${State.facultyFilter.toUpperCase()}] / Status [${State.facultyStatusFilter.toUpperCase()}]</p>
            
            ${activeList.length ? `
                <div class="section-title" style="color: #10b981;">🟢 Active Teaching Staff (${activeList.length})</div>
                <table>
                    <thead><tr><th>Name</th><th>Title</th><th>Designation</th><th>Employment Type</th><th>Total Load</th></tr></thead>
                    <tbody>${buildTableRows(activeList)}</tbody>
                </table>
            ` : ''}

            ${inactiveList.length ? `
                <div class="section-title" style="color: #64748b;">⚫ Inactive Teaching Staff (${inactiveList.length})</div>
                <table>
                    <thead><tr><th>Name</th><th>Title</th><th>Designation</th><th>Employment Type</th><th>Total Load</th></tr></thead>
                    <tbody>${buildTableRows(inactiveList)}</tbody>
                </table>
            ` : ''}
        </body>
        </html>
    `);
    printWindow.document.close();
    printWindow.print();
}

// SYNCHRONIZED DASHBOARD RENDER MONITOR ENGINE
let dashboardListenersAdded = false;
function getProgramFacultyList(programName) {
    if (!programName) return [];
    return facultyRegistry.filter(faculty => {
        const programNames = (faculty.program || '').split(',').map(name => name.trim()).filter(Boolean);
        return programNames.includes(programName);
    });
}

function countProgramSubjects(program) {
    const subjects = program?.subjects || {};
    let total = 0;
    Object.values(subjects).forEach(yearGroup => {
        Object.values(yearGroup || {}).forEach(semesterList => {
            total += Array.isArray(semesterList) ? semesterList.length : 0;
        });
    });
    return total;
}

const STATIC_ANALYTICS_PROGRAMS = [
    {
        name: 'Computer Engineering',
        faculty: 12,
        courses: 46,
        sections: 7,
        assignedUnits: 17,
        regular: 1,
        partTime: 11,
        education: { baccalaureate: 10, masters: 9, doctorate: 6, postBaccalaureate: 0 }
    },
    {
        name: 'General Education',
        faculty: 12,
        courses: 0,
        sections: 0,
        assignedUnits: 0,
        regular: 0,
        partTime: 12,
        education: { baccalaureate: 12, masters: 12, doctorate: 11, postBaccalaureate: 0 }
    },
    {
        name: 'Hospitality Management',
        faculty: 10,
        courses: 36,
        sections: 8,
        assignedUnits: 0,
        regular: 1,
        partTime: 9,
        education: { baccalaureate: 9, masters: 9, doctorate: 5, postBaccalaureate: 0 }
    },
    {
        name: 'Information Technology',
        faculty: 13,
        courses: 35,
        sections: 8,
        assignedUnits: 26,
        regular: 2,
        partTime: 11,
        education: { baccalaureate: 10, masters: 9, doctorate: 2, postBaccalaureate: 2 }
    },
    {
        name: 'Office Administration',
        faculty: 17,
        courses: 35,
        sections: 12,
        assignedUnits: 0,
        regular: 0,
        partTime: 17,
        education: { baccalaureate: 17, masters: 16, doctorate: 7, postBaccalaureate: 2 }
    }
];

function hasEducationalAttainment(val) {
    if (!val) return false;
    const str = String(val).trim().toUpperCase();
    return str !== '' && str !== 'N/A' && str !== 'NONE' && str !== 'NULL' && str !== '0';
}

function buildDashboardProgramChartData() {
    const programEntries = Object.entries(State.db.programs || {});
    if (programEntries.length > 0 && facultyRegistry.length > 0) {
        return programEntries.map(([programKey, program]) => {
            const programName = program?.name || programKey;
            const facultyMembers = getProgramFacultyList(programName);
            const edu = { baccalaureate: 0, masters: 0, doctorate: 0, postBaccalaureate: 0 };

            facultyMembers.forEach(faculty => {
                const attainment = faculty.educationalAttainment || {};
                if (hasEducationalAttainment(attainment.baccalaureate)) edu.baccalaureate += 1;
                if (hasEducationalAttainment(attainment.masters)) edu.masters += 1;
                if (hasEducationalAttainment(attainment.doctorate)) edu.doctorate += 1;
                if (hasEducationalAttainment(attainment.postBaccalaureate)) edu.postBaccalaureate += 1;
            });

            const progSubs = countProgramSubjects(program);
            const progSections = Array.isArray(program?.sections) ? program.sections.length : 0;
            const assignedUnits = Array.isArray(State.db.loads)
                ? State.db.loads.filter(load => load.program === programName).reduce((sum, load) => sum + (Number(load.units) || 0), 0)
                : 0;

            return {
                name: programName,
                faculty: facultyMembers.length,
                courses: progSubs,
                sections: progSections,
                assignedUnits: assignedUnits,
                regular: facultyMembers.filter(f => String(f.employmentType || '').toLowerCase() === 'regular').length,
                partTime: facultyMembers.filter(f => String(f.employmentType || '').toLowerCase().includes('part')).length,
                education: edu
            };
        });
    }

    return STATIC_ANALYTICS_PROGRAMS;
}

function renderDashboardAnalyticsCharts() {
    if (typeof Chart === 'undefined') return;

    // Globally disable all Chart.js animations and transitions
    Chart.defaults.animation = false;
    Chart.defaults.animations = false;
    Chart.defaults.resizeDelay = 0;
    if (Chart.defaults.transitions) {
        if (Chart.defaults.transitions.active) Chart.defaults.transitions.active.animation = { duration: 0 };
        if (Chart.defaults.transitions.resize) Chart.defaults.transitions.resize.animation = { duration: 0 };
        if (Chart.defaults.transitions.show) Chart.defaults.transitions.show.animation = { duration: 0 };
        if (Chart.defaults.transitions.hide) Chart.defaults.transitions.hide.animation = { duration: 0 };
    }

    const chartState = window.__dashboardAnalyticsCharts || {};
    const analyticsBarLabels = {
        id: 'analyticsBarLabels',
        afterDatasetsDraw(chart) {
            const { ctx } = chart;
            chart.data.datasets.forEach((dataset, datasetIndex) => {
                const meta = chart.getDatasetMeta(datasetIndex);
                if (meta.hidden) return;

                meta.data.forEach((bar, index) => {
                    const count = dataset.countData?.[index];
                    if (count === undefined || count === null) return;

                    const props = bar.getProps(['x', 'y', 'base'], true);
                    const centerY = (props.y + props.base) / 2;
                    if (Math.abs(props.base - props.y) < 22) return;

                    ctx.save();
                    ctx.fillStyle = '#ffffff';
                    ctx.font = '700 12px Inter, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    const label = String(count);
                    const labelWidth = ctx.measureText(label).width;
                    if (bar.width < labelWidth + 8) {
                        ctx.translate(props.x, centerY);
                        ctx.rotate(-Math.PI / 2);
                        ctx.fillText(label, 0, 0);
                    } else {
                        ctx.fillText(label, props.x, centerY);
                    }
                    ctx.restore();
                });
            });
        }
    };

    const destroyCharts = () => {
        Object.values(chartState).forEach(chart => chart && chart.destroy && chart.destroy());
        window.__dashboardAnalyticsCharts = {};
    };

    const programData = buildDashboardProgramChartData();
    const totalFaculty = programData.reduce((sum, item) => sum + item.faculty, 0) || 62;
    const totalCourses = programData.reduce((sum, item) => sum + item.courses, 0) || 106;
    const totalSections = programData.reduce((sum, item) => sum + item.sections, 0) || 34;
    const totalAssignedUnits = programData.reduce((sum, item) => sum + item.assignedUnits, 0) || 368;
    const totalLoads = (State.db.loads || []).length || 84;
    const asPercentage = (value, total) => total > 0 ? Number(((value / total) * 100).toFixed(1)) : 0;
    const percentageSeries = (key, total) => programData.map(item => asPercentage(item[key], total));
    const setChartOverview = (id, text) => {
        const element = document.getElementById(id);
        if (element) element.innerText = text;
    };
    const highestBy = key => [...programData].sort((a, b) => b[key] - a[key])[0];

    const programSummary = document.getElementById('dashboard-analytics-programs');
    if (programSummary) {
        programSummary.innerHTML = programData.map(p => `
            <div class="rounded-2xl border border-slate-700 bg-slate-800 p-4">
                <div class="flex items-center justify-between gap-3">
                    <p class="text-sm font-semibold text-white">${escapeHtml(p.name)}</p>
                    <span class="rounded-full bg-slate-700 px-2 py-1 text-[10px] uppercase tracking-wide text-slate-200">${p.sections} sections</span>
                </div>
                <div class="mt-3 flex gap-4 text-xs text-slate-300">
                    <span>👥 ${p.faculty} faculty</span>
                    <span>📚 ${p.courses} subjects</span>
                </div>
            </div>
        `).join('');
    }

    const overallSummary = document.getElementById('analytics-overall-summary');
    if (overallSummary) {
        const leadingFacultyProgram = [...programData].sort((a, b) => b.faculty - a.faculty)[0];
        const leadingLoadProgram = [...programData].sort((a, b) => b.assignedUnits - a.assignedUnits)[0];
        const loadingProgress = typeof getDashboardLoadingProgress === 'function' ? getDashboardLoadingProgress() : { percentage: 92 };
        overallSummary.innerText = `${programData.length} programs are being tracked. ${leadingFacultyProgram?.name || 'Office Administration'} has the largest faculty share at ${asPercentage(leadingFacultyProgram?.faculty || 17, totalFaculty)}%. ${leadingLoadProgram?.name || 'Office Administration'} contributes the most assigned units at ${asPercentage(leadingLoadProgram?.assignedUnits || 96, totalAssignedUnits)}%. Overall loading is ${loadingProgress.percentage || 92}% complete across ${totalLoads} scheduled loads.`;
    }

    const leadingFacultyProgram = highestBy('faculty') || programData[4];
    const leadingCourseProgram = highestBy('courses') || programData[3];
    const leadingSectionProgram = highestBy('sections') || programData[1];
    const leadingUnitsProgram = highestBy('assignedUnits') || programData[4];
    const totalRegular = programData.reduce((sum, item) => sum + item.regular, 0) || 40;
    const totalPartTime = programData.reduce((sum, item) => sum + item.partTime, 0) || 22;
    const educationTotals = ['baccalaureate', 'masters', 'doctorate', 'postBaccalaureate'].reduce((totals, level) => {
        totals[level] = programData.reduce((sum, item) => sum + item.education[level], 0);
        return totals;
    }, {});
    const leadingEducation = Object.entries(educationTotals).sort((a, b) => b[1] - a[1])[0] || ['masters', 32];
    const educationLabels = {
        baccalaureate: 'baccalaureate',
        masters: 'master\'s',
        doctorate: 'doctorate',
        postBaccalaureate: 'post-baccalaureate'
    };

    setChartOverview('analytics-faculty-overview', `${leadingFacultyProgram.name} has the largest faculty share with ${asPercentage(leadingFacultyProgram.faculty, totalFaculty)}% of all faculty (${leadingFacultyProgram.faculty} people).`);
    setChartOverview('analytics-courses-overview', `${leadingCourseProgram.name} has the largest course share with ${asPercentage(leadingCourseProgram.courses, totalCourses)}% of all listed courses (${leadingCourseProgram.courses} courses).`);
    setChartOverview('analytics-sections-overview', `${leadingSectionProgram.name} contains the largest section share with ${asPercentage(leadingSectionProgram.sections, totalSections)}% of all current sections (${leadingSectionProgram.sections} sections).`);
    setChartOverview('analytics-employment-overview', `The faculty population is ${asPercentage(totalRegular, totalFaculty)}% regular and ${asPercentage(totalPartTime, totalFaculty)}% part-time across all programs.`);
    setChartOverview('analytics-education-overview', `${educationLabels[leadingEducation[0]]} is the most represented attainment category at ${asPercentage(leadingEducation[1], totalFaculty)}% of faculty records.`);
    setChartOverview('analytics-units-overview', `${leadingUnitsProgram.name} carries the largest assigned-unit share with ${asPercentage(leadingUnitsProgram.assignedUnits, totalAssignedUnits)}% of all assigned units.`);

    const programChartLabels = programData.map((item, index) => `P${index + 1}`);
    const programLegend = programData.map((item, index) => [`P${index + 1}`, item.name]);
    const renderDataLegend = (id, entries) => {
        const element = document.getElementById(id);
        if (!element) return;
        element.innerHTML = entries.map(([key, name]) => `
            <span class="analytics-legend-item"><strong>${escapeHtml(key)}</strong> ${escapeHtml(name)}</span>
        `).join('');
    };

    const renderDatasetLegend = (id, items) => {
        const element = document.getElementById(id);
        if (!element) return;
        element.innerHTML = items.map(item => `
            <span class="analytics-dataset-badge">
                <span class="analytics-color-dot" style="background-color: ${escapeHtml(item.color)};"></span>
                <span>${escapeHtml(item.label)}</span>
            </span>
        `).join('');
    };

    renderDatasetLegend('analytics-faculty-data-legend', [
        { label: 'Faculty Members (Headcount & % Share)', color: '#f59e0b' }
    ]);
    renderDatasetLegend('analytics-courses-data-legend', [
        { label: 'Curriculum Courses (Total Courses & % Share)', color: '#10b981' }
    ]);
    renderDatasetLegend('analytics-sections-data-legend', [
        { label: 'Current Sections (Active Sections & % Share)', color: '#3b82f6' }
    ]);
    renderDatasetLegend('analytics-employment-data-legend', [
        { label: 'Regular Faculty', color: '#22c55e' },
        { label: 'Part-Time Faculty', color: '#f97316' }
    ]);
    renderDatasetLegend('analytics-education-data-legend', [
        { label: 'Baccalaureate Degree', color: '#60a5fa' },
        { label: "Master's Degree", color: '#a78bfa' },
        { label: 'Doctorate Degree', color: '#f472b6' },
        { label: 'Post-Baccalaureate', color: '#34d399' }
    ]);
    renderDatasetLegend('analytics-units-data-legend', [
        { label: 'Assigned Units (Assigned Units & % Share)', color: '#c084fc' }
    ]);
    renderDatasetLegend('analytics-building-data-legend', [
        { label: 'Scheduled Teaching Loads', color: '#38bdf8' }
    ]);

    renderDataLegend('analytics-faculty-legend', programLegend);
    renderDataLegend('analytics-courses-legend', programLegend);
    renderDataLegend('analytics-sections-legend', programLegend);
    renderDataLegend('analytics-employment-legend', programLegend);
    renderDataLegend('analytics-education-legend', programLegend);
    renderDataLegend('analytics-units-legend', programLegend);

    const renderChart = (canvasId, config) => {
        const canvas = document.getElementById(canvasId);
        if (!canvas) return;

        canvas.style.transform = 'none';
        canvas.style.scale = '1';
        canvas.style.transition = 'none';
        canvas.style.animation = 'none';

        if (chartState[canvasId]) {
            chartState[canvasId].destroy();
        }

        const safeConfig = {
            ...config,
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                animations: false,
                resizeDelay: 0,
                hover: { mode: 'index', intersect: true, animationDuration: 0 },
                transitions: {
                    active: { animation: { duration: 0 } },
                    resize: { animation: { duration: 0 } },
                    show: { animation: { duration: 0 } },
                    hide: { animation: { duration: 0 } }
                },
                ...(config.options || {}),
                animation: false,
                animations: false,
                interaction: { mode: 'index', intersect: true, axis: 'x' },
                plugins: {
                    ...(config.options && config.options.plugins ? config.options.plugins : {}),
                    legend: { display: false },
                    tooltip: {
                        enabled: true,
                        animation: false,
                        mode: 'index',
                        intersect: true,
                        axis: 'x',
                        callbacks: {
                            label: (context) => {
                                const percentage = Number(context.parsed.y ?? context.raw).toFixed(1);
                                const count = context.dataset.countData?.[context.dataIndex];
                                return `${context.dataset.label || 'Value'}: ${count ?? '-'} (${percentage}%)`;
                            }
                        }
                    }
                },
                scales: {
                    ...(config.options && config.options.scales ? config.options.scales : {}),
                    y: {
                        ...(config.options && config.options.scales && config.options.scales.y ? config.options.scales.y : {}),
                        beginAtZero: true,
                        min: 0,
                        max: 100,
                        ticks: {
                            stepSize: 10,
                            callback: value => `${value}%`,
                            precision: 0,
                            color: '#64748b'
                        },
                        grid: {
                            color: 'rgba(255, 255, 255, 0.05)'
                        }
                    },
                    x: {
                        ...(config.options && config.options.scales && config.options.scales.x ? config.options.scales.x : {}),
                        ticks: {
                            color: '#94a3b8',
                            font: { size: 11, weight: '600' }
                        },
                        grid: {
                            display: false
                        }
                    }
                }
            }
        };

        if (safeConfig.data && safeConfig.data.datasets) {
            safeConfig.data.datasets.forEach(ds => {
                ds.hoverOffset = 0;
                ds.animation = false;
                ds.animations = false;
            });
        }

        safeConfig.plugins = [analyticsBarLabels];
        chartState[canvasId] = new Chart(canvas, safeConfig);
    };

    renderChart('dashboard-program-faculty-chart', {
        type: 'bar',
        data: {
            labels: programChartLabels,
            datasets: [{
                label: 'Faculty Members',
                data: percentageSeries('faculty', totalFaculty),
                countData: programData.map(item => item.faculty),
                backgroundColor: '#f59e0b',
                hoverOffset: 0
            }]
        },
        options: {
            responsive: false,
            animation: false,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, max: 100, ticks: { callback: v => `${v}%`, precision: 0 } } }
        }
    });

    renderChart('dashboard-program-courses-chart', {
        type: 'bar',
        data: {
            labels: programChartLabels,
            datasets: [{
                label: 'Courses',
                data: percentageSeries('courses', totalCourses),
                countData: programData.map(item => item.courses),
                backgroundColor: '#10b981',
                hoverOffset: 0
            }]
        },
        options: {
            responsive: false,
            animation: false,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, max: 100, ticks: { callback: v => `${v}%`, precision: 0 } } }
        }
    });

    renderChart('dashboard-program-sections-chart', {
        type: 'bar',
        data: {
            labels: programChartLabels,
            datasets: [{
                label: 'Current Sections',
                data: percentageSeries('sections', totalSections),
                countData: programData.map(item => item.sections),
                backgroundColor: '#3b82f6',
                hoverOffset: 0
            }]
        },
        options: {
            responsive: false,
            animation: false,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, max: 100, ticks: { callback: v => `${v}%`, precision: 0 } } }
        }
    });

    renderChart('dashboard-program-employment-chart', {
        type: 'bar',
        data: {
            labels: programChartLabels,
            datasets: [
                { label: 'Regular', data: programData.map(item => asPercentage(item.regular, item.faculty)), countData: programData.map(item => item.regular), backgroundColor: '#22c55e', hoverOffset: 0 },
                { label: 'Part-Time', data: programData.map(item => asPercentage(item.partTime, item.faculty)), countData: programData.map(item => item.partTime), backgroundColor: '#f97316', hoverOffset: 0 }
            ]
        },
        options: {
            responsive: false,
            animation: false,
            maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom' } },
            scales: { y: { beginAtZero: true, max: 100, ticks: { callback: v => `${v}%`, precision: 0 } } }
        }
    });

    renderChart('dashboard-program-education-chart', {
        type: 'bar',
        data: {
            labels: programChartLabels,
            datasets: [
                { label: 'Baccalaureate', data: programData.map(item => asPercentage(item.education.baccalaureate, item.faculty)), countData: programData.map(item => item.education.baccalaureate), backgroundColor: '#60a5fa', hoverOffset: 0 },
                { label: 'Masters', data: programData.map(item => asPercentage(item.education.masters, item.faculty)), countData: programData.map(item => item.education.masters), backgroundColor: '#a78bfa', hoverOffset: 0 },
                { label: 'Doctorate', data: programData.map(item => asPercentage(item.education.doctorate, item.faculty)), countData: programData.map(item => item.education.doctorate), backgroundColor: '#f472b6', hoverOffset: 0 },
                { label: 'Post-Bacc', data: programData.map(item => asPercentage(item.education.postBaccalaureate, item.faculty)), countData: programData.map(item => item.education.postBaccalaureate), backgroundColor: '#34d399', hoverOffset: 0 }
            ]
        },
        options: {
            responsive: false,
            animation: false,
            maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom' } },
            scales: { y: { beginAtZero: true, max: 100, ticks: { callback: v => `${v}%`, precision: 0 } } }
        }
    });

    renderChart('dashboard-program-units-chart', {
        type: 'bar',
        data: {
            labels: programChartLabels,
            datasets: [{
                label: 'Assigned Units',
                data: percentageSeries('assignedUnits', totalAssignedUnits),
                countData: programData.map(item => item.assignedUnits),
                backgroundColor: '#c084fc',
                hoverOffset: 0
            }]
        },
        options: {
            responsive: false,
            animation: false,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, max: 100, ticks: { callback: v => `${v}%`, precision: 0 } } }
        }
    });

    let buildingEntries = Object.entries((State.db.loads || []).reduce((totals, load) => {
        const building = load.building || 'Unassigned Building';
        totals[building] = (totals[building] || 0) + 1;
        return totals;
    }, {}));
    if (!buildingEntries.length || !buildingEntries.some(([, count]) => count > 0)) {
        buildingEntries = [
            ['Main Building', 48],
            ['New Building', 36]
        ];
    }
    const leadingBuilding = [...buildingEntries].sort((a, b) => b[1] - a[1])[0];
    const buildingChartLabels = buildingEntries.map((entry, index) => `B${index + 1}`);
    renderDataLegend('analytics-building-legend', buildingEntries.map(([building], index) => [`B${index + 1}`, building]));
    setChartOverview('analytics-building-overview', leadingBuilding
        ? `${leadingBuilding[0]} contains the largest share of scheduled loads at ${asPercentage(leadingBuilding[1], totalLoads || 84)}% (${leadingBuilding[1]} loads).`
        : 'No scheduled building-load data is available.');
    renderChart('dashboard-building-loads-chart', {
        type: 'bar',
        data: {
            labels: buildingChartLabels,
            datasets: [{
                label: 'Scheduled Loads',
                data: buildingEntries.map(([, count]) => asPercentage(count, totalLoads || 84)),
                countData: buildingEntries.map(([, count]) => count),
                backgroundColor: '#38bdf8',
                hoverOffset: 0
            }]
        },
        options: {
            responsive: false,
            animation: false,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, max: 100, ticks: { callback: v => `${v}%`, precision: 0 } } }
        }
    });

    window.__dashboardAnalyticsCharts = chartState;
}

function openAssignedUnitsTracking() {
    const modal = document.getElementById('assigned-units-modal');
    const facultyContainer = document.getElementById('faculty-loading-gaps');
    const sectionContainer = document.getElementById('section-loading-gaps');
    const context = document.getElementById('assigned-units-modal-context');
    if (!modal || !facultyContainer || !sectionContainer) return;

    const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
    }[character]));
    const activeSchoolYear = State.db.schoolYears?.[0] || 'all school years';
    const activeSemester = '1';
    const loads = Array.isArray(State.db.loads) ? State.db.loads : [];

    if (context) context.innerText = `School Year: ${activeSchoolYear} | Semester: ${activeSemester}`;

    const facultyGaps = facultyRegistry.map(faculty => {
        const classification = CLASSIFICATION_SYSTEM[faculty.classification];
        const target = Number(classification?.minWeeklyLoad || 0);
        const assigned = calculateCumulativeLoadHours(faculty.name);
        return { faculty, target, assigned, remaining: target - assigned };
    }).filter(item => item.faculty.active !== false && item.target > 0 && item.remaining > 0);

    facultyContainer.innerHTML = facultyGaps.length
        ? facultyGaps.map(item => `
            <div class="rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <div class="flex items-start justify-between gap-3">
                    <div>
                        <p class="font-semibold text-gray-900">${escapeHtml(item.faculty.name)}</p>
                        <p class="text-xs text-gray-500">${escapeHtml(item.faculty.classification || 'Unclassified')} | ${escapeHtml(item.faculty.program || 'No program')}</p>
                    </div>
                    <span class="text-sm font-bold text-amber-700">${item.remaining} units needed</span>
                </div>
                <p class="mt-2 text-xs text-gray-600">Assigned: ${item.assigned} / Target: ${item.target} units</p>
                <div class="mt-2 h-2 w-full overflow-hidden rounded-full bg-amber-200">
                    <div class="h-full rounded-full bg-amber-500" style="width: ${Math.min(100, Math.round((item.assigned / item.target) * 100))}%"></div>
                </div>
            </div>
        `).join('')
        : '<p class="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">All active professors have reached their target load.</p>';

    const sectionGaps = [];
    Object.entries(State.db.programs || {}).forEach(([programKey, program]) => {
        const programName = program?.name || programKey;
        const sections = Array.isArray(program?.sections) ? program.sections : [];
        Object.entries(program?.subjects || {}).forEach(([yearLevel, semesters]) => {
            Object.entries(semesters || {}).forEach(([semester, subjects]) => {
                (Array.isArray(subjects) ? subjects : []).forEach(subject => {
                    sections.forEach(section => {
                        const assigned = loads
                            .filter(load => load.program === programName
                                && load.sub === subject.name
                                && load.sec === section
                                && (!State.db.schoolYears?.[0] || load.sy === activeSchoolYear)
                                && String(load.semester || '1') === String(semester || activeSemester))
                            .reduce((sum, load) => sum + (Number(load.units) || 0), 0);
                        const remaining = Math.max(0, (Number(subject.units) || 0) - assigned);
                        if (remaining > 0) {
                            sectionGaps.push({ programName, section, subject: subject.name, yearLevel, semester, remaining });
                        }
                    });
                });
            });
        });
    });

    sectionContainer.innerHTML = sectionGaps.length
        ? sectionGaps.map(item => `
            <div class="rounded-2xl border border-blue-200 bg-blue-50 p-4">
                <div class="flex items-start justify-between gap-3">
                    <div>
                        <p class="font-semibold text-gray-900">${escapeHtml(item.programName)} | ${escapeHtml(item.section)}</p>
                        <p class="text-xs text-gray-500">${escapeHtml(item.subject)} | Year ${escapeHtml(item.yearLevel)} | Semester ${escapeHtml(item.semester)}</p>
                    </div>
                    <span class="text-sm font-bold text-blue-700">${item.remaining} units needed</span>
                </div>
            </div>
        `).join('')
        : '<p class="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">All listed subjects are fully loaded for the selected school year and semester.</p>';

    modal.classList.remove('hidden');
}

function closeAssignedUnitsTracking() {
    document.getElementById('assigned-units-modal')?.classList.add('hidden');
}

function getDashboardLoadingProgress() {
    const activeSchoolYear = State.db.schoolYears?.[0] || '';
    const activeSemester = '1';
    let requiredUnits = 0;
    Object.values(State.db.programs || {}).forEach(program => {
        const sectionCount = Array.isArray(program?.sections) ? program.sections.length : 0;
        Object.values(program?.subjects || {}).forEach(semesters => {
            Object.values(semesters || {}).forEach(subjects => {
                (Array.isArray(subjects) ? subjects : []).forEach(subject => {
                    requiredUnits += (Number(subject.units) || 0) * sectionCount;
                });
            });
        });
    });

    const assignedUnits = (State.db.loads || [])
        .filter(load => (!activeSchoolYear || load.sy === activeSchoolYear)
            && String(load.semester || '1') === activeSemester)
        .reduce((sum, load) => sum + (Number(load.units) || 0), 0);
    const percentage = requiredUnits > 0
        ? Math.min(100, Math.round((assignedUnits / requiredUnits) * 100))
        : 0;

    return { assignedUnits, requiredUnits, percentage, activeSchoolYear, activeSemester };
}

function renderDashboard() {
    const cardTotalFaculty = document.getElementById('card-total-faculty');
    const cardActiveFaculty = document.getElementById('card-active-faculty') || document.getElementById('dash-prof-count');
    const cardInactiveFaculty = document.getElementById('card-inactive-faculty');
    const cardPrograms = document.getElementById('card-active-programs') || document.getElementById('dash-prog-count');
    const cardLoads = document.getElementById('card-assigned-loads') || document.getElementById('dash-load-count');
    const cardConflicts = document.getElementById('card-conflicts-detected') || document.getElementById('dash-conflict-count');
    const cardNewBuildingFacilities = document.getElementById('card-new-building-facilities');
    const cardOldBuildingFacilities = document.getElementById('card-old-building-facilities');
    const cardTotalSections = document.getElementById('card-total-sections');
    const cardAssignedUnits = document.getElementById('card-assigned-units');
    const cardAssignedUnitsPercent = document.getElementById('card-assigned-units-percent');
    const cardAssignedUnitsBattery = document.getElementById('card-assigned-units-battery');
    const cardSchedulingConflicts = document.getElementById('card-scheduling-conflicts');
    const cardOverloadedFaculty = document.getElementById('card-overloaded-faculty');

    const newBuildingFacilities = Array.isArray(State.db.rooms) ? State.db.rooms.filter(r => r.building === 'New Building').length : 0;
    const oldBuildingFacilities = Array.isArray(State.db.rooms) ? State.db.rooms.filter(r => r.building === 'Main Building').length : 0;
    const activeCount = facultyRegistry.filter(isFacultyActive).length;
    const inactiveCount = facultyRegistry.filter(f => !isFacultyActive(f)).length;
    const totalFaculty = facultyRegistry.length;
    const programCount = Object.keys(State.db.programs || {}).length;
    const totalLoads = Array.isArray(State.db.loads) ? State.db.loads.length : 0;
    const totalSections = Object.values(State.db.programs || {}).reduce((sum, program) => sum + (Array.isArray(program.sections) ? program.sections.length : 0), 0);
    const loadingProgress = getDashboardLoadingProgress();
    const assignedUnits = loadingProgress.assignedUnits;
    const schedulingConflicts = Array.isArray(State.db.loads)
        ? State.db.loads.reduce((count, load, index, loads) => {
            const loadTime = load.time ? parseTimeRange(load.time) : null;
            if (!loadTime || !load.day) return count;

            return count + loads.slice(index + 1).filter(other => {
                if (!other.day || other.day !== load.day) return false;
                if (other.sy !== load.sy || other.semester !== load.semester) return false;
                if (!other.time || !rangesOverlap(loadTime, parseTimeRange(other.time))) return false;
                return load.prof === other.prof || load.room === other.room || load.sec === other.sec;
            }).length;
        }, 0)
        : 0;
    const overloadedFaculty = facultyRegistry.filter(faculty => {
        const limits = getLoadLimitsForFaculty(faculty);
        const maximum = limits?.totalMaxLoad || GLOBAL_MAX_LOAD_CAP;
        return calculateCumulativeLoadHours(faculty.name) > maximum;
    }).length;
    if (cardTotalFaculty) cardTotalFaculty.innerText = totalFaculty;
    if (cardActiveFaculty) cardActiveFaculty.innerText = activeCount;
    if (cardInactiveFaculty) cardInactiveFaculty.innerText = inactiveCount;
    if (cardPrograms) cardPrograms.innerText = programCount;
    if (cardLoads) cardLoads.innerText = totalLoads;
    if (cardConflicts) cardConflicts.innerText = schedulingConflicts;
    if (cardNewBuildingFacilities) cardNewBuildingFacilities.innerText = newBuildingFacilities;
    if (cardOldBuildingFacilities) cardOldBuildingFacilities.innerText = oldBuildingFacilities;
    if (cardTotalSections) cardTotalSections.innerText = totalSections;
    if (cardAssignedUnits) cardAssignedUnits.innerText = assignedUnits;
    if (cardAssignedUnitsPercent) cardAssignedUnitsPercent.innerText = `${loadingProgress.percentage}%`;
    if (cardAssignedUnitsBattery) cardAssignedUnitsBattery.style.width = `${loadingProgress.percentage}%`;
    if (cardSchedulingConflicts) cardSchedulingConflicts.innerText = schedulingConflicts;
    if (cardOverloadedFaculty) cardOverloadedFaculty.innerText = overloadedFaculty;

    const assignedUnitsTrigger = document.getElementById('card-assigned-units-trigger');
    const assignedUnitsClose = document.getElementById('assigned-units-modal-close');
    if (assignedUnitsTrigger && !assignedUnitsTrigger.dataset.bound) {
        assignedUnitsTrigger.addEventListener('click', openAssignedUnitsTracking);
        assignedUnitsTrigger.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openAssignedUnitsTracking();
            }
        });
        assignedUnitsTrigger.dataset.bound = 'true';
    }
    if (assignedUnitsClose && !assignedUnitsClose.dataset.bound) {
        assignedUnitsClose.addEventListener('click', closeAssignedUnitsTracking);
        assignedUnitsClose.dataset.bound = 'true';
    }

    const analyticsPanel = document.getElementById('dashboard-analytics-panel');
    const dashboardMainContent = document.getElementById('dashboard-main-content');
    const dashboardMainCards = document.getElementById('dashboard-main-cards');
    const analyticsToggle = document.getElementById('dashboard-analytics-toggle');
    const analyticsClose = document.getElementById('dashboard-analytics-close');
    const analyticsTotalFaculty = document.getElementById('analytics-total-faculty');
    const analyticsActiveFaculty = document.getElementById('analytics-active-faculty');
    const analyticsInactiveFaculty = document.getElementById('analytics-inactive-faculty');
    const analyticsActivePrograms = document.getElementById('analytics-active-programs');
    const analyticsAssignedLoads = document.getElementById('analytics-assigned-loads');
    const analyticsPrograms = document.getElementById('dashboard-analytics-programs');

    const regularFacultyCount = facultyRegistry.filter(f => String(f.employmentType || '').toLowerCase() === 'regular').length;
    const partTimeFacultyCount = facultyRegistry.filter(f => String(f.employmentType || '').toLowerCase().includes('part')).length;
    const subjectCount = Object.values(State.db.programs || {}).reduce((sum, prog) => sum + countProgramSubjects(prog), 0);

    if (analyticsTotalFaculty) analyticsTotalFaculty.innerText = totalFaculty;
    if (analyticsActiveFaculty) analyticsActiveFaculty.innerText = regularFacultyCount;
    if (analyticsInactiveFaculty) analyticsInactiveFaculty.innerText = partTimeFacultyCount;
    if (analyticsActivePrograms) analyticsActivePrograms.innerText = subjectCount;
    if (analyticsAssignedLoads) analyticsAssignedLoads.innerText = totalLoads;

    if (analyticsPrograms) {
        const programs = Object.entries(State.db.programs || {}).map(([id, prog]) => ({
            id,
            name: prog.name || id,
            faculty: getProgramFacultyList(prog.name || id).length,
            sections: (prog.sections || []).length,
            subjects: countProgramSubjects(prog)
        }));

        if (programs.length > 0) {
            analyticsPrograms.innerHTML = programs.map(p => `
                <div class="rounded-2xl border border-slate-700 bg-slate-800 p-4">
                    <div class="flex items-center justify-between gap-3">
                        <p class="text-sm font-semibold text-white">${escapeHtml(p.name)}</p>
                        <span class="rounded-full bg-slate-700 px-2 py-1 text-[10px] uppercase tracking-wide text-slate-200">${p.sections} sections</span>
                    </div>
                    <div class="mt-3 flex gap-4 text-xs text-slate-300">
                        <span>👥 ${p.faculty} faculty</span>
                        <span>📚 ${p.subjects} subjects</span>
                    </div>
                </div>
            `).join('');
        } else {
            analyticsPrograms.innerHTML = '<p class="text-sm text-slate-300">No program analytics available yet.</p>';
        }
    }

    if (analyticsToggle && analyticsClose && analyticsPanel) {
        const setAnalyticsVisibility = (show) => {
            analyticsPanel.classList.toggle('hidden', !show);
            if (dashboardMainContent) dashboardMainContent.classList.toggle('hidden', show);
            if (dashboardMainCards) dashboardMainCards.classList.toggle('hidden', show);
            analyticsToggle.innerHTML = show
                ? '<i data-lucide="x" class="w-4 h-4"></i><span>Hide Analytics</span>'
                : '<i data-lucide="bar-chart-3" class="w-4 h-4"></i><span>Analytics</span>';
            const sidebarAnalytics = document.getElementById('sidebar-analytics-item');
            const sidebarDashboard = document.getElementById('sidebar-dashboard-item');
            if (sidebarAnalytics) sidebarAnalytics.classList.toggle('active-nav', show);
            if (sidebarDashboard) sidebarDashboard.classList.toggle('active-nav', !show);
            if (window.lucide) window.lucide.createIcons();
            if (show) {
                renderDashboardAnalyticsCharts();
            }
        };

        if (!analyticsToggle.dataset.bound) {
            analyticsToggle.addEventListener('click', () => {
                const next = analyticsPanel.classList.contains('hidden');
                setAnalyticsVisibility(next);
            });
            analyticsClose.addEventListener('click', () => setAnalyticsVisibility(false));
            analyticsToggle.dataset.bound = 'true';

            const sidebarAnalytics = document.getElementById('sidebar-analytics-item');
            if (sidebarAnalytics && !sidebarAnalytics.dataset.bound) {
                sidebarAnalytics.addEventListener('click', (e) => {
                    e.preventDefault();
                    setAnalyticsVisibility(true);
                });
                sidebarAnalytics.dataset.bound = 'true';
            }
            const sidebarDashboard = document.getElementById('sidebar-dashboard-item');
            if (sidebarDashboard && !sidebarDashboard.dataset.bound) {
                sidebarDashboard.addEventListener('click', (e) => {
                    if (!analyticsPanel.classList.contains('hidden')) {
                        e.preventDefault();
                        setAnalyticsVisibility(false);
                    }
                });
                sidebarDashboard.dataset.bound = 'true';
            }
        }

        if (window.location.hash === '#analytics') {
            setAnalyticsVisibility(true);
        } else if (!analyticsPanel.classList.contains('hidden')) {
            renderDashboardAnalyticsCharts();
        }
    }

    const currentSyEl = document.getElementById('dashboard-current-sy');
    if (currentSyEl) currentSyEl.innerText = State.db.schoolYears[0] || 'N/A';

    const programsList = document.getElementById('dashboard-programs-list');
    if (programsList) {
        const programs = Object.entries(State.db.programs).map(([id, prog]) => ({
            id,
            name: prog.name || id,
            faculty: (prog.profs || []).length,
            sections: (prog.sections || []).length,
            subjects: Object.values(prog.subjects || {}).reduce((sum, s) => sum + Object.values(s).reduce((c, d) => c + d.length, 0), 0)
        }));

        if (programs.length > 0) {
            programsList.innerHTML = programs.map(p => `
                <div class="p-4 bg-gray-50 rounded-2xl border border-gray-200 hover:border-gray-300 transition">
                    <div class="flex items-start justify-between">
                        <div class="flex-1">
                            <p class="font-semibold text-gray-900">${escapeHtml(p.name)}</p>
                            <p class="text-xs text-gray-500 mt-1">
                                <span class="mr-4">📚 ${p.subjects} Subjects</span>
                                <span class="mr-4">👥 ${p.faculty} Faculty</span>
                                <span>📋 ${p.sections} Sections</span>
                            </p>
                        </div>
                        <button type="button" data-program-id="${escapeHtml(p.id)}" class="px-3 py-1 text-xs bg-blue-100 text-blue-700 rounded-full hover:bg-blue-200 transition">Select</button>
                    </div>
                </div>
            `).join('');
            programsList.querySelectorAll('[data-program-id]').forEach(button => {
                button.addEventListener('click', () => switchActiveProgram(button.dataset.programId));
            });
        } else {
            programsList.innerHTML = '<p class="text-sm text-gray-500 text-center py-4">No programs created yet</p>';
        }
    }
}

function populateFacultyDropdowns() {
    const facultySelector = document.getElementById('faculty-selector');
    const designeeDropdown = document.getElementById('designee-dropdown');
    if (!facultySelector && !designeeDropdown) return;
    if (facultySelector) {
        facultySelector.innerHTML = '';
        facultyRegistry.forEach(f => {
            const opt = document.createElement('option');
            opt.value = f.id;
            opt.textContent = f.name;
            facultySelector.appendChild(opt);
        });
    }
    if (designeeDropdown) {
        designeeDropdown.innerHTML = '';
        designationOptions.forEach(text => {
            const opt = document.createElement('option');
            opt.value = text;
            opt.textContent = text;
            designeeDropdown.appendChild(opt);
        });
        handleFacultySelectorChange();
    }
}

function displayFacultyDetailsModal(facultyId) {
    const faculty = facultyRegistry.find(f => f.id === facultyId);
    if (!faculty) return;

    const totalLoad = calculateCumulativeLoadHours(faculty.name);
    const limits = getLoadLimitsForFaculty(faculty);

    let loadInfoHTML = '';
    if (limits) {
        loadInfoHTML = `
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                ${Object.entries(limits.loadLimits).map(([type, limit]) => `
                    <div class="rounded-3xl bg-gradient-to-br from-slate-50 to-slate-100 p-4 border border-slate-200">
                        <p class="text-xs uppercase text-slate-500 font-semibold">${type}</p>
                        <p class="font-bold text-gray-900 mt-2">${limit} units max</p>
                    </div>
                `).join('')}
            </div>
        `;
    }

    openModal({
        title: faculty.name,
        submitLabel: 'Close',
        body: `
            <div class="space-y-6">
                <div class="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                    <div>
                        <h4 class="text-2xl font-bold text-gray-900">${faculty.name}</h4>
                        <p class="text-sm text-gray-500 mt-2">${getTitleLabel(faculty)} • ${faculty.baseDesignation}</p>
                        <p class="text-sm text-slate-600">${faculty.specialization || 'N/A'}</p>
                    </div>
                    <div class="flex flex-col gap-2 text-right">
                        <span class="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold uppercase text-slate-700">${faculty.program}</span>
                        <span class="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold uppercase text-blue-700">${faculty.employmentType}</span>
                        <span class="inline-flex items-center gap-2 rounded-full bg-purple-50 px-3 py-1 text-xs font-semibold uppercase text-purple-700">${faculty.classification}</span>
                        <span class="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold uppercase ${faculty.active === false ? 'bg-red-50 text-red-700 border border-red-100' : 'bg-emerald-50 text-emerald-700 border border-emerald-100'}">${faculty.active === false ? 'Inactive' : 'Active'}</span>
                    </div>
                </div>
                
                ${loadInfoHTML}
                
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                        <p class="text-xs uppercase text-slate-400 font-semibold">License No.</p>
                        <p class="mt-2 font-bold text-gray-900">${faculty.licenseNumber || 'N/A'}</p>
                    </div>
                    <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                        <p class="text-xs uppercase text-slate-400 font-semibold">Employment Type</p>
                        <p class="mt-2 font-bold text-gray-900">${faculty.employmentType}</p>
                    </div>
                </div>

                <div class="mt-4 pt-4 border-t border-slate-200 flex items-center justify-between">
                    <div>
                        <span class="text-xs text-slate-500 font-medium">Faculty Status:</span>
                        <span class="ml-1 text-xs font-bold ${faculty.active === false ? 'text-red-600' : 'text-emerald-700'}">${faculty.active === false ? 'Inactive (OFF)' : 'Active (ON)'}</span>
                    </div>
                    <button type="button" onclick="setFacultyActiveStatus('${faculty.id}', ${faculty.active === false}); closeModal();" class="px-3.5 py-1.5 rounded-xl border text-xs font-bold transition ${faculty.active === false ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100' : 'bg-red-50 text-red-600 border-red-200 hover:bg-red-100'}">
                        Toggle to ${faculty.active === false ? 'Active (ON)' : 'Inactive (OFF)'}
                    </button>
                </div>
            </div>
        `,
        onSubmit: () => {
            closeModal();
        }
    });
}

function selectFaculty(facultyId) {
    if (!facultyId) return;
    const faculty = facultyRegistry.find(f => f.id === facultyId);
    const profileSelect = document.getElementById('faculty-profile-select');
    if (profileSelect) {
        profileSelect.value = facultyId;
        displaySelectedFacultyProfile();
        showBanner(`Selected faculty profile: ${faculty ? faculty.name : facultyId}`, 'success');
        return;
    }

    // If on Faculty Status page, display details in modal instead of navigating
    const facultyStatusContent = document.getElementById('faculty-status-content');
    if (facultyStatusContent) {
        displayFacultyDetailsModal(facultyId);
        return;
    }

    window.location.href = `faculty-profile.html?faculty=${encodeURIComponent(facultyId)}`;
}

function applyQuerySelections() {
    const query = new URLSearchParams(window.location.search);
    const facultyId = query.get('faculty');
    if (!facultyId) return;
    const profileSelect = document.getElementById('faculty-profile-select');
    if (profileSelect) {
        profileSelect.value = facultyId;
        displaySelectedFacultyProfile();
    }
}

function ensureModalRoot() {
    if (document.getElementById('global-modal-root')) return;
    const root = document.createElement('div');
    root.id = 'global-modal-root';
    root.className = 'fixed inset-0 z-50 hidden items-center justify-center overflow-auto bg-black/40 p-4';
    root.innerHTML = `<div id="global-modal-panel" class="w-full max-w-4xl rounded-3xl bg-white shadow-2xl overflow-hidden"></div>`;
    document.body.appendChild(root);
}

function closeModal() {
    if (window._emailPollInterval) {
        clearInterval(window._emailPollInterval);
        window._emailPollInterval = null;
    }
    if (window._forgotPasswordPollInterval) {
        clearInterval(window._forgotPasswordPollInterval);
        window._forgotPasswordPollInterval = null;
    }
    if (window._auditTrailPollInterval) {
        clearInterval(window._auditTrailPollInterval);
        window._auditTrailPollInterval = null;
    }
    const root = document.getElementById('global-modal-root');
    if (!root) return;
    root.classList.add('hidden');
    root.classList.remove('flex');
    const panel = document.getElementById('global-modal-panel');
    if (panel) panel.innerHTML = '';
    document.removeEventListener('keydown', handleModalKeydown);
}

function handleModalKeydown(event) {
    if (event.key === 'Escape') closeModal();
}

async function renderFacultyChart(ctx, data, label) {
    return new Chart(ctx, {
        type: 'bar',
        data: {
            labels: Object.keys(data),
            datasets: [{ label, data: Object.values(data), backgroundColor: ['#3b82f6', '#ef4444', '#10b981', '#f59e0b'] }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { position: 'bottom' } },
            scales: { y: { beginAtZero: true } }
        }
    });
}

async function openFacultyModal(statusFilter) {
    const filtered = facultyRegistry.filter(f => statusFilter === 'Active' ? f.active !== false : f.active === false);
    const regularCount = filtered.filter(f => f.employmentType?.toLowerCase() === 'regular').length;
    const partTimeCount = filtered.filter(f => f.employmentType && f.employmentType.toLowerCase() !== 'regular').length;
    const baccCount = filtered.filter(f => f.educationalAttainment?.baccalaureate).length;
    const gradCount = filtered.filter(f => f.educationalAttainment?.masters || f.educationalAttainment?.doctorate).length;

    const backdrop = document.createElement('div');
    backdrop.className = 'fixed inset-0 bg-black/30 flex items-center justify-center z-50';
    const modal = document.createElement('div');
    modal.className = 'bg-white rounded-xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto';

    modal.innerHTML = `
        <div class="flex justify-between items-center mb-6">
            <h3 class="text-xl font-bold">${statusFilter} Faculty Overview</h3>
            <button class="text-gray-500 hover:text-gray-800" onclick="document.body.removeChild(this.parentElement.parentElement.parentElement)">✕</button>
        </div>
        <div class="grid grid-cols-2 gap-6 mb-6">
            <canvas id="chart-emp"></canvas>
            <canvas id="chart-edu"></canvas>
        </div>
        <table class="w-full text-left text-sm border-t">
            <thead class="bg-gray-50"><tr><th class="p-2">Name</th><th class="p-2">Type</th><th class="p-2">Highest Education</th></tr></thead>
            <tbody>${filtered.map(f => `<tr><td class="p-2 border-t">${f.name}</td><td class="p-2 border-t">${f.employmentType}</td><td class="p-2 border-t">${f.educationalAttainment?.doctorate ? 'Doctorate' : (f.educationalAttainment?.masters ? 'Masters' : 'Baccalaureate')}</td></tr>`).join('')}</tbody>
        </table>
    `;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    setTimeout(() => {
        renderFacultyChart(document.getElementById('chart-emp'), { Regular: regularCount, PartTime: partTimeCount }, 'Employment');
        renderFacultyChart(document.getElementById('chart-edu'), { Bacc: baccCount, Grad: gradCount }, 'Education');
    }, 100);
}


function openModal({ title, body, submitLabel = 'Save', cancelLabel = 'Cancel', onSubmit, onCancel }) {
    ensureModalRoot();
    const root = document.getElementById('global-modal-root');
    const panel = document.getElementById('global-modal-panel');
    if (!root || !panel) return;
    panel.innerHTML = `
        <div class="border-b border-slate-200 p-5 flex items-center justify-between">
            <div>
                <h3 class="text-xl font-bold text-slate-900">${title}</h3>
            </div>
            <button id="global-modal-close" class="text-slate-400 hover:text-slate-900" type="button"><i data-lucide="x" class="w-5 h-5"></i></button>
        </div>
        <div class="p-6 overflow-y-auto max-h-[calc(90vh-170px)]">${body}</div>
        <div class="flex items-center justify-end gap-3 border-t border-slate-200 p-5">
            <button id="global-modal-cancel" class="px-4 py-2 rounded-2xl border border-slate-300 text-sm text-slate-700 hover:bg-slate-100" type="button">${cancelLabel}</button>
            ${(submitLabel && submitLabel !== 'null') ? `<button id="global-modal-submit" class="px-4 py-2 rounded-2xl bg-[#7f0000] text-white text-sm font-bold hover:bg-[#660000]" type="button">${submitLabel}</button>` : ''}
        </div>
    `;
    root.classList.remove('hidden');
    root.classList.add('flex');
    document.getElementById('global-modal-close').onclick = closeModal;
    document.getElementById('global-modal-cancel').onclick = () => {
        if (typeof onCancel === 'function') onCancel();
        else closeModal();
    };
    const submitBtn = document.getElementById('global-modal-submit');
    if (submitBtn) {
        submitBtn.onclick = () => {
            onSubmit?.();
        };
    }

    // Attach event listeners for modal form controls
    const unitsInput = document.getElementById('ld-units');
    if (unitsInput) {
        unitsInput.addEventListener('change', updateModalTimeDropdown);
        unitsInput.addEventListener('input', updateModalTimeDropdown);
    }

    document.addEventListener('keydown', handleModalKeydown);
    lucide.createIcons();
}

window.editSubject = editSubject;
window.openModal = openModal;
window.closeModal = closeModal;

function getProgramPalette(programName) {
    const key = String(programName || '').toUpperCase();
    // Match by abbreviation or full name
    const isHM = key.includes('BSHM') || key.includes('HOSPITALITY');
    const isIT = key.includes('BSIT') || key.includes('INFORMATION TECH');
    const isOA = key.includes('BSOA') || key.includes('OFFICE ADMIN');
    const isCPE = key.includes('BSCPE') || key.includes('COMPUTER ENG');
    if (isHM) return { row: 'bg-red-100 text-red-900', pill: 'bg-red-50 text-red-700', card: 'border-red-200 bg-red-50 text-red-900', border: 'border-red-300', badge: 'bg-red-200 text-red-800' };
    if (isIT) return { row: 'bg-sky-100 text-sky-900', pill: 'bg-sky-50 text-sky-700', card: 'border-sky-200 bg-sky-50 text-sky-900', border: 'border-sky-300', badge: 'bg-sky-200 text-sky-800' };
    if (isOA) return { row: 'bg-violet-100 text-violet-900', pill: 'bg-violet-50 text-violet-700', card: 'border-violet-200 bg-violet-50 text-violet-900', border: 'border-violet-300', badge: 'bg-violet-200 text-violet-800' };
    if (isCPE) return { row: 'bg-emerald-100 text-emerald-900', pill: 'bg-emerald-50 text-emerald-700', card: 'border-emerald-200 bg-emerald-50 text-emerald-900', border: 'border-emerald-300', badge: 'bg-emerald-200 text-emerald-800' };
    return null;
}

function openAddProgramModal() {
    if (!isAcademicHeadUser()) {
        showBanner('Only Academic Head users can add new programs.', 'error');
        return;
    }
    openModal({
        title: 'Add Active Program',
        submitLabel: 'Add Program',
        body: `
            <div class="space-y-4">
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Program Name</label>
                    <input id="modal-program-name" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" placeholder="e.g. BSIT" />
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Program Code</label>
                    <input id="modal-program-code" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" placeholder="e.g. BSIT" />
                    <p class="text-xs text-slate-500 mt-2">Program code is used for schedule color coding.</p>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const name = document.getElementById('modal-program-name')?.value.trim();
            const code = document.getElementById('modal-program-code')?.value.trim();
            if (!name) {
                showBanner('Please enter the program name.', 'error');
                return;
            }
            const programKey = code || name;
            if (State.db.programs[programKey]) {
                showBanner('Program already exists.', 'error');
                return;
            }
            const submitBtn = document.getElementById('global-modal-submit');
            if (submitBtn) submitBtn.disabled = true;
            try {
                await createProgramAPI(programKey);
            } catch (error) {
                console.error('Unable to add program:', error);
                showBanner(`Unable to add program: ${error.message}`, 'error');
                if (submitBtn) submitBtn.disabled = false;
                return;
            }
            State.db.programs[programKey] = { profs: [], sections: [], subjects: {}, bridgingSubjects: [] };
            State.activeProgram = programKey;
            persistState();
            renderPageSections();
            closeModal();
            showBanner(`Program “${programKey}” was added and selected.`, 'success');
        }
    });
}

function openEditActiveProgramModal() {
    if (!State.activeProgram) {
        showBanner('No active program is selected to rename.', 'error');
        return;
    }
    if (!isAcademicHeadUser()) {
        showBanner('Only Academic Head users can rename programs.', 'error');
        return;
    }
    openModal({
        title: 'Rename Active Program',
        submitLabel: 'Save Changes',
        body: `
            <div class="space-y-4">
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Current Name</label>
                    <input id="modal-edit-program-name" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" value="${escapeHtml(State.activeProgram)}" />
                </div>
            </div>
        `,
        onSubmit: async () => {
            const newName = document.getElementById('modal-edit-program-name')?.value.trim();
            if (!newName) {
                showBanner('Please enter a new program name.', 'error');
                return;
            }
            const oldName = State.activeProgram;
            if (newName === oldName) {
                closeModal();
                return;
            }
            if (State.db.programs[newName]) {
                showBanner('A program with that name already exists.', 'error');
                return;
            }
            const submitBtn = document.getElementById('global-modal-submit');
            if (submitBtn) submitBtn.disabled = true;
            try {
                await renameProgramAPI(oldName, newName);
            } catch (error) {
                console.error('Unable to rename program:', error);
                showBanner(`Unable to rename program: ${error.message}`, 'error');
                if (submitBtn) submitBtn.disabled = false;
                return;
            }
            const programData = State.db.programs[oldName];
            delete State.db.programs[oldName];
            State.db.programs[newName] = programData;
            facultyRegistry.forEach(f => {
                if (f.program) {
                    const parts = String(f.program).split(',').map(p => p.trim());
                    if (parts.includes(oldName)) {
                        f.program = parts.map(p => (p === oldName ? newName : p)).join(', ');
                    }
                }
            });
            State.db.loads.forEach(load => {
                if (load.program === oldName) load.program = newName;
            });
            State.activeProgram = newName;
            persistState();
            renderPageSections();
            closeModal();
            showBanner(`Program renamed to ${newName}.`, 'success');
        }
    });
}

function openAddSectionModal() {
    if (!State.activeProgram) {
        showBanner('Select or add an active program first.', 'error');
        return;
    }
    openModal({
        title: isAcademicHeadUser() ? 'Add Section' : 'Request New Section',
        submitLabel: isAcademicHeadUser() ? 'Add Section' : 'Submit Request',
        body: `
            <div class="space-y-4">
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Section Name</label>
                    <input id="modal-section-name" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" placeholder="e.g. BSIT 1-1" />
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Program</label>
                    <select id="modal-section-program" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                        ${Object.keys(State.db.programs || {}).sort().map(program => `<option value="${escapeHtml(program)}" ${program === State.activeProgram ? 'selected' : ''}>${escapeHtml(program)}</option>`).join('')}
                    </select>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const sectionName = document.getElementById('modal-section-name')?.value.trim();
            const programName = document.getElementById('modal-section-program')?.value;
            if (!sectionName) {
                showBanner('Please enter the new section name.', 'error');
                return;
            }
            const program = State.db.programs[programName];
            if (!program) {
                showBanner('Program not found.', 'error');
                return;
            }
            if (!Array.isArray(program.sections)) program.sections = [];
            if (program.sections.some(s => String(s).trim().toLowerCase() === sectionName.toLowerCase())) {
                showBanner('Section already exists.', 'error');
                return;
            }
            if (!isAcademicHeadUser()) {
                const queued = queueApprovalAction('section_add', { programName, sectionName });
                if (!queued) return;
                closeModal();
                showBanner(`Adding section ${sectionName} is pending Academic Head approval.`, 'info');
                return;
            }
            const submitBtn = document.getElementById('global-modal-submit');
            if (submitBtn) submitBtn.disabled = true;
            try {
                await createSectionAPI(programName, sectionName);
            } catch (error) {
                console.error('Unable to add section:', error);
                showBanner(`Unable to add section: ${error.message}`, 'error');
                if (submitBtn) submitBtn.disabled = false;
                return;
            }
            program.sections.push(sectionName);
            if (programName !== State.activeProgram) {
                State.activeProgram = programName;
            }
            persistState();
            renderPageSections();
            closeModal();
            showBanner(`Added section “${sectionName}” to ${programName}.`, 'success');
        }
    });
}

function updateSubjectTotalHours(prefix) {
    const lecture = Math.max(0, Number(document.getElementById(`${prefix}-lec`)?.value) || 0);
    const lab = Math.max(0, Number(document.getElementById(`${prefix}-lab`)?.value) || 0);
    const total = Math.round((lecture + lab) * 100) / 100;
    const totalInput = document.getElementById(`${prefix}-units`);
    if (totalInput) totalInput.value = total;
}

function updateBridgingSubjectFields(prefix) {
    // Semester field is always visible regardless of subject type
}

function openAddSubjectModal() {
    if (!State.activeProgram) {
        showBanner('Select or add an active program first.', 'error');
        return;
    }
    const defaultYear = State.resourceYearLevel || '1st Year';
    const yearOptionsList = ['1st Year', '2nd Year', '3rd Year', '4th Year'];
    if (defaultYear && !yearOptionsList.includes(defaultYear)) yearOptionsList.push(defaultYear);

    const defaultSemester = State.resourceSemester || '1st Semester';
    const semOptionsList = ['1st Semester', '2nd Semester', 'Summer Term'];
    if (defaultSemester && !semOptionsList.includes(defaultSemester)) semOptionsList.push(defaultSemester);

    openModal({
        title: isAcademicHeadUser() ? 'Add Subject' : 'Request New Subject',
        submitLabel: isAcademicHeadUser() ? 'Add Subject' : 'Submit Request',
        body: `
            <div class="space-y-4">
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Subject Title</label>
                    <input id="modal-subject-name" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" placeholder="e.g. Introduction to Programming" />
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Subject Type</label>
                    <select id="modal-subject-type" onchange="updateBridgingSubjectFields('modal-subject')" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                        <option value="regular">Regular Subject</option>
                        <option value="bridging">Bridging Subject</option>
                    </select>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Lecture Hours</label>
                        <input id="modal-subject-lec" type="number" min="0" max="30" step="0.5" value="3" oninput="updateSubjectTotalHours('modal-subject')" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Lab Hours</label>
                        <input id="modal-subject-lab" type="number" min="0" max="30" step="0.5" value="0" oninput="updateSubjectTotalHours('modal-subject')" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Total Hours</label>
                        <input id="modal-subject-units" type="number" value="3" readonly class="w-full rounded-2xl border border-slate-200 bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-700" />
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Year Level</label>
                        <select id="modal-subject-year" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                            ${yearOptionsList.map(y => `<option value="${escapeHtml(y)}" ${y === defaultYear ? 'selected' : ''}>${escapeHtml(y)}</option>`).join('')}
                        </select>
                    </div>
                    <div id="modal-subject-semester-field">
                        <label class="block text-sm font-medium text-slate-700 mb-2">Semester</label>
                        <select id="modal-subject-semester" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                            ${semOptionsList.map(s => `<option value="${escapeHtml(s)}" ${s === defaultSemester ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Program</label>
                    <select id="modal-subject-program" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                        ${Object.keys(State.db.programs || {}).sort().map(program => `<option value="${escapeHtml(program)}" ${program === State.activeProgram ? 'selected' : ''}>${escapeHtml(program)}</option>`).join('')}
                    </select>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const subjectName = document.getElementById('modal-subject-name')?.value.trim();
            const lec = Math.max(0, Math.round((Number(document.getElementById('modal-subject-lec')?.value) || 0) * 100) / 100);
            const lab = Math.max(0, Math.round((Number(document.getElementById('modal-subject-lab')?.value) || 0) * 100) / 100);
            const units = Math.round((lec + lab) * 100) / 100;
            const yearLevel = document.getElementById('modal-subject-year')?.value.trim() || '1st Year';
            const isBridging = document.getElementById('modal-subject-type')?.value === 'bridging';
            const semester = document.getElementById('modal-subject-semester')?.value || '1st Semester';
            const programName = document.getElementById('modal-subject-program')?.value;
            if (!subjectName) {
                showBanner('Please enter the new subject title.', 'error');
                return;
            }
            if (units < 0.5 || units > 30) {
                showBanner('Lecture and lab hours must add up to between 0.5 and 30 hours.', 'error');
                return;
            }
            const program = State.db.programs[programName];
            if (!program) {
                showBanner('Program not found.', 'error');
                return;
            }
            const currName = getActiveViewedCurriculumName(programName);
            const activeCurrName = program.activeCurriculum || 'Default Curriculum';
            const targetSubjectsMap = (program.curriculums && program.curriculums[currName])
                ? program.curriculums[currName]
                : (program.subjects || (program.subjects = {}));
            const existingSame = (targetSubjectsMap?.[yearLevel]?.[semester] || []).find(
                s => String(s.name || '').trim().toLowerCase() === subjectName.toLowerCase()
            );
            if (existingSame) {
                showBanner(`Subject “${subjectName}” already exists under ${yearLevel} · ${semester}. Click it to edit its Lec/Lab hours.`, 'error');
                return;
            }
            const apiPayload = {
                program_name: programName,
                curriculum_name: currName,
                year_level: yearLevel,
                semester,
                subject_name: subjectName,
                lec_units: lec,
                lab_units: lab,
                is_bridging: isBridging,
                units
            };
            if (!isAcademicHeadUser()) {
                const queued = queueApprovalAction('subject_add', { programName, curriculumName: currName, yearLevel, semester, subjectName, lec_units: lec, lab_units: lab, is_bridging: isBridging, units, apiPayload });
                if (!queued) return;
                closeModal();
                showBanner(`Adding subject ${subjectName} is pending Academic Head approval.`, 'info');
                return;
            }
            const submitBtn = document.getElementById('global-modal-submit');
            if (submitBtn) submitBtn.disabled = true;
            try {
                await createSubjectAPI(apiPayload);
            } catch (error) {
                console.error('Unable to add subject:', error);
                showBanner(`Unable to add subject: ${error.message}`, 'error');
                if (submitBtn) submitBtn.disabled = false;
                return;
            }
            const newSubject = { name: subjectName, lec_units: lec, lab_units: lab, units, is_bridging: isBridging };
            if (!program.curriculums) program.curriculums = { [activeCurrName]: program.subjects || {} };
            if (!program.curriculums[currName]) program.curriculums[currName] = {};
            const writeMap = program.curriculums[currName];
            if (!writeMap[yearLevel]) writeMap[yearLevel] = {};
            if (!writeMap[yearLevel][semester]) writeMap[yearLevel][semester] = [];
            writeMap[yearLevel][semester].push(newSubject);
            if (currName === activeCurrName) {
                program.subjects = writeMap;
                syncProgramBridgingSubjects(program);
            }

            if (programName !== State.activeProgram) {
                State.activeProgram = programName;
            }
            if (State.resourceYearLevel && State.resourceYearLevel !== yearLevel) {
                State.resourceYearLevel = yearLevel;
            }
            if (State.resourceSemester && State.resourceSemester !== semester) {
                State.resourceSemester = semester;
            }

            persistState();
            renderProgramResources();
            if (typeof renderDashboard === 'function') renderDashboard();
            closeModal();
            showBanner(`Added subject “${subjectName}” (Lec ${lec} + Lab ${lab} = ${units}u) to ${programName}.`, 'success');
        }
    });
}

// =====================================================
// FACULTY DELETE — with name-confirmation verification
// =====================================================
function deleteFacultyWithVerification() {
    const selectedId = document.getElementById('faculty-profile-select')?.value;
    if (!selectedId) {
        showBanner('Select a faculty profile to delete first.', 'error');
        return;
    }
    const faculty = facultyRegistry.find(f => f.id === selectedId);
    if (!faculty) return;
    const isHead = isAcademicHeadUser();

    openModal({
        title: isHead ? '⚠️ Delete Faculty Record' : 'Request Faculty Deletion',
        submitLabel: isHead ? 'Permanently Delete' : 'Submit Request',
        body: `
            <div class="space-y-4">
                <div class="rounded-2xl bg-red-50 border border-red-200 p-4">
                    <p class="text-sm font-bold text-red-700 mb-1">${isHead ? 'This action cannot be undone.' : 'Academic Head approval is required.'}</p>
                    <p class="text-xs text-red-600">${isHead ? `Deleting <strong>${faculty.name}</strong> will permanently remove their profile and all associated data. Any existing load assignments for this faculty will also be removed.` : `Your request to delete <strong>${faculty.name}</strong> will be sent to the Academic Head. The record will remain until it is approved.`}</p>
                </div>
                <div>
                    <label class="block text-sm font-semibold text-slate-700 mb-2">
                        Type the faculty name to confirm deletion:
                        <span class="font-bold text-red-600">${faculty.name}</span>
                    </label>
                    <input id="delete-faculty-confirm-input"
                        class="w-full rounded-2xl border-2 border-red-200 bg-red-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                        placeholder="Type exact name here..." autocomplete="off" />
                    <p id="delete-faculty-match-msg" class="text-xs mt-1 text-red-500 hidden">Name does not match.</p>
                </div>
            </div>
        `,
        onSubmit: () => {
            const typed = document.getElementById('delete-faculty-confirm-input')?.value.trim();
            const msg = document.getElementById('delete-faculty-match-msg');
            if (typed !== faculty.name) {
                if (msg) msg.classList.remove('hidden');
                showBanner('Name confirmation does not match. Deletion cancelled.', 'error');
                return;
            }
            if (!isHead) {
                const alreadyPending = getPendingApprovals().some(item => item.type === 'faculty_delete' && item.payload.facultyId === faculty.id);
                if (alreadyPending) {
                    showBanner(`${faculty.name} already has a pending deletion request.`, 'info');
                    closeModal();
                    return;
                }
                queueApprovalAction('faculty_delete', {
                    facultyId: faculty.id,
                    name: faculty.name
                });
                closeModal();
                showBanner(`Deletion request for ${faculty.name} is pending Academic Head approval.`, 'info');
                return;
            }

            deleteFacultyFromAPI(selectedId).then(() => {
                const idx = facultyRegistry.findIndex(f => f.id === selectedId);
                if (idx !== -1) facultyRegistry.splice(idx, 1);
                Object.values(State.db.programs || {}).forEach(prog => {
                    if (prog.profs) prog.profs = prog.profs.filter(name => name !== faculty.name);
                });
                State.db.loads = State.db.loads.filter(l => l.prof !== faculty.name);
                persistState();
                closeModal();
                showBanner(`Faculty "${faculty.name}" has been permanently deleted.`, 'success');
                const sel = document.getElementById('faculty-profile-select');
                if (sel) {
                    sel.value = '';
                    sel.dispatchEvent(new Event('change'));
                }
                if (typeof renderActiveProgramButtons === 'function') renderActiveProgramButtons();
                if (typeof updateFacultyWorkloadDropdown === 'function') updateFacultyWorkloadDropdown();
            }).catch(error => {
                console.error('Unable to delete faculty:', error);
                showBanner(`Unable to delete ${faculty.name}.`, 'error');
            });
        }
    });
}

// =====================================================
// SUBJECT DELETE — with name-confirmation verification
// =====================================================
function deleteSectionWithVerification(programName, sectionName) {
    const isHead = isAcademicHeadUser();
    openModal({
        title: isHead ? '⚠️ Remove Section' : 'Request Section Removal',
        submitLabel: isHead ? 'Remove Section' : 'Submit Request',
        body: `
            <div class="space-y-4">
                <div class="rounded-2xl bg-red-50 border border-red-200 p-4">
                    <p class="text-sm font-bold text-red-700 mb-1">${isHead ? 'This action cannot be undone.' : 'Academic Head approval is required.'}</p>
                    <p class="text-xs text-red-600">${isHead ? `This will remove section <strong>${sectionName}</strong> from <strong>${programName}</strong>.` : `Your request to remove section <strong>${sectionName}</strong> will be sent to the Academic Head.`}</p>
                </div>
                <label class="block text-sm font-semibold text-slate-700">
                    Type <span class="font-bold text-red-600">DELETE</span> to confirm:
                    <input id="delete-section-confirm-input" class="mt-2 w-full rounded-2xl border-2 border-red-200 bg-red-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-red-500" placeholder="Type DELETE here..." autocomplete="off" />
                    <span id="delete-section-match-msg" class="text-xs mt-1 text-red-500 hidden">Must type DELETE exactly.</span>
                </label>
            </div>
        `,
        onSubmit: async () => {
            const typed = document.getElementById('delete-section-confirm-input')?.value.trim();
            if (typed !== 'DELETE') {
                document.getElementById('delete-section-match-msg')?.classList.remove('hidden');
                showBanner('Must type DELETE exactly. Removal cancelled.', 'error');
                return;
            }
            const apiPayload = { program_name: programName, section_name: sectionName };
            if (!isHead) {
                const queued = queueApprovalAction('section_delete', { programName, sectionName, apiPayload });
                if (!queued) return;
                closeModal();
                showBanner(`Removing section ${sectionName} is pending Academic Head approval.`, 'info');
                return;
            }
            const submitBtn = document.getElementById('global-modal-submit');
            if (submitBtn) submitBtn.disabled = true;
            try {
                await deleteSectionAPI(programName, sectionName);
            } catch (error) {
                console.error('Unable to delete section:', error);
                showBanner(`Unable to remove section: ${error.message}`, 'error');
                if (submitBtn) submitBtn.disabled = false;
                return;
            }
            const program = State.db.programs[programName];
            if (program) program.sections = (program.sections || []).filter(section => section !== sectionName);
            persistState();
            closeModal();
            renderPageSections();
            showBanner(`Section "${sectionName}" removed.`, 'success');
        }
    });
}

function deleteSubjectWithVerification(programName, yearKey, semKey, subjectName, isBridging = false) {
    const isHead = isAcademicHeadUser();
    openModal({
        title: isHead ? '⚠️ Remove Subject from Curriculum' : 'Request Subject Removal',
        submitLabel: isHead ? 'Remove Subject' : 'Submit Request',
        body: `
            <div class="space-y-4">
                <div class="rounded-2xl bg-red-50 border border-red-200 p-4">
                    <p class="text-sm font-bold text-red-700 mb-1">${isHead ? 'This action cannot be undone.' : 'Academic Head approval is required.'}</p>
                    <p class="text-xs text-red-600">${isHead ? `This will remove <strong>${escapeHtml(subjectName)}</strong> from the <strong>${escapeHtml(programName)}</strong> curriculum (${escapeHtml(yearKey)} · ${escapeHtml(semKey)}).` : `Your request to remove <strong>${escapeHtml(subjectName)}</strong> from the curriculum will be sent to the Academic Head.`}</p>
                </div>
                <div>
                    <label class="block text-sm font-semibold text-slate-700 mb-2">
                        Type <span class="font-bold text-red-600">DELETE</span> to confirm removal:
                    </label>
                    <input id="delete-subject-confirm-input"
                        class="w-full rounded-2xl border-2 border-red-200 bg-red-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                        placeholder="Type DELETE here..." autocomplete="off" />
                    <p id="delete-subject-match-msg" class="text-xs mt-1 text-red-500 hidden">Must type DELETE exactly.</p>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const typed = document.getElementById('delete-subject-confirm-input')?.value.trim();
            const msg = document.getElementById('delete-subject-match-msg');
            if (typed !== 'DELETE') {
                if (msg) msg.classList.remove('hidden');
                showBanner('Must type DELETE exactly. Removal cancelled.', 'error');
                return;
            }
            const program = State.db.programs[programName];
            const currName = getActiveViewedCurriculumName(programName);
            const activeCurrName = program?.activeCurriculum || 'Default Curriculum';
            const writeMap = (program?.curriculums && program.curriculums[currName]) ? program.curriculums[currName] : program?.subjects;
            if (!writeMap?.[yearKey]?.[semKey]) {
                showBanner('Subject not found.', 'error');
                return;
            }
            const arr = writeMap[yearKey][semKey];
            const idx = arr.findIndex(s => s.name === subjectName);
            if (idx === -1) {
                showBanner('Subject not found.', 'error');
                return;
            }
            const apiPayload = {
                program_name: programName,
                curriculum_name: currName,
                year_level: yearKey,
                semester: semKey,
                subject_name: subjectName,
                is_bridging: Boolean(isBridging || arr[idx]?.is_bridging)
            };
            if (!isHead) {
                const queued = queueApprovalAction('subject_delete', { programName, curriculumName: currName, yearLevel: yearKey, semester: semKey, subjectName, is_bridging: apiPayload.is_bridging, apiPayload });
                if (!queued) return;
                closeModal();
                showBanner(`Removing subject ${subjectName} is pending Academic Head approval.`, 'info');
                return;
            }
            const submitBtn = document.getElementById('global-modal-submit');
            if (submitBtn) submitBtn.disabled = true;
            try {
                await deleteSubjectAPI(apiPayload);
            } catch (error) {
                console.error('Unable to delete subject:', error);
                showBanner(`Unable to remove subject: ${error.message}`, 'error');
                if (submitBtn) submitBtn.disabled = false;
                return;
            }
            arr.splice(idx, 1);
            // Clean up empty containers
            if (arr.length === 0) delete writeMap[yearKey][semKey];
            if (Object.keys(writeMap[yearKey] || {}).length === 0) delete writeMap[yearKey];
            if (currName === activeCurrName) {
                program.subjects = writeMap;
                syncProgramBridgingSubjects(program);
            }
            persistState();
            closeModal();
            renderProgramResources();
            if (typeof renderDashboard === 'function') renderDashboard();
            showBanner(`Subject "${subjectName}" removed from curriculum.`, 'success');
        }
    });
}

function openEditFacultyModal() {
    const selectedId = document.getElementById('faculty-profile-select')?.value;
    if (!selectedId) {
        showBanner('Select a faculty profile to edit first.', 'error');
        return;
    }
    const faculty = facultyRegistry.find(f => f.id === selectedId);
    if (!faculty) return;

    const classConfig = CLASSIFICATION_SYSTEM[faculty.classification];
    const rankOptions = classConfig && classConfig.ranks && classConfig.ranks.length > 0
        ? classConfig.ranks.map(r => `<option value="${r.value}" ${faculty.classificationRank === r.value ? 'selected' : ''}>${r.label}</option>`).join('')
        : '<option value="">N/A for this classification</option>';

    const currentPrograms = faculty.program ? faculty.program.split(',').map(p => p.trim()) : [];
    const programOptions = Object.keys(State.db.programs || {}).sort().map(program => {
        const isSelected = currentPrograms.includes(program);
        return `<option value="${program}" ${isSelected ? 'selected' : ''}>${program}</option>`;
    }).join('');

    openModal({
        title: isAcademicHeadUser() ? 'Edit Faculty' : 'Request Faculty Edit',
        submitLabel: isAcademicHeadUser() ? 'Save Changes' : 'Submit Request',
        body: `
            <div class="space-y-4">
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Faculty Name</label>
                        <input id="faculty-update-name" value="${faculty.name}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Program (Ctrl+Click to select multiple)</label>
                        <select id="faculty-update-program" multiple class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000] h-28">
                            ${programOptions}
                        </select>
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Status</label>
                        <select id="faculty-update-active" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                            <option value="active" ${faculty.active !== false ? 'selected' : ''}>Active</option>
                            <option value="inactive" ${faculty.active === false ? 'selected' : ''}>Inactive</option>
                        </select>
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Employment Type</label>
                        <input id="faculty-update-employment" value="${faculty.employmentType || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Designation / Title</label>
                    <input id="faculty-update-title" value="${faculty.baseDesignation || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Classification</label>
                        <select id="faculty-update-classification" onchange="updateClassificationRankOptions()" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                            <option value="Designee" ${faculty.classification === 'Designee' ? 'selected' : ''}>Designee</option>
                            <option value="Regular" ${faculty.classification === 'Regular' ? 'selected' : ''}>Regular</option>
                            <option value="Part-Time" ${faculty.classification === 'Part-Time' ? 'selected' : ''}>Part-Time</option>
                            <option value="Director" ${faculty.classification === 'Director' ? 'selected' : ''}>Director</option>
                        </select>
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Classification Rank</label>
                        <select id="faculty-update-rank" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                            ${rankOptions}
                        </select>
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">License Number</label>
                        <input id="faculty-update-license" value="${faculty.licenseNumber || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Specialization</label>
                        <input id="faculty-update-specialization" value="${faculty.specialization || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">National Certificate</label>
                        <input id="faculty-update-nc" value="${faculty.nationalCertificate || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Nature of Appointment</label>
                        <input id="faculty-update-nature" value="${faculty.natureOfAppointment || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Extension</label>
                        <input id="faculty-update-extension" value="${faculty.extension || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Faculty Email</label>
                        <input type="email" id="faculty-update-email" value="${faculty.email || ''}" placeholder="e.g. faculty@pup.edu.ph" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Rate / Day (₱)</label>
                    <input type="number" step="0.01" min="0" id="faculty-update-rate-day" value="${faculty.ratePerDay !== undefined ? faculty.ratePerDay : ''}" placeholder="e.g. 1500.00" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Preferred Subjects</label>
                        <select id="faculty-update-pref-subjects" multiple size="5" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                            ${getPreferredSubjectOptions(faculty.preferredSubjects || '')}
                        </select>
                        <p class="text-xs text-slate-500 mt-2">Hold Ctrl/Cmd to select multiple subjects.</p>
                    </div>
                    <div>
                        <div class="grid grid-cols-1 gap-4">
                            <div>
                                <label class="block text-sm font-medium text-slate-700 mb-2">Preferred Day</label>
                                <select id="faculty-update-pref-day" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                                    ${getPreferredDayOptions(parsePreferredTimeComponents(faculty.preferredTimes || '').day)}
                                </select>
                            </div>
                            <div>
                                <div class="flex items-center justify-between mb-2">
                                    <label class="block text-sm font-medium text-slate-700">Preferred Time (30-min intervals)</label>
                                    <span class="text-[11px] text-slate-400">Select slots to merge</span>
                                </div>
                                <div id="faculty-update-pref-intervals" class="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto p-2 bg-slate-50 border border-slate-200 rounded-xl"></div>
                            </div>
                            <button type="button" id="faculty-update-pref-time-add" class="w-full rounded-2xl bg-[#7f0000] px-4 py-3 text-sm font-bold text-white hover:bg-red-900 transition">Save Preferred Time</button>
                        </div>
                    </div>
                </div>
                <div class="mt-4">
                    <div id="faculty-update-pref-time-list" class="flex flex-wrap items-center"></div>
                    <input type="hidden" id="faculty-update-pref-times-hidden" value="${faculty.preferredTimes || ''}" />
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Remarks</label>
                    <textarea id="faculty-update-remarks" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">${faculty.remarks || ''}</textarea>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Baccalaureate</label>
                        <input id="faculty-update-bacc" value="${faculty.educationalAttainment?.baccalaureate || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Masters</label>
                        <input id="faculty-update-master" value="${faculty.educationalAttainment?.masters || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Doctorate</label>
                        <input id="faculty-update-doctorate" value="${faculty.educationalAttainment?.doctorate || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Post-Baccalaureate</label>
                        <input id="faculty-update-postbac" value="${faculty.educationalAttainment?.postBaccalaureate || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">GEN-ED</label>
                        <input id="faculty-update-gened" value="${faculty.courseHandle?.genEd || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Core Subject</label>
                        <input id="faculty-update-core" value="${faculty.courseHandle?.coreSubject || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Professional Subject</label>
                        <input id="faculty-update-professional" value="${faculty.courseHandle?.professionalSubject || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Technical Subject</label>
                        <input id="faculty-update-technical" value="${faculty.courseHandle?.technicalSubject || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Research Production</label>
                        <input id="faculty-update-production" value="${faculty.research?.production || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Research Presentation</label>
                        <input id="faculty-update-presentation" value="${faculty.research?.presentation || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Research Publication</label>
                        <input id="faculty-update-publication" value="${faculty.research?.publication || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Research Citation</label>
                        <input id="faculty-update-citation" value="${faculty.research?.citation || ''}" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                </div>
            </div>
        `,
        onSubmit: () => {
            const professor = facultyRegistry.find(f => f.id === selectedId);
            if (!professor) return;
            const oldName = professor.name;
            const oldProgram = professor.program;
            const newName = document.getElementById('faculty-update-name')?.value.trim() || professor.name;
            const programSelect = document.getElementById('faculty-update-program');
            let newProgram = professor.program;
            if (programSelect) {
                const selectedOptions = Array.from(programSelect.selectedOptions).map(o => o.value);
                newProgram = selectedOptions.length ? selectedOptions.join(', ') : professor.program;
            }
            const activeValue = document.getElementById('faculty-update-active')?.value;
            const employmentValue = document.getElementById('faculty-update-employment')?.value;
            const titleValue = document.getElementById('faculty-update-title')?.value.trim();
            const classificationValue = document.getElementById('faculty-update-classification')?.value;
            const rankValue = document.getElementById('faculty-update-rank')?.value;
            const licenseValue = document.getElementById('faculty-update-license')?.value.trim();
            const specializationValue = document.getElementById('faculty-update-specialization')?.value.trim();
            const ncValue = document.getElementById('faculty-update-nc')?.value.trim();
            const natureValue = document.getElementById('faculty-update-nature')?.value.trim();
            const extensionValue = document.getElementById('faculty-update-extension')?.value.trim();
            const emailValue = document.getElementById('faculty-update-email')?.value.trim();
            const prefSubjectsValue = Array.from(document.getElementById('faculty-update-pref-subjects')?.selectedOptions || [])
                .map(o => o.value.trim())
                .filter(Boolean)
                .join(', ');
            const prefTimesValue = document.getElementById('faculty-update-pref-times-hidden')?.value.trim() || '';
            const remarksValue = document.getElementById('faculty-update-remarks')?.value.trim();
            const rateDayValue = parseFloat(document.getElementById('faculty-update-rate-day')?.value) || 0;
            const baccValue = document.getElementById('faculty-update-bacc')?.value.trim();
            const masterValue = document.getElementById('faculty-update-master')?.value.trim();
            const doctorateValue = document.getElementById('faculty-update-doctorate')?.value.trim();
            const postbacValue = document.getElementById('faculty-update-postbac')?.value.trim();
            const genedValue = document.getElementById('faculty-update-gened')?.value.trim();
            const coreValue = document.getElementById('faculty-update-core')?.value.trim();
            const profValue = document.getElementById('faculty-update-professional')?.value.trim();
            const technicalValue = document.getElementById('faculty-update-technical')?.value.trim();
            const productionValue = document.getElementById('faculty-update-production')?.value.trim();
            const presentationValue = document.getElementById('faculty-update-presentation')?.value.trim();
            const publicationValue = document.getElementById('faculty-update-publication')?.value.trim();
            const citationValue = document.getElementById('faculty-update-citation')?.value.trim();

            const proposedFaculty = {
                ...professor,
                name: newName,
                email: emailValue,
                program: newProgram,
                active: activeValue === 'active',
                employmentType: employmentValue || professor.employmentType,
                baseDesignation: titleValue || professor.baseDesignation,
                classification: classificationValue || professor.classification,
                classificationRank: rankValue || professor.classificationRank || '',
                ratePerDay: rateDayValue,
                licenseNumber: licenseValue,
                specialization: specializationValue,
                nationalCertificate: ncValue,
                natureOfAppointment: natureValue,
                extension: extensionValue,
                preferredSubjects: prefSubjectsValue,
                preferredTimes: prefTimesValue,
                remarks: remarksValue,
                educationalAttainment: {
                    baccalaureate: baccValue,
                    masters: masterValue,
                    doctorate: doctorateValue,
                    postBaccalaureate: postbacValue
                },
                courseHandle: {
                    genEd: genedValue,
                    coreSubject: coreValue,
                    professionalSubject: profValue,
                    technicalSubject: technicalValue
                },
                research: {
                    production: productionValue,
                    presentation: presentationValue,
                    publication: publicationValue,
                    citation: citationValue
                }
            };

            if (!isAcademicHeadUser()) {
                queueApprovalAction('faculty_edit', {
                    facultyId: professor.id,
                    faculty: proposedFaculty
                });
                closeModal();
                showBanner(`Changes to ${newName} are pending Academic Head approval.`, 'info');
                return;
            }

            professor.name = newName;
            professor.email = emailValue;
            professor.program = newProgram;
            professor.active = activeValue === 'active';
            professor.employmentType = employmentValue || professor.employmentType;
            professor.baseDesignation = titleValue || professor.baseDesignation;
            professor.classification = classificationValue || professor.classification;
            professor.classificationRank = rankValue || professor.classificationRank || '';
            professor.ratePerDay = rateDayValue;
            professor.licenseNumber = licenseValue;
            professor.specialization = specializationValue;
            professor.nationalCertificate = ncValue;
            professor.natureOfAppointment = natureValue;
            professor.extension = extensionValue;
            professor.preferredSubjects = prefSubjectsValue;
            professor.preferredTimes = prefTimesValue;
            professor.remarks = remarksValue;
            professor.educationalAttainment = {
                baccalaureate: baccValue,
                masters: masterValue,
                doctorate: doctorateValue,
                postBaccalaureate: postbacValue
            };
            professor.courseHandle = {
                genEd: genedValue,
                coreSubject: coreValue,
                professionalSubject: profValue,
                technicalSubject: technicalValue
            };
            professor.research = {
                production: productionValue,
                presentation: presentationValue,
                publication: publicationValue,
                citation: citationValue
            };

            if (oldProgram !== newProgram) {
                // Remove from all old programs
                if (oldProgram) {
                    oldProgram.split(',').map(s => s.trim()).forEach(prog => {
                        const oldProg = State.db.programs[prog];
                        if (oldProg) {
                            oldProg.profs = oldProg.profs.filter(name => name !== oldName);
                        }
                    });
                }
                // Add to all new programs
                if (newProgram) {
                    newProgram.split(',').map(s => s.trim()).forEach(prog => {
                        if (!State.db.programs[prog]) {
                            State.db.programs[prog] = { profs: [], sections: [], subjects: {} };
                        }
                        if (!State.db.programs[prog].profs.includes(newName)) {
                            State.db.programs[prog].profs.push(newName);
                        }
                    });
                }
            } else if (oldName !== newName) {
                if (newProgram) {
                    newProgram.split(',').map(s => s.trim()).forEach(prog => {
                        const sameProg = State.db.programs[prog];
                        if (sameProg) {
                            const index = sameProg.profs.indexOf(oldName);
                            if (index !== -1) {
                                sameProg.profs[index] = newName;
                            } else if (!sameProg.profs.includes(newName)) {
                                sameProg.profs.push(newName);
                            }
                        }
                    });
                }
            }

            persistState();
            updateFacultyAPI(professor);
            closeModal();
            showBanner(`Updated profile for ${professor.name}.`, 'success');
            renderProgramResources();
            renderDashboard();
            populateFacultyProfileDropdown();
            displaySelectedFacultyProfile();
        }
    });

    populateFacultyEditPreferredDropdowns(faculty);
}

function updateClassificationRankOptions() {
    const classificationSelect = document.getElementById('faculty-update-classification');
    const rankSelect = document.getElementById('faculty-update-rank');
    if (!classificationSelect || !rankSelect) return;

    const selectedClassification = classificationSelect.value;
    const config = CLASSIFICATION_SYSTEM[selectedClassification];
    rankSelect.innerHTML = '';

    if (config && config.ranks && config.ranks.length > 0) {
        config.ranks.forEach(rank => {
            const option = document.createElement('option');
            option.value = rank.value;
            option.textContent = rank.label;
            rankSelect.appendChild(option);
        });
    } else {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = 'N/A for this classification';
        rankSelect.appendChild(option);
    }
}

function addSection() {
    openAddSectionModal();
}

function addSubject() {
    openAddSubjectModal();
}

function editSubject(programName, yearLevel, semester, subjectName, units, isBridging) {
    if (!programName || !yearLevel || !subjectName) return;
    if (!getCurrentUserFromSession()) {
        showBanner('Sign in to edit a subject or submit an edit request.', 'error');
        return;
    }
    const currName = getActiveViewedCurriculumName(programName);
    const viewedSubjectsMap = getViewedCurriculumSubjectsMap(programName);
    const existingSubject = viewedSubjectsMap?.[yearLevel]?.[semester]?.find(subject => subject.name === subjectName);
    const existingHours = getSubjectHourParts(existingSubject || { units });
    const resolvedIsBridging = existingSubject ? Boolean(existingSubject.is_bridging) : Boolean(isBridging);
    const currentType = resolvedIsBridging ? 'bridging' : 'regular';

    const yearList = ['1st Year', '2nd Year', '3rd Year', '4th Year'];
    if (yearLevel && !yearList.includes(yearLevel)) yearList.push(yearLevel);
    const yearOptions = yearList.map(y =>
        `<option value="${escapeHtml(y)}" ${y === yearLevel ? 'selected' : ''}>${escapeHtml(y)}</option>`).join('');

    const semList = ['1st Semester', '2nd Semester', 'Summer Term'];
    if (semester && !semList.includes(semester)) semList.push(semester);
    const semOptions = semList.map(s =>
        `<option value="${escapeHtml(s)}" ${s === semester ? 'selected' : ''}>${escapeHtml(s)}</option>`).join('');

    openModal({
        title: isAcademicHeadUser() ? 'Edit Subject' : 'Request Subject Edit',
        submitLabel: isAcademicHeadUser() ? 'Save Changes' : 'Submit Request',
        body: `
            <div class="space-y-4">
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Subject Title</label>
                    <input id="modal-edit-subject-name" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" value="${escapeHtml(subjectName)}" />
                </div>
                <div>
                    <label class="block text-sm font-medium text-slate-700 mb-2">Subject Type</label>
                    <select id="modal-edit-subject-type" onchange="updateBridgingSubjectFields('modal-edit-subject')" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                        <option value="regular" ${currentType === 'regular' ? 'selected' : ''}>Regular Subject</option>
                        <option value="bridging" ${currentType === 'bridging' ? 'selected' : ''}>Bridging Subject</option>
                    </select>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Lecture Hours</label>
                        <input id="modal-edit-subject-lec" type="number" min="0" max="30" step="0.5" value="${existingHours.lec}" oninput="updateSubjectTotalHours('modal-edit-subject')" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Lab Hours</label>
                        <input id="modal-edit-subject-lab" type="number" min="0" max="30" step="0.5" value="${existingHours.lab}" oninput="updateSubjectTotalHours('modal-edit-subject')" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]" />
                    </div>
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Total Hours</label>
                        <input id="modal-edit-subject-units" type="number" value="${existingHours.units}" readonly class="w-full rounded-2xl border border-slate-200 bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-700" />
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-sm font-medium text-slate-700 mb-2">Year Level</label>
                        <select id="modal-edit-subject-year" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                            ${yearOptions}
                        </select>
                    </div>
                    <div id="modal-edit-subject-semester-field">
                        <label class="block text-sm font-medium text-slate-700 mb-2">Semester</label>
                        <select id="modal-edit-subject-semester" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                            ${semOptions}
                        </select>
                    </div>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const updatedName = document.getElementById('modal-edit-subject-name')?.value.trim();
            const updatedLec = Math.max(0, Math.round((Number(document.getElementById('modal-edit-subject-lec')?.value) || 0) * 100) / 100);
            const updatedLab = Math.max(0, Math.round((Number(document.getElementById('modal-edit-subject-lab')?.value) || 0) * 100) / 100);
            const updatedUnits = Math.round((updatedLec + updatedLab) * 100) / 100;
            const updatedYearLevel = document.getElementById('modal-edit-subject-year')?.value || yearLevel;
            const updatedIsBridging = document.getElementById('modal-edit-subject-type')?.value === 'bridging';
            const updatedSemester = document.getElementById('modal-edit-subject-semester')?.value || semester;

            if (!updatedName) {
                showBanner('Please enter a subject title.', 'error');
                return;
            }
            if (updatedUnits < 0.5 || updatedUnits > 30) {
                showBanner('Lecture and lab hours must add up to between 0.5 and 30 hours.', 'error');
                return;
            }

            const program = State.db.programs[programName];
            if (!program) {
                showBanner('Program not found.', 'error');
                return;
            }

            const activeCurrName = program.activeCurriculum || 'Default Curriculum';
            const apiPayload = {
                program_name: programName,
                curriculum_name: currName,
                old_year_level: yearLevel,
                old_semester: semester || '',
                old_subject_name: subjectName,
                year_level: updatedYearLevel,
                semester: updatedSemester,
                subject_name: updatedName,
                lec_units: updatedLec,
                lab_units: updatedLab,
                is_bridging: updatedIsBridging,
                units: updatedUnits
            };
            if (!isAcademicHeadUser()) {
                const queued = queueApprovalAction('subject_edit', {
                    programName,
                    curriculumName: currName,
                    oldYearLevel: yearLevel,
                    oldSemester: semester,
                    oldSubjectName: subjectName,
                    yearLevel: updatedYearLevel,
                    semester: updatedSemester,
                    subjectName: updatedName,
                    lec_units: updatedLec,
                    lab_units: updatedLab,
                    is_bridging: updatedIsBridging,
                    units: updatedUnits,
                    apiPayload
                });
                if (!queued) return;
                closeModal();
                showBanner(`Updating subject ${updatedName} is pending Academic Head approval.`, 'info');
                return;
            }
            const submitBtn = document.getElementById('global-modal-submit');
            if (submitBtn) submitBtn.disabled = true;
            try {
                await updateSubjectAPI(apiPayload);
            } catch (error) {
                console.error('Unable to update subject:', error);
                showBanner(`Unable to update subject: ${error.message}`, 'error');
                if (submitBtn) submitBtn.disabled = false;
                return;
            }

            const newSubject = {
                name: updatedName,
                lec_units: updatedLec,
                lab_units: updatedLab,
                units: updatedUnits,
                is_bridging: updatedIsBridging
            };

            if (!program.curriculums) program.curriculums = { [activeCurrName]: program.subjects || {} };
            if (!program.curriculums[currName]) program.curriculums[currName] = {};
            const writeMap = program.curriculums[currName];

            if (yearLevel === updatedYearLevel && semester === updatedSemester && Array.isArray(writeMap?.[yearLevel]?.[semester])) {
                const arr = writeMap[yearLevel][semester];
                const idx = arr.findIndex(sub => sub.name === subjectName);
                if (idx !== -1) {
                    arr[idx] = newSubject;
                } else {
                    arr.push(newSubject);
                }
            } else {
                if (writeMap?.[yearLevel]?.[semester]) {
                    writeMap[yearLevel][semester] = writeMap[yearLevel][semester].filter(sub => sub.name !== subjectName);
                    if (writeMap[yearLevel][semester].length === 0) {
                        delete writeMap[yearLevel][semester];
                    }
                    if (Object.keys(writeMap[yearLevel] || {}).length === 0) {
                        delete writeMap[yearLevel];
                    }
                }
                if (!writeMap[updatedYearLevel]) writeMap[updatedYearLevel] = {};
                if (!writeMap[updatedYearLevel][updatedSemester]) writeMap[updatedYearLevel][updatedSemester] = [];
                writeMap[updatedYearLevel][updatedSemester].push(newSubject);
            }

            if (currName === activeCurrName) {
                program.subjects = writeMap;
                syncProgramBridgingSubjects(program);
            }

            if (State.resourceYearLevel && State.resourceYearLevel !== updatedYearLevel) {
                State.resourceYearLevel = updatedYearLevel;
            }
            if (State.resourceSemester && State.resourceSemester !== updatedSemester) {
                State.resourceSemester = updatedSemester;
            }

            persistState();
            renderProgramResources();
            if (typeof renderDashboard === 'function') renderDashboard();
            closeModal();
            showBanner(`Updated subject “${updatedName}” (Lec ${updatedLec} + Lab ${updatedLab} = ${updatedUnits}u).`, 'success');
        }
    });
}

function setActiveProgram(programName) {
    if (!State.db.programs[programName]) {
        showBanner(`Program “${programName}” is not available.`, 'error');
        return;
    }
    State.activeProgram = programName;
    persistState();
    renderPageSections();
    showBanner(`Active program switched to ${programName}.`, 'success');
}

function attachProgramButtonHandlers() {
    renderActiveProgramButtons();
}

function renderActiveProgramButtons() {
    const programNames = Object.keys(State.db.programs).sort((a, b) => a.localeCompare(b));

    // 1. Sidebar Buttons (if it exists)
    const container = document.getElementById('active-program-button-list');
    if (container) {
        container.innerHTML = '';
        programNames.forEach(program => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `w-full text-left px-4 py-2 rounded-lg text-xs transition-all ${program === State.activeProgram ? 'bg-[#ffd24d] text-[#3f1f00] font-semibold' : 'bg-transparent text-gray-100 hover:bg-white/10'}`;
            button.innerText = program;
            button.addEventListener('click', () => setActiveProgram(program));
            container.appendChild(button);
        });
    }

    // 2. Program Dropdowns
    const dropdowns = document.querySelectorAll('.active-program-dropdown');
    dropdowns.forEach(dropdown => {
        dropdown.innerHTML = '';
        programNames.forEach(program => {
            const option = document.createElement('option');
            option.value = program;
            option.innerText = program;
            if (program === State.activeProgram) option.selected = true;
            dropdown.appendChild(option);
        });
    });
}

function addProgram() {
    openAddProgramModal();
}

function populateFacultyProfileDropdown() {
    const select = document.getElementById('faculty-profile-select');
    if (!select) return;
    const currentValue = select.value;
    select.innerHTML = '<option value="">Choose faculty</option>';
    const programs = Object.keys(State.db.programs || {}).sort();
    programs.forEach(program => {
        const group = document.createElement('optgroup');
        group.label = program;
        const filteredProfs = facultyRegistry.filter(f => matchesProgram(f.program, program));
        filteredProfs.forEach(faculty => {
            const option = document.createElement('option');
            option.value = faculty.id;
            option.textContent = faculty.name;
            group.appendChild(option);
        });
        if (group.children.length > 0) {
            select.appendChild(group);
        }
    });
    if (currentValue && [...select.options].some(option => option.value === currentValue)) {
        select.value = currentValue;
    }
}

function displaySelectedFacultyProfile() {
    const selectedId = document.getElementById('faculty-profile-select')?.value;
    const detailContainer = document.getElementById('faculty-profile-details');
    const toggleInput = document.getElementById('faculty-status-toggle');
    const toggleLabel = document.getElementById('faculty-profile-status-label');

    if (!detailContainer) return;
    if (!selectedId) {
        if (toggleInput) {
            toggleInput.checked = false;
            toggleInput.disabled = true;
        }
        if (toggleLabel) {
            toggleLabel.textContent = 'Select faculty';
        }
        detailContainer.innerHTML = `<div class="rounded-3xl bg-slate-50 p-5 border border-slate-200"><p class="text-sm text-slate-500">No faculty selected.</p></div>`;
        return;
    }
    const faculty = facultyRegistry.find(f => f.id === selectedId);
    if (!faculty) return;

    const isActive = faculty.active !== false;
    if (toggleInput) {
        toggleInput.disabled = false;
        toggleInput.checked = isActive;
    }
    if (toggleLabel) {
        toggleLabel.innerHTML = isActive
            ? '<span class="text-emerald-600 font-bold">● Active (ON)</span>'
            : '<span class="text-red-500 font-bold">● Inactive (OFF)</span>';
    }

    const totalLoad = calculateCumulativeLoadHours(faculty.name);
    const limits = getLoadLimitsForFaculty(faculty);
    const rankLabel = faculty.classificationRank ? getClassificationRankLabel(faculty.classification, faculty.classificationRank) : 'N/A';

    // Build load information HTML
    let loadInfoHTML = '';
    if (limits) {
        loadInfoHTML = `
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
                ${Object.entries(limits.loadLimits).map(([type, limit]) => `
                    <div class="rounded-3xl bg-gradient-to-br from-slate-50 to-slate-100 p-4 border border-slate-200">
                        <p class="text-xs uppercase text-slate-500 font-semibold">${type}</p>
                        <p class="font-bold text-gray-900 mt-2">${limit} units max</p>
                    </div>
                `).join('')}
            </div>
        `;
    }

    detailContainer.innerHTML = `
        <div class="rounded-3xl bg-white p-5 border border-slate-200 shadow-sm space-y-6">
            <div class="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                <div>
                    <h4 class="text-2xl font-bold text-gray-900">${faculty.name}</h4>
                    <p class="text-sm text-gray-500 mt-2">${getTitleLabel(faculty)} • ${faculty.baseDesignation}</p>
                    <p class="text-sm text-slate-600">${faculty.specialization}</p>
                    <p class="text-xs font-semibold text-blue-700 mt-2 flex items-center gap-1.5 bg-blue-50/70 border border-blue-100 rounded-xl px-3 py-1.5 w-fit">
                        <span>✉</span>
                        <span>${faculty.email || 'No email specified'}</span>
                    </p>
                </div>
                <div class="flex flex-col gap-2 text-right">
                    <span class="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold uppercase text-slate-700">${faculty.program}</span>
                    <span class="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold uppercase text-blue-700">${faculty.employmentType}</span>
                    <span class="inline-flex items-center gap-2 rounded-full bg-purple-50 px-3 py-1 text-xs font-semibold uppercase text-purple-700">${faculty.classification}</span>
                    <span class="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold uppercase ${faculty.active === false ? 'bg-red-50 text-red-700 border border-red-100' : 'bg-emerald-50 text-emerald-700 border border-emerald-100'}">${faculty.active === false ? 'Inactive' : 'Active'}</span>
                </div>
            </div>
            
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                    <p class="text-xs uppercase text-slate-400 font-semibold">License No. ${faculty.sensitiveFieldsMasked ? '<span class="ml-1 text-[10px] text-amber-700 font-bold">(RA 10173 Masked)</span>' : ''}</p>
                    <p class="mt-2 font-bold text-gray-900">${escapeHtml(faculty.licenseNumber || 'N/A')}</p>
                </div>
                <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                    <p class="text-xs uppercase text-slate-400 font-semibold">National Certificate (NC)</p>
                    <p class="mt-2 font-bold text-gray-900">${escapeHtml(faculty.nationalCertificate || 'N/A')}</p>
                </div>
                <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                    <p class="text-xs uppercase text-slate-400 font-semibold">Nature of Appointment</p>
                    <p class="mt-2 font-bold text-gray-900">${escapeHtml(faculty.natureOfAppointment || 'N/A')}</p>
                </div>
                <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                    <p class="text-xs uppercase text-slate-400 font-semibold">Classification & Rank</p>
                    <p class="mt-2 font-bold text-gray-900">${escapeHtml(faculty.classification || 'N/A')} • ${escapeHtml(rankLabel)}</p>
                </div>
                <div class="rounded-3xl bg-blue-50/50 p-4 border border-blue-100">
                    <p class="text-xs uppercase text-blue-700 font-semibold">Faculty Email</p>
                    <p class="mt-2 font-bold text-blue-950 text-sm break-all">${escapeHtml(faculty.email || 'N/A')}</p>
                </div>
                <div class="rounded-3xl bg-emerald-50/50 p-4 border border-emerald-100">
                    <p class="text-xs uppercase text-emerald-700 font-semibold">Rate / Day</p>
                    ${(faculty.sensitiveFieldsMasked || faculty.ratePerDay === null)
            ? '<p class="mt-2 text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5 w-fit">🔒 Restricted — Academic Head Only (RA 10173)</p>'
            : `<p class="mt-2 font-bold text-emerald-900 text-base">₱${Number(faculty.ratePerDay || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>`}
                </div>
            </div>

            <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                <p class="text-xs uppercase text-slate-400 font-semibold mb-2">Preferred Subjects</p>
                <p class="text-sm font-semibold text-gray-900">${faculty.preferredSubjects || 'None specified'}</p>
            </div>

            <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                <p class="text-xs uppercase text-slate-400 font-semibold mb-2">Preferred Teaching Times</p>
                <p class="text-sm font-semibold text-gray-900">${faculty.preferredTimes || 'None specified'}</p>
            </div>

            ${loadInfoHTML}
            
            <div class="overflow-x-auto rounded-3xl border border-slate-200 bg-slate-50 p-4">
                <table class="min-w-full text-left text-sm text-slate-700">
                    <thead>
                        <tr>
                            <th class="py-3 px-4 uppercase tracking-[0.12em] text-xs font-semibold">Educational Attainment</th>
                            <th class="py-3 px-4 uppercase tracking-[0.12em] text-xs font-semibold">Course Handle</th>
                            <th class="py-3 px-4 uppercase tracking-[0.12em] text-xs font-semibold">Research</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr class="border-t border-slate-200">
                            <td class="py-4 px-4 align-top">
                                <div class="space-y-2">
                                    <div><span class="font-semibold">Baccalaureate:</span> ${faculty.educationalAttainment?.baccalaureate || 'N/A'}</div>
                                    <div><span class="font-semibold">Masters:</span> ${faculty.educationalAttainment?.masters || 'N/A'}</div>
                                    <div><span class="font-semibold">Doctorate:</span> ${faculty.educationalAttainment?.doctorate || 'N/A'}</div>
                                    <div><span class="font-semibold">Post-Baccalaureate:</span> ${faculty.educationalAttainment?.postBaccalaureate || 'N/A'}</div>
                                </div>
                            </td>
                            <td class="py-4 px-4 align-top">
                                <div class="space-y-2">
                                    <div><span class="font-semibold">GEN-ED:</span> ${faculty.courseHandle?.genEd || 'N/A'}</div>
                                    <div><span class="font-semibold">Core Subject:</span> ${faculty.courseHandle?.coreSubject || 'N/A'}</div>
                                    <div><span class="font-semibold">Professional Subject:</span> ${faculty.courseHandle?.professionalSubject || 'N/A'}</div>
                                    <div><span class="font-semibold">Technical Subject:</span> ${faculty.courseHandle?.technicalSubject || 'N/A'}</div>
                                </div>
                            </td>
                            <td class="py-4 px-4 align-top">
                                <div class="space-y-2">
                                    <div><span class="font-semibold">Production:</span> ${faculty.research?.production || '0'}</div>
                                    <div><span class="font-semibold">Presentation:</span> ${faculty.research?.presentation || '0'}</div>
                                    <div><span class="font-semibold">Publication:</span> ${faculty.research?.publication || '0'}</div>
                                    <div><span class="font-semibold">Citation:</span> ${faculty.research?.citation || '0'}</div>
                                </div>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                    <p class="text-xs uppercase text-slate-400 font-semibold">Specialization</p>
                    <p class="font-bold text-gray-900 mt-2">${faculty.specialization || 'N/A'}</p>
                </div>
                <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                    <p class="text-xs uppercase text-slate-400 font-semibold">Extension</p>
                    <p class="font-bold text-gray-900 mt-2">${faculty.extension || 'N/A'}</p>
                </div>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                    <p class="text-xs uppercase text-slate-400 font-semibold">Preferred Subjects</p>
                    <p class="font-bold text-gray-900 mt-2">${faculty.preferredSubjects || 'N/A'}</p>
                </div>
                <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                    <p class="text-xs uppercase text-slate-400 font-semibold">Preferred Days / Times</p>
                    <p class="font-bold text-gray-900 mt-2">${faculty.preferredTimes || 'N/A'}</p>
                </div>
            </div>
            
            <div class="rounded-3xl bg-slate-100 p-4 border border-slate-200">
                <p class="text-xs uppercase tracking-[0.16em] font-semibold text-slate-500">Total Assigned Load</p>
                <p class="text-lg font-bold text-gray-900 mt-2">${totalLoad} / ${limits ? limits.totalMaxLoad : '45'} Units</p>
            </div>
        </div>
    `;
}

async function handleFacultyToggleChange(isChecked) {
    const selectedId = document.getElementById('faculty-profile-select')?.value;
    if (!selectedId) {
        showBanner('Select a faculty profile first.', 'error');
        const toggleInput = document.getElementById('faculty-status-toggle');
        if (toggleInput) toggleInput.checked = false;
        return;
    }
    await setFacultyActiveStatus(selectedId, isChecked);
}

async function setFacultyActiveStatus(facultyId, isActive) {
    const faculty = facultyRegistry.find(f => f.id === facultyId);
    if (!faculty) return;

    faculty.active = Boolean(isActive);

    // Update toggle elements on profile page if available
    const toggleInput = document.getElementById('faculty-status-toggle');
    const toggleLabel = document.getElementById('faculty-profile-status-label');
    if (toggleInput) {
        toggleInput.disabled = false;
        toggleInput.checked = faculty.active;
    }
    if (toggleLabel) {
        toggleLabel.innerHTML = faculty.active
            ? '<span class="text-emerald-600 font-bold">● Active (ON)</span>'
            : '<span class="text-red-500 font-bold">● Inactive (OFF)</span>';
    }

    displaySelectedFacultyProfile();

    try {
        await updateFacultyStatusAPI(faculty.id, faculty.active);
        if (!faculty.active) {
            State.db.loads = (State.db.loads || []).filter(load => load.prof !== faculty.name);
        }
        await persistState();
    } catch (error) {
        faculty.active = !faculty.active;
        if (toggleInput) toggleInput.checked = faculty.active;
        if (toggleLabel) {
            toggleLabel.innerHTML = faculty.active
                ? '<span class="text-emerald-600 font-bold">● Active (ON)</span>'
                : '<span class="text-red-500 font-bold">● Inactive (OFF)</span>';
        }
        displaySelectedFacultyProfile();
        showBanner(`Unable to update ${faculty.name}'s status.`, 'error');
        return;
    }

    // Synchronize other views if present
    if (typeof renderFacultyStatusPage === 'function') {
        renderFacultyStatusPage();
    }
    if (typeof renderProgramResources === 'function') {
        renderProgramResources();
    }
    if (typeof updateProfessorDropdown === 'function') {
        updateProfessorDropdown();
    }
    if (typeof renderWorkloadMatrix === 'function') {
        renderWorkloadMatrix();
    }
    if (typeof renderFacultyCalendar === 'function') {
        renderFacultyCalendar();
    }
    if (typeof renderRoomSchedulePreview === 'function') {
        renderRoomSchedulePreview();
    }
    if (typeof renderDashboard === 'function') {
        renderDashboard();
    }

    // Dispatch global event for across-the-board listeners
    window.dispatchEvent(new CustomEvent('facultyStatusChanged', {
        detail: { id: faculty.id, name: faculty.name, active: faculty.active }
    }));

    showBanner(`${faculty.name} is now ${faculty.active ? 'Active (ON)' : 'Inactive (OFF)'}.`, 'success');
}

async function toggleActiveStatusFromProfile(setActive) {
    const selectedId = document.getElementById('faculty-profile-select')?.value;
    if (!selectedId) {
        showBanner('Select a faculty profile to change status first.', 'error');
        return;
    }
    await setFacultyActiveStatus(selectedId, setActive);
}

function handleFacultySelectorChange() {
    const facultyId = document.getElementById('faculty-selector')?.value;
    const designeeDropdown = document.getElementById('designee-dropdown');
    if (!designeeDropdown) return;
    const professor = facultyRegistry.find(f => f.id === facultyId);
    if (professor) {
        if (designationOptions.includes(professor.baseDesignation)) {
            designeeDropdown.value = professor.baseDesignation;
        } else {
            designeeDropdown.selectedIndex = 0;
        }
    }
}

function renderFacultyProfilesModule() {
    const listContainer = document.getElementById('faculty-directory-list');
    if (!listContainer) return;
    listContainer.innerHTML = '';
    facultyRegistry.forEach(f => {
        const crossProgramLoadUnits = calculateCumulativeLoadHours(f.name);
        const card = document.createElement('div');
        card.className = 'p-3 bg-white border rounded-lg shadow-xs flex items-center justify-between';
        card.innerHTML = `
            <div>
                <div class="text-sm font-bold text-gray-900">${f.name}</div>
                <div class="text-xs text-maroon font-semibold flex items-center gap-1 mt-0.5">
                    <i data-lucide="award" class="w-3 h-3"></i> ${getTitleLabel(f)} • ${f.baseDesignation}
                </div>
            </div>
            <div class="text-right">
                <div class="text-[11px] font-bold text-gray-400 uppercase tracking-wide">Aggregated Total Load</div>
                <div class="text-xs text-gray-700 font-medium">${crossProgramLoadUnits} Units Assigned</div>
            </div>
        `;
        listContainer.appendChild(card);
    });
    lucide.createIcons();
}

function saveDesignation() {
    const facultyId = document.getElementById('faculty-selector')?.value;
    const targetDesignationValue = document.getElementById('designee-dropdown')?.value;
    const professor = facultyRegistry.find(f => f.id === facultyId);
    if (professor) {
        professor.baseDesignation = targetDesignationValue;
        persistState();
        updateFacultyAPI(professor);
        showBanner(`Structural Profile Update: ${professor.name} is now ${targetDesignationValue}`, 'success');
        renderFacultyProfilesModule();
        renderWorkloadMatrix();
    }
}

function saveFacultyProfileUpdate() {
    const selectedId = document.getElementById('faculty-profile-select')?.value;
    if (!selectedId) return;
    const professor = facultyRegistry.find(f => f.id === selectedId);
    if (!professor) return;
    const activeValue = document.getElementById('faculty-update-active')?.value;
    const employmentValue = document.getElementById('faculty-update-employment')?.value;
    const titleValue = document.getElementById('faculty-update-title')?.value.trim();
    professor.active = activeValue === 'active';
    professor.employmentType = employmentValue || professor.employmentType;
    if (titleValue) professor.baseDesignation = titleValue;
    persistState();
    updateFacultyAPI(professor);
    showBanner(`Updated profile for ${professor.name}.`, 'success');
    renderProgramResources();
    renderDashboard();
    displaySelectedFacultyProfile();
}

async function saveNewFacultyProfile() {
    const privacyConsentBox = document.getElementById('new-faculty-privacy-consent');
    if (privacyConsentBox && !privacyConsentBox.checked) {
        showBanner('Please confirm the RA 10173 Data Privacy Act acknowledgment before saving this faculty profile.', 'error');
        privacyConsentBox.focus();
        return;
    }

    const name = document.getElementById('new-faculty-name')?.value.trim();
    if (!name) {
        showBanner('Please enter the faculty name.', 'error');
        return;
    }

    const programSelect = document.getElementById('new-faculty-program');
    let program = State.activeProgram;
    if (programSelect) {
        const selectedOptions = Array.from(programSelect.selectedOptions).map(o => o.value);
        program = selectedOptions.length ? selectedOptions.join(', ') : State.activeProgram;
    }
    const classification = document.getElementById('new-faculty-classification')?.value || 'Regular';
    const classificationRank = document.getElementById('new-faculty-rank')?.value || '';

    const id = `prof-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${Date.now()}`;
    const facultyObject = {
        id, name,
        email: document.getElementById('new-faculty-email')?.value.trim() || '',
        baseDesignation: document.getElementById('new-faculty-designation')?.value || '',
        program,
        employmentType: document.getElementById('new-faculty-employment')?.value || 'Regular',
        classification: classification,
        classificationRank: classificationRank,
        active: true,
        educationalAttainment: {
            baccalaureate: document.getElementById('new-faculty-bacc')?.value || '',
            masters: document.getElementById('new-faculty-master')?.value || '',
            doctorate: document.getElementById('new-faculty-doctorate')?.value || '',
            postBaccalaureate: document.getElementById('new-faculty-postbac')?.value || ''
        },
        licenseNumber: document.getElementById('new-faculty-license')?.value || '',
        specialization: document.getElementById('new-faculty-specialization')?.value || '',
        nationalCertificate: document.getElementById('new-faculty-nc')?.value || '',
        courseHandle: {
            genEd: document.getElementById('new-faculty-gened')?.value || '',
            coreSubject: document.getElementById('new-faculty-core')?.value || '',
            professionalSubject: document.getElementById('new-faculty-professional')?.value || '',
            technicalSubject: document.getElementById('new-faculty-technical')?.value || ''
        },
        research: {
            production: document.getElementById('new-faculty-production')?.value || '0',
            presentation: document.getElementById('new-faculty-presentation')?.value || '0',
            publication: document.getElementById('new-faculty-publication')?.value || '0',
            citation: document.getElementById('new-faculty-citation')?.value || '0'
        },
        extension: document.getElementById('new-faculty-extension')?.value || '',
        natureOfAppointment: document.getElementById('new-faculty-nature')?.value || '',
        preferredSubjects: Array.from(document.getElementById('new-faculty-pref-subjects')?.selectedOptions || [])
            .map(o => o.value.trim())
            .filter(Boolean)
            .join(', '),
        preferredTimes: document.getElementById('new-faculty-pref-times-hidden')?.value.trim() || '',
        remarks: document.getElementById('new-faculty-remarks')?.value || '',
        ratePerDay: parseFloat(document.getElementById('new-faculty-rate-day')?.value) || 0
    };

    if (!isAcademicHeadUser()) {
        queueApprovalAction('faculty_add', { faculty: facultyObject });
        document.getElementById('new-faculty-form')?.reset();
        showBanner(`Faculty profile for ${name} is pending Academic Head approval.`, 'info');
        return;
    }

    try {
        await updateFacultyAPI(facultyObject);

        facultyRegistry.push(facultyObject);
        if (program) {
            program.split(',').map(s => s.trim()).forEach(prog => {
                if (!State.db.programs[prog]) {
                    State.db.programs[prog] = { profs: [], sections: [], subjects: {} };
                }
                if (!State.db.programs[prog].profs.includes(name)) {
                    State.db.programs[prog].profs.push(name);
                }
            });
        }

        persistState();
        populateFacultyDropdowns();
        populateFacultyProfileDropdown();
        renderProgramResources();
        renderDashboard();
        document.getElementById('new-faculty-form')?.reset();
        showBanner(`Faculty profile for ${name} has been added successfully.`, 'success');

        if (window.location.pathname.endsWith('add-faculty-profile.html') || window.location.href.includes('add-faculty-profile.html')) {
            window.location.href = `program-resources.html?new=${encodeURIComponent(name)}`;
        }
    } catch (error) {
        console.error('Failed to save faculty profile:', error);
        showBanner('The faculty could not be saved. Please try again.', 'error');
    }
}

function updateClassificationRankSelect() {
    const classificationSelect = document.getElementById('new-faculty-classification');
    const rankSelect = document.getElementById('new-faculty-rank');
    if (!classificationSelect || !rankSelect) return;

    const selectedClassification = classificationSelect.value;
    const config = CLASSIFICATION_SYSTEM[selectedClassification];
    rankSelect.innerHTML = '';

    if (config && config.ranks && config.ranks.length > 0) {
        const defaultOption = document.createElement('option');
        defaultOption.value = '';
        defaultOption.textContent = 'Select Rank';
        rankSelect.appendChild(defaultOption);

        config.ranks.forEach(rank => {
            const option = document.createElement('option');
            option.value = rank.value;
            option.textContent = rank.label;
            rankSelect.appendChild(option);
        });
    } else {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = 'N/A for this classification';
        rankSelect.appendChild(option);
    }
}

function renderPageSections() {
    renderSYDropdown();
    populateFacultyDropdowns();
    populateFacultyProfileDropdown();
    renderProgramResources();
    if (document.getElementById('load-table')) {
        updateSectionDropdowns();
        updateRoomDropdowns();
        renderLoadTable();
    }
    if (document.getElementById('faculty-calendar-container')) {
        updateFacultyWorkloadDropdown();
    }
    if (document.getElementById('timetable-container')) {
        updateSectionDropdowns();
        renderTimetable();
    }
    if (document.getElementById('room-schedule-preview')) {
        updateRoomDropdowns();
        renderRoomSchedulePreview();
    }
    if (document.getElementById('resource-program-name')) {
        document.getElementById('resource-program-name').innerText = State.activeProgram;
    }
    renderActiveProgramButtons();
    renderDashboard();
    lucide.createIcons();
}

function setResourceYearLevel(value) {
    State.resourceYearLevel = value;
    if (!value) State.resourceSemester = '';
    renderProgramResources();
}

function renderFacultyStatusPage() {
    const pageContainer = document.getElementById('faculty-status-content');
    if (!pageContainer) return;

    renderActiveProgramButtons();
    const programNames = Object.keys(State.db.programs).sort();
    if (programNames.length === 0) {
        pageContainer.innerHTML = '<div class="rounded-3xl bg-white p-6 border border-slate-200 text-slate-600">No programs are configured yet.</div>';
        return;
    }

    const activeProgram = State.activeProgram && State.db.programs[State.activeProgram] ? State.activeProgram : programNames[0];
    if (!State.activeProgram) State.activeProgram = activeProgram;

    const programOptions = programNames.map(program => `
        <option value="${program}" ${program === activeProgram ? 'selected' : ''}>${program}</option>
    `).join('');

    const facultyObjs = facultyRegistry.filter(f => matchesProgram(f.program, activeProgram));
    const activeStaff = facultyObjs.filter(isFacultyActive);
    const inactiveStaff = facultyObjs.filter(f => !isFacultyActive(f));

    const buildFacultyCards = (list) => {
        if (!list.length) {
            return '<div class="text-gray-500 italic text-sm">No faculty found for this status.</div>';
        }
        return list.map(f => {
            const requestedState = !isFacultyActive(f);
            const pendingApproval = getPendingApprovals().some(item => item.type === 'faculty_status' && item.payload.facultyId === f.id);
            const requestButton = isAcademicHeadUser()
                ? ''
                : `<button type="button" data-request-faculty-id="${escapeHtml(f.id)}" data-request-active="${requestedState ? 'true' : 'false'}" class="request-status-change-btn mt-3 inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wide text-amber-700 hover:bg-amber-100 transition">
                        ${requestedState ? 'Request Activate' : 'Request Deactivate'}
                    </button>`;
            const pendingBadge = pendingApproval
                ? '<div class="mt-3 inline-flex items-center rounded-full border border-amber-200 bg-amber-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-800">Pending Approval</div>'
                : '';

            return `
            <div data-faculty-id="${escapeHtml(f.id)}" class="faculty-status-card w-full rounded-3xl border border-slate-200 bg-slate-50 p-4 mb-3 hover:bg-slate-100 transition-all cursor-pointer">
                <div class="flex justify-between gap-4 items-start">
                    <div>
                        <div class="text-sm font-semibold text-slate-900">${escapeHtml(f.name)}</div>
                        <div class="text-[11px] text-slate-500 mt-1">${escapeHtml(getTitleLabel(f))} • ${escapeHtml(f.baseDesignation)}</div>
                    </div>
                    <span class="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-semibold uppercase ${!isFacultyActive(f) ? 'bg-red-50 text-red-700 border border-red-100' : 'bg-emerald-50 text-emerald-700 border border-emerald-100'}">${!isFacultyActive(f) ? 'Inactive' : 'Active'}</span>
                </div>
                ${pendingBadge}
                ${requestButton}
            </div>
        `;
        }).join('');
    };

    pageContainer.innerHTML = `
        <div class="space-y-6">
            <div class="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-6">
                <div class="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm">
                    <div class="flex items-center justify-between gap-3 mb-4">
                        <div>
                            <h3 class="text-xl font-bold text-slate-900">Faculty Status Overview</h3>
                            <p class="text-sm text-slate-500 mt-1">Review active and inactive instructors by program.</p>
                        </div>
                        <button type="button" onclick="openEditActiveProgramModal()" class="rounded-2xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-200">Rename Program</button>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-4 gap-4">
                        <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                            <p class="text-xs uppercase tracking-widest text-slate-400 font-semibold">Program</p>
                            <p class="mt-2 font-semibold text-slate-900">${escapeHtml(activeProgram)}</p>
                        </div>
                        <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                            <p class="text-xs uppercase tracking-widest text-slate-400 font-semibold">Total Faculty</p>
                            <p class="mt-2 font-semibold text-slate-900">${facultyObjs.length}</p>
                        </div>
                        <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                            <p class="text-xs uppercase tracking-widest text-slate-400 font-semibold">Active Faculty</p>
                            <p class="mt-2 font-semibold text-emerald-700">${activeStaff.length}</p>
                        </div>
                        <div class="rounded-3xl bg-slate-50 p-4 border border-slate-200">
                            <p class="text-xs uppercase tracking-widest text-slate-400 font-semibold">Inactive Faculty</p>
                            <p class="mt-2 font-semibold text-red-700">${inactiveStaff.length}</p>
                        </div>
                    </div>
                </div>
                <div class="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm">
                    <label class="block text-sm font-semibold text-slate-700 mb-2">Select Program</label>
                    <select id="faculty-status-program-select" onchange="handleFacultyStatusProgramChange(event)" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#7f0000]">
                        ${programOptions}
                    </select>
                    <div class="mt-4 text-sm text-slate-500">Tap a faculty tile to open their profile page.</div>
                </div>
            </div>
            <div class="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <div class="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm">
                    <div class="text-sm font-semibold text-slate-900 mb-4">Active Faculty (${activeStaff.length})</div>
                    ${buildFacultyCards(activeStaff)}
                </div>
                <div class="rounded-3xl bg-white border border-slate-200 p-6 shadow-sm">
                    <div class="text-sm font-semibold text-slate-900 mb-4">Inactive Faculty (${inactiveStaff.length})</div>
                    ${buildFacultyCards(inactiveStaff)}
                </div>
            </div>
        </div>
    `;
    pageContainer.querySelectorAll('.faculty-status-card').forEach(card => {
        card.addEventListener('click', (event) => {
            const requestButton = event.target.closest('.request-status-change-btn');
            if (requestButton) {
                event.stopPropagation();
                return;
            }
            selectFaculty(card.dataset.facultyId);
        });
    });

    pageContainer.querySelectorAll('.request-status-change-btn').forEach(button => {
        button.addEventListener('click', (event) => {
            event.stopPropagation();
            const facultyId = button.dataset.requestFacultyId;
            const requestedActiveState = button.dataset.requestActive === 'true';
            requestFacultyStatusChange(facultyId, requestedActiveState);
        });
    });
    lucide.createIcons();
}

function handleFacultyStatusProgramChange(event) {
    const programName = event.target.value;
    setActiveProgram(programName);
    renderFacultyStatusPage();
}

function setResourceSemester(value) {
    State.resourceSemester = value;
    renderProgramResources();
}

function renderSYDropdown() {
    const sel = document.getElementById('sy-selector');
    if (!sel) return;
    sel.innerHTML = State.db.schoolYears.map(sy => `<option value="${sy}">${sy}</option>`).join('');
    if (!sel.value) sel.value = State.db.schoolYears[0] || '';
}

function getProfessorLoadTotals(profName, sy, semester, excludeLoadId) {
    const currentSy = sy || document.getElementById('sy-selector')?.value || State.db.schoolYears[0];
    const currentSem = semester || document.getElementById('ld-semester')?.value || '1';

    return State.db.loads.filter(l => {
        // Filter out the load being edited
        if (excludeLoadId && String(l.id) === String(excludeLoadId)) return false;

        // Match professor name
        if (l.prof !== profName) return false;

        // Match school year
        if (currentSy && l.sy !== currentSy) return false;

        // Match semester
        if (currentSem && l.semester) {
            const semVal = currentSem.toString();
            const lSemVal = l.semester.toString();
            const semMap = { '1': '1st Semester', '2': '2nd Semester', '3': 'Summer Term' };
            if (semMap[semVal] !== lSemVal && semMap[lSemVal] !== semVal && semVal !== lSemVal) {
                return false;
            }
        }
        return true;
    }).reduce((acc, load) => {
        if (load.loadType === 'Regular Load') acc.regular += load.units || 0;
        if (load.loadType === 'Part-Time Load') acc.partTime += load.units || 0;
        if (load.loadType === 'Temporary Substitute Load') acc.substitute += load.units || 0;
        acc.total += load.units || 0;
        return acc;
    }, { total: 0, regular: 0, partTime: 0, substitute: 0 });
}

function canAssignLoad(profName, loadType, units, sy, semester, excludeLoadId) {
    try {
        const faculty = facultyRegistry.find(f => f.name === profName || String(f.id) === String(profName));
        if (!faculty) {
            return { allowed: false, reason: `Faculty member not found: ${profName}` };
        }

        if (faculty.active === false) {
            return { allowed: false, reason: `${faculty.name} is currently inactive and cannot be assigned workloads.` };
        }

        const classConfig = CLASSIFICATION_SYSTEM[faculty.classification];
        if (!classConfig) {
            return { allowed: false, reason: `Unknown classification: ${faculty.classification}` };
        }

        const totals = getProfessorLoadTotals(profName, sy, semester, excludeLoadId);
        const caps = classConfig.loadLimits || {};
        const maxUnits = classConfig.totalMaxLoad || 45;

        // Check total load ceiling
        if ((totals.total || 0) + units > maxUnits) {
            return { allowed: false, reason: `Total load exceeds ${maxUnits} units (current: ${totals.total || 0} units)` };
        }

        // Check per-type cap
        const typeCap = caps[loadType];
        if (typeCap === undefined) {
            return { allowed: false, reason: `Faculty classification '${faculty.classification}' is not allowed to take '${loadType}'` };
        }

        if (typeCap !== 'flexible') {
            const loadTypeKey = loadType === 'Regular Load' ? 'regular' : loadType === 'Part-Time Load' ? 'partTime' : 'substitute';
            const currentUnits = totals[loadTypeKey] || 0;
            if (currentUnits + units > typeCap) {
                return { allowed: false, reason: `${loadType} limit is ${typeCap} units. Current: ${currentUnits} units. Cannot add ${units} units.` };
            }
        }

        return { allowed: true };
    } catch (err) {
        console.error('canAssignLoad error:', err);
        return { allowed: false, reason: "An internal error occurred while validating the load." };
    }
}

function updateSectionDropdowns() {
    const sel = document.getElementById('view-section-select');
    if (!sel) return;
    const program = State.db.programs[State.activeProgram] || { sections: [] };
    sel.innerHTML = program.sections.map(s => `<option>${s}</option>`).join('') || '<option disabled>No Sections</option>';
}

function updateRoomDropdowns() {
    const sel = document.getElementById('view-room-select');
    if (!sel) return;
    const buildingSelect = document.getElementById('view-building-select');
    const building = buildingSelect?.value;
    const rooms = building && building !== 'All'
        ? getRoomsByBuilding(building)
        : getAllRoomNames();
    sel.innerHTML = rooms.length
        ? rooms.map(r => `<option>${r}</option>`).join('')
        : '<option disabled>No Rooms</option>';
    renderRoomSchedulePreview();
}

function renderLoadTable() {
    const table = document.getElementById('load-table');
    if (!table) return;
    const data = State.db.loads.filter(l => l.program === State.activeProgram);
    table.innerHTML = data.map(l => {
        const labelClass = l.loadType === 'Part-Time Load'
            ? 'text-blue-600 bg-blue-50 border border-blue-200'
            : 'text-emerald-600 bg-emerald-50 border border-emerald-200';
        return `
            <tr class="border-b hover:bg-gray-50 transition-colors">
                <td class="p-4 font-bold text-red-900">${l.prof}</td>
                <td class="p-4 text-xs font-semibold">
                    <div class="text-slate-900 text-sm font-semibold mb-1">${l.sub} (${l.units || 3}u)</div>
                    <span class="inline-block text-[9px] px-2 py-0.5 rounded font-bold uppercase tracking-wider ${labelClass}">${l.loadType || 'Regular Load'}</span>
                </td>
                <td class="p-4">
                    <div><span class="px-2 py-1 bg-yellow-100 text-yellow-800 rounded-md text-[10px] font-bold">${l.sec}</span></div>
                    <div class="mt-2 text-[10px] text-slate-600">Room ${l.room}</div>
                </td>
                <td class="p-4 text-[10px] font-medium text-gray-500">
                    ${l.day}<br>
                    <span class="text-gray-900 font-bold">${l.time}</span><br>
                    <span class="text-[10px] font-semibold text-gray-700">${l.building}</span>
                </td>
                <td class="p-4 text-right space-x-2">
                    <button onclick="editLoad(${l.id})" class="text-blue-500 hover:underline text-[10px] font-bold">EDIT</button>
                    <button onclick="deleteLoad(${l.id})" class="text-red-500 hover:underline text-[10px] font-bold">CANCEL</button>
                </td>
            </tr>
        `;
    }).join('') || `<tr><td colspan="5" class="p-10 text-center text-gray-300 italic">No assignments found for this program.</td></tr>`;
}

function getYearLevelFromSection(sectionName) {
    if (!sectionName) return '1st Year';
    if (sectionName.includes('1-')) return '1st Year';
    if (sectionName.includes('2-')) return '2nd Year';
    if (sectionName.includes('3-')) return '3rd Year';
    if (sectionName.includes('4-')) return '4th Year';
    return '1st Year';
}

function parsePreferredTimes(preferredTimesStr) {
    const dayRanges = {
        'monday': [],
        'tuesday': [],
        'wednesday': [],
        'thursday': [],
        'friday': [],
        'saturday': [],
        'sunday': []
    };

    if (!preferredTimesStr || preferredTimesStr.trim() === '') return dayRanges;

    const parts = preferredTimesStr.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    let accumulatedDays = [];

    for (const part of parts) {
        const dayNames = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
        let matchedDay = null;

        for (const d of dayNames) {
            if (part.includes(d)) {
                matchedDay = d;
                break;
            }
        }

        const hasTimeRange = part.includes('-') && (part.includes('am') || part.includes('pm') || part.includes(':'));

        if (matchedDay) {
            if (hasTimeRange) {
                const timeStr = part.replace(matchedDay, '').trim();
                dayRanges[matchedDay].push(timeStr);

                for (const accDay of accumulatedDays) {
                    dayRanges[accDay].push(timeStr);
                }
                accumulatedDays = [];
            } else {
                accumulatedDays.push(matchedDay);
            }
        } else if (hasTimeRange) {
            for (const accDay of accumulatedDays) {
                dayRanges[accDay].push(part);
            }
            accumulatedDays = [];
        }
    }

    for (const accDay of accumulatedDays) {
        dayRanges[accDay].push('all-day');
    }

    return dayRanges;
}

function isPreferredTime(day, range, preferredTimes) {
    if (!preferredTimes || preferredTimes.trim() === '') return true;

    const dayRanges = parsePreferredTimes(preferredTimes);
    const targetDay = day.toLowerCase().trim();
    const ranges = dayRanges[targetDay];

    if (!ranges || ranges.length === 0) {
        return false;
    }

    if (ranges.includes('all-day')) {
        return true;
    }

    const proposed = parseTimeRange(range);

    return ranges.some(r => {
        const parts = r.split('-').map(p => p.trim());
        if (parts.length !== 2) return false;

        try {
            const parseShortTime = (str) => {
                let s = str.toUpperCase().trim();
                let period = 'AM';
                if (s.includes('PM')) {
                    period = 'PM';
                    s = s.replace('PM', '').trim();
                } else if (s.includes('AM')) {
                    s = s.replace('AM', '').trim();
                }

                let hours = 0;
                let minutes = 0;
                if (s.includes(':')) {
                    const [h, m] = s.split(':').map(Number);
                    hours = h;
                    minutes = m;
                } else {
                    hours = Number(s);
                }

                if (period === 'PM' && hours !== 12) hours += 12;
                if (period === 'AM' && hours === 12) hours = 0;
                return hours * 60 + minutes;
            };

            const prefStart = parseShortTime(parts[0]);
            const prefEnd = parseShortTime(parts[1]);

            return proposed.start >= prefStart && proposed.end <= prefEnd;
        } catch (e) {
            console.error('Failed to parse preferred time window:', r, e);
            return false;
        }
    });
}

function isPreferredCalendarSlot(day, startTime, preferredTimes) {
    if (!preferredTimes || !preferredTimes.trim()) return false;
    const endMinutes = parseTimeStr(startTime) + 30;
    const range = `${startTime} - ${formatTime(endMinutes)}`;
    return isPreferredTime(day, range, preferredTimes);
}

function getPreferredSummary(faculty) {
    if (!faculty) return '';
    const subjects = faculty.preferredSubjects ? faculty.preferredSubjects.split(',').map(s => s.trim()).filter(Boolean) : [];
    const times = faculty.preferredTimes ? parsePreferredTimeEntries(faculty.preferredTimes) : [];
    const subjectText = subjects.length ? `Preferred subjects: ${subjects.join(', ')}` : '';
    const timeText = times.length ? `Preferred times: ${times.join(', ')}` : '';
    return [subjectText, timeText].filter(Boolean).join(' · ');
}

function populateModalSubjects() {
    const targetProgram = document.getElementById('ld-program')?.value || State.activeProgram;
    const program = State.db.programs[targetProgram];
    const subSelect = document.getElementById('ld-sub');
    if (!program || !program.subjects) {
        if (subSelect) {
            subSelect.innerHTML = '<option disabled>No subjects available for this program</option>';
        }
        return;
    }

    const selectedSec = document.getElementById('ld-sec')?.value || document.getElementById('load-section-selector')?.value;
    const selectedSemValue = document.getElementById('ld-semester')?.value || document.getElementById('load-semester-selector')?.value || '1';

    let semKey = '1st Semester';
    if (selectedSemValue === '2') semKey = '2nd Semester';
    else if (selectedSemValue === '3') semKey = 'Summer Term';

    const yearKey = getYearLevelFromSection(selectedSec || '');

    let filteredSubjects = [];
    if (program.subjects[yearKey] && program.subjects[yearKey][semKey]) {
        filteredSubjects = program.subjects[yearKey][semKey];
    }

    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears[0];

    if (subSelect) {
        const currentSubVal = subSelect.value;
        const professor = facultyRegistry.find(f => f.name === document.getElementById('ld-prof')?.value);
        const preferredSubjects = professor && professor.preferredSubjects
            ? professor.preferredSubjects.split(',').map(s => s.trim()).filter(Boolean)
            : [];
        const preferredSet = new Set(preferredSubjects);
        const sortedSubjects = [...filteredSubjects].sort((a, b) => {
            const aPref = preferredSet.has(a.name) ? 0 : 1;
            const bPref = preferredSet.has(b.name) ? 0 : 1;
            if (aPref !== bPref) return aPref - bPref;
            return a.name.localeCompare(b.name);
        });

        subSelect.innerHTML = sortedSubjects.length
            ? sortedSubjects.map(sub => {
                const assignedUnits = State.db.loads
                    .filter(l =>
                        l.sub === sub.name &&
                        l.sec === selectedSec &&
                        (!l.program || l.program === targetProgram) &&
                        l.sy === sy &&
                        String(l.semester || '1') === String(selectedSemValue) &&
                        String(l.id) !== String(currentLoadEditId)
                    )
                    .reduce((total, l) => total + Number(l.units || 0), 0);
                const remaining = sub.units - assignedUnits;
                const disabled = remaining <= 0 ? 'disabled' : '';
                const preferred = preferredSet.has(sub.name);
                const hours = typeof getSubjectHourParts === 'function' ? getSubjectHourParts(sub) : { lec: Number(sub.units) || 0, lab: 0, units: Number(sub.units) || 0 };
                const hoursBreakdown = `(Lec ${hours.lec} + Lab ${hours.lab} = ${hours.units}u)`;
                const label = remaining <= 0
                    ? `${sub.name} ${hoursBreakdown} (Completed)`
                    : `${sub.name} ${hoursBreakdown} - ${remaining}u left${preferred ? ' • Preferred' : ''}`;
                return `<option value="${escapeHtml(sub.name)}" data-units="${escapeHtml(sub.units)}" ${disabled}>${escapeHtml(label)}</option>`;
            }).join('')
            : '<option disabled>No subjects available for this semester</option>';
        const currentOption = currentSubVal
            ? Array.from(subSelect.options).find(opt => opt.value === currentSubVal && !opt.disabled)
            : null;
        if (currentOption) {
            subSelect.value = currentSubVal;
        } else {
            const firstAvailable = Array.from(subSelect.options).find(opt => !opt.disabled);
            if (firstAvailable) {
                subSelect.value = firstAvailable.value;
            }
        }
        if (typeof updateSelectedSubjectHours === 'function') {
            updateSelectedSubjectHours();
        }
    }
}

function openLoadModal(loadId = null) {
    const program = State.db.programs[State.activeProgram];
    if (!program) return alert('No active program selected!');
    const load = loadId ? State.db.loads.find(l => l.id === loadId) : null;
    currentLoadEditId = load?.id || null;

    if (!program.profs) program.profs = [];
    if (!program.sections) program.sections = [];
    if (!program.subjects) program.subjects = {};
    State.db.rooms = State.db.rooms || [];
    State.db.buildings = State.db.buildings || [];

    if (program.profs.length === 0 || program.sections.length === 0) return alert('Add faculty and sections first!');

    document.getElementById('modal-load-title').innerText = load ? 'EDIT ASSIGNMENT' : 'ASSIGN CLASS LOAD';
    document.getElementById('save-load-button').innerText = load ? 'Update Assignment' : 'Apply to Schedule';

    const delBtn = document.getElementById('delete-load-button');
    if (delBtn) {
        if (load) {
            delBtn.classList.remove('hidden');
        } else {
            delBtn.classList.add('hidden');
        }
    }

    // Build prof list from facultyRegistry (use names, not raw IDs from program.profs)
    const allProfs = facultyRegistry.filter(f => Boolean(f.name)).sort((a, b) => {
        const aActive = a.active !== false;
        const bActive = b.active !== false;
        if (aActive !== bActive) return aActive ? -1 : 1;
        return a.name.localeCompare(b.name);
    });
    const profSelect = document.getElementById('ld-prof');
    profSelect.innerHTML = allProfs.length
        ? allProfs.map(f => {
            const isInactive = f.active === false;
            return `<option value="${f.name}" ${isInactive ? 'disabled class="text-gray-400 bg-gray-100 italic cursor-not-allowed"' : ''}>${f.name}${isInactive ? ' (Inactive - Disabled)' : ''}</option>`;
        }).join('')
        : '<option disabled>No professors available</option>';

    if (!load) {
        const firstActive = allProfs.find(f => f.active !== false);
        if (firstActive) {
            profSelect.value = firstActive.name;
        }
    }

    document.getElementById('ld-sec').innerHTML = program.sections.map(x => `<option>${x}</option>`).join('');

    // Bind change listeners to trigger subject and time filtering dynamically
    profSelect.onchange = () => {
        updateLoadTypesForProfessor();
        populateModalSubjects();
        refreshTimeSlots();
    };

    document.getElementById('ld-sec').onchange = () => {
        populateModalSubjects();
        refreshTimeSlots();
    };

    document.getElementById('ld-semester').onchange = () => {
        populateModalSubjects();
        refreshTimeSlots();
    };

    // Populate buildings dropdown
    document.getElementById('ld-building').innerHTML = State.db.buildings.map(x => `<option>${x}</option>`).join('');

    // Initialize room dropdown with all rooms or filtered by default building
    const buildingSelect = document.getElementById('ld-building');
    const roomSelect = document.getElementById('ld-room');
    if (buildingSelect && roomSelect) {
        const selectedBuilding = buildingSelect.value || State.db.buildings[0];
        const roomsForBuilding = getRoomsByBuilding(selectedBuilding);
        roomSelect.innerHTML = roomsForBuilding.map(r => `<option>${r}</option>`).join('') || '<option disabled>No rooms available</option>';

        buildingSelect.onchange = function () {
            const building = this.value;
            const rooms = getRoomsByBuilding(building);
            roomSelect.innerHTML = rooms.map(r => `<option>${r}</option>`).join('') || '<option disabled>No rooms available</option>';
            refreshTimeSlots();
        };
    }

    document.getElementById('ld-day').innerHTML = Days.map(x => `<option>${x}</option>`).join('');

    if (load) {
        document.getElementById('ld-prof').value = load.prof;
        document.getElementById('ld-sec').value = load.sec;
        document.getElementById('ld-semester').value = load.semester || '1';
        document.getElementById('ld-room').value = load.room;
        document.getElementById('ld-building').value = load.building;
        document.getElementById('ld-day').value = load.day;
        document.getElementById('ld-units').value = load.units || 3;
        document.getElementById('ld-category').value = load.loadType || 'Regular Load';
    } else {
        document.getElementById('ld-category').value = 'Regular Load';
        if (document.getElementById('ld-semester')) {
            document.getElementById('ld-semester').value = '1';
        }
    }

    // Populate filtered subjects and initial load types/time slots
    populateModalSubjects();
    updateLoadTypesForProfessor();
    refreshTimeSlots();

    // Attach event listener to units input to refresh time slots when units change
    const unitsInput = document.getElementById('ld-units');
    if (unitsInput) {
        unitsInput.addEventListener('change', refreshTimeSlots);
        unitsInput.addEventListener('input', refreshTimeSlots);
    }

    if (load) {
        document.getElementById('ld-sub').value = load.sub;
        document.getElementById('ld-time').value = load.time;
    }
    document.getElementById('modal-load').classList.remove('hidden');
    lucide.createIcons();
}

function updateLoadTypesForProfessor() {
    const prof = document.getElementById('ld-prof')?.value;
    const categorySelect = document.getElementById('ld-category');
    if (!prof || !categorySelect) return;

    const faculty = facultyRegistry.find(f => f.name === prof);
    const availableTypes = faculty ? getAvailableLoadTypes(faculty) : ['Regular Load', 'Part-time Load'];

    categorySelect.innerHTML = availableTypes.map(type => `<option value="${type}">${type}</option>`).join('');
}

function refreshTimeSlots() {
    const day = document.getElementById('ld-day')?.value;
    const prof = document.getElementById('ld-prof')?.value;
    const sec = document.getElementById('ld-sec')?.value;
    const room = document.getElementById('ld-room')?.value;
    const sub = document.getElementById('ld-sub');
    const category = document.getElementById('ld-category')?.value;
    const unitsInput = document.getElementById('ld-units');
    const timeSelect = document.getElementById('ld-time');
    if (!timeSelect) return;

    let units = Number(unitsInput?.value);
    if (!units || units < 0.5) {
        const subjectUnits = Number(sub?.selectedOptions[0]?.dataset?.units || 3);
        units = Math.max(0.5, subjectUnits);
        if (unitsInput) unitsInput.value = units;
    }

    const faculty = facultyRegistry.find(f => f.name === prof);
    const startTimes = TimeStarts.filter(start => {
        const range = getTimeRange(start, units);
        if (faculty && faculty.preferredTimes) {
            return isPreferredTime(day, range, faculty.preferredTimes);
        }
        return true;
    });

    timeSelect.innerHTML = startTimes.map(start => {
        const range = getTimeRange(start, units);
        const target = parseTimeRange(range);
        const conflictLoad = day && prof && room && sec ? findConflict(day, target, prof, room, sec, currentLoadEditId) : null;
        const disabled = conflictLoad ? 'disabled' : '';
        const label = conflictLoad ? ' • conflict' : '';
        return `<option value="${range}" ${disabled}>${range}${label}</option>`;
    }).join('') || '<option disabled>No preferred times on this day</option>';
}

async function saveLoad() {
    const time = document.getElementById('ld-time')?.value;
    const sub = document.getElementById('ld-sub')?.value;
    const day = document.getElementById('ld-day')?.value;
    const loadCategory = document.getElementById('ld-category')?.value;
    const prof = document.getElementById('ld-prof')?.value;
    const rawUnits = Number(document.getElementById('ld-units')?.value || 3);
    const units = Math.max(0.5, Math.round(rawUnits * 10) / 10);
    const sec = document.getElementById('ld-sec')?.value;
    const room = document.getElementById('ld-room')?.value;
    const building = document.getElementById('ld-building')?.value || State.db.buildings?.[0] || 'Main Building';
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears[0];
    const semester = document.getElementById('ld-semester')?.value || '1';

    if (!time || !sub || !day || !prof || !sec || !room) {
        showBanner('Please complete all assignment fields.', 'error');
        return;
    }

    const yearKey = getYearLevelFromSection(sec || '');
    let semKey = '1st Semester';
    if (semester === '2') semKey = '2nd Semester';
    else if (semester === '3') semKey = 'Summer Term';

    const programData = State.db.programs[State.activeProgram];
    if (programData && programData.subjects && programData.subjects[yearKey] && programData.subjects[yearKey][semKey]) {
        const subjectData = programData.subjects[yearKey][semKey].find(s => s.name === sub);
        if (subjectData) {
            const assignedUnits = State.db.loads
                .filter(l =>
                    l.sub === sub &&
                    l.sec === sec &&
                    l.sy === sy &&
                    String(l.semester) === String(semester) &&
                    String(l.id) !== String(currentLoadEditId)
                )
                .reduce((total, l) => total + Number(l.units || 0), 0);

            if (assignedUnits + units > subjectData.units) {
                if (typeof showErrorModal === 'function') {
                    showErrorModal('Subject Unit Limit Exceeded', `The subject ${sub} only has ${subjectData.units - assignedUnits} units remaining for this section. You tried to assign ${units} units.`);
                } else {
                    showBanner(`Subject Unit Limit Exceeded for ${sub}`, 'error');
                }
                return;
            }
        }
    }

    const validation = canAssignLoad(prof, loadCategory, units);
    if (!validation.allowed) {
        showErrorModal('Load Limit Exceeded', validation.reason);
        return;
    }

    const load = {
        id: currentLoadEditId || Date.now(),
        prof, sub, units, loadType: loadCategory, sec, room, building, day, time, sy, semester,
        program: State.activeProgram
    };

    const parsedTarget = parseTimeRange(load.time);
    const conflict = State.db.loads.find(l => {
        if (l.id === load.id) return false;
        if (l.day !== load.day) return false;
        if (!rangesOverlap(parsedTarget, parseTimeRange(l.time))) return false;
        if (l.prof === load.prof) return true;
        if (l.room === load.room) return true;
        if (l.sec === load.sec) return true;
        return false;
    });

    if (conflict) {
        showBanner(`Time conflict found with: Professor: ${conflict.prof}, Room: ${conflict.room}, Section: ${conflict.sec}, Time: ${conflict.time}`, 'error');
        return;
    }

    if (currentLoadEditId) {
        const existing = State.db.loads.find(l => l.id === currentLoadEditId);
        if (existing) Object.assign(existing, load);
    } else {
        State.db.loads.push(load);
    }

    try {
        await persistLoadToAPI(load);
        currentLoadEditId = null;
        await persistState();
        document.getElementById('modal-load')?.classList.add('hidden');
        showBanner(`Load assignment saved successfully for ${prof}.`, 'success');
        renderPageSections();
    } catch (error) {
        showBanner('Could not save the workload to the database. Your local view was not updated.', 'error');
    }
}

function editLoad(id) { openLoadModal(id); }
function deleteLoad(id) {
    State.db.loads = State.db.loads.filter(l => l.id !== id);
    persistState();
    renderPageSections();
}

function deleteCurrentEditLoad() {
    if (currentLoadEditId) {
        if (confirm('Are you sure you want to remove this scheduled load?')) {
            deleteLoad(currentLoadEditId);
            // Reset the form
            currentLoadEditId = null;
            openLoadModal();
            showBanner('Load assignment removed.', 'success');
        }
    }
}

function renderRoomSchedulePreview() {
    const preview = document.getElementById('room-schedule-preview');
    if (!preview) return;
    const room = document.getElementById('view-room-select')?.value;
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears[0];
    const building = document.getElementById('view-building-select')?.value || 'All';
    if (!room) {
        preview.innerHTML = '<div class="text-gray-500 italic text-xs">Select a room to preview schedules.</div>';
        return;
    }
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const semMap = { '1': '1st Semester', '2': '2nd Semester', '3': 'Summer', 'Summer': 'Summer' };
    const loads = State.db.loads
        .filter(l => {
            if (l.room !== room || l.sy !== sy) return false;
            if (building && building !== 'All' && l.building !== building) return false;
            if (semester !== 'All') {
                const lSem = (l.semester || '1').toString();
                const filterSem = semester.toString();
                const lSemLabel = semMap[lSem] || lSem;
                const filterLabel = semMap[filterSem] || filterSem;
                if (lSemLabel !== filterLabel && lSem !== filterSem) return false;
            }
            return true;
        })
        .sort((a, b) => {
            if (a.day !== b.day) return Days.indexOf(a.day) - Days.indexOf(b.day);
            return parseTimeRange(a.time).start - parseTimeRange(b.time).start;
        });
    if (loads.length === 0) {
        preview.innerHTML = `<div class="text-gray-500 italic text-xs">No scheduled classes found for ${room}.</div>`;
        return;
    }
    const scheduleMap = {}; const skipCell = {};
    Days.forEach(day => { scheduleMap[day] = {}; skipCell[day] = {}; });
    loads.forEach(load => {
        const start = load.time.split(' - ')[0];
        const startIndex = TimeStarts.indexOf(start);
        if (startIndex === -1) return;
        const span = (load.units || 3) * 2;
        scheduleMap[load.day][start] = { load, span };
        for (let offset = 1; offset < span; offset++) {
            const slot = TimeStarts[startIndex + offset];
            if (slot) skipCell[load.day][slot] = true;
        }
    });
    let html = `<div class="overflow-x-auto"><table class="min-w-full border-collapse text-[11px]"><thead><tr><th class="border bg-slate-100 px-3 py-2 text-left uppercase text-slate-500 whitespace-nowrap">TIME (7:30 AM - 9:00 PM)</th>${Days.map(day => `<th class="border bg-slate-100 px-3 py-2 text-left uppercase text-slate-500">${day}</th>`).join('')}</tr></thead><tbody>`;
    TimeStarts.forEach(start => {
        const slotEnd = formatTime(parseTimeStr(start) + 30);
        html += `<tr class="odd:bg-white even:bg-slate-50/50"><td class="border px-3 py-1.5 font-semibold text-slate-500 whitespace-nowrap">${start} - ${slotEnd}</td>`;
        Days.forEach(day => {
            if (skipCell[day][start]) return;
            const entry = scheduleMap[day][start];
            if (entry) {
                const load = entry.load;
                const isBridging = getSubjectBridgingStatus(load.program || State.activeProgram, load.sub);
                const bridgingBadge = isBridging
                    ? '<span class="inline-block bg-orange-100 text-orange-800 border border-orange-300 px-1 py-0.5 rounded text-[8px] font-black uppercase tracking-wider mr-1">BRIDGING</span>'
                    : '';
                const typeBadge = isBridging
                    ? '<span class="inline-block bg-orange-100 text-orange-800 border border-orange-300 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider">BRIDGING</span>'
                    : '<span class="inline-block bg-slate-100 text-slate-600 border border-slate-200 px-1.5 py-0.5 rounded text-[8px] font-semibold uppercase tracking-wider">Regular</span>';
                const cleanSub = String(load.sub || '').replace(/^\[\s*BRIDGING\s*\]\s*/i, '');
                const compHours = Number(load.units) || 0;
                const compType = load.component_type || 'Lec';
                const bldgRoom = formatBuildingRoom(load);

                const palette = getProgramPalette(load.program);
                const cellBg = isBridging ? 'bg-orange-50/70 text-slate-900' : (palette ? palette.row : 'bg-amber-100 text-amber-900');
                const borderCls = isBridging ? 'border-orange-300' : (palette ? palette.border : 'border-amber-300');

                html += `<td rowspan="${entry.span}" class="border-2 ${borderCls} p-2 align-top ${cellBg} rounded-sm text-left">
                    <div class="font-black text-[11px] leading-tight mb-0.5 text-slate-900">${bridgingBadge}${escapeHtml(cleanSub)}</div>
                    <div class="text-[10px] font-semibold text-slate-800 leading-tight">${escapeHtml(load.prof || 'TBA')}</div>
                    <div class="my-0.5">${typeBadge}</div>
                    <div class="text-[9px] text-slate-600 leading-tight">${escapeHtml(load.sec || '')}</div>
                    <div class="text-[9px] text-slate-600 leading-tight"><span class="font-bold text-slate-800">${compHours} hours</span> - <span class="rounded bg-white/80 border border-slate-200 px-1 font-semibold text-[8px] text-slate-700">${escapeHtml(compType)}</span></div>
                    <div class="text-[9px] text-slate-600 font-medium leading-tight">${escapeHtml(bldgRoom)}</div>
                    <div class="text-[9px] font-bold text-slate-700 leading-tight mt-1">${escapeHtml(load.time || '')}</div>
                </td>`;
            } else {
                html += `<td class="border bg-white"></td>`;
            }
        });
        html += `</tr>`;
    });
    preview.innerHTML = html + `</tbody></table></div>`;
}

function filterWorkloadProfessorsByProgram() {
    const sel = document.getElementById('view-faculty-select');
    const programFilter = document.getElementById('workload-program-filter');
    if (!sel || !programFilter) return;

    const selectedProgram = programFilter.value;
    const currentSelectedProf = sel.value;

    let filteredProfs = facultyRegistry;
    if (selectedProgram !== 'All') {
        filteredProfs = facultyRegistry.filter(f => {
            if (!f.program) return false;
            const programs = f.program.split(',').map(p => p.trim().toLowerCase());
            return programs.includes(selectedProgram.toLowerCase());
        });
    }

    const profNames = filteredProfs.map(f => f.name).filter(Boolean).sort((a, b) => a.localeCompare(b));

    sel.innerHTML = profNames.length
        ? profNames.map(p => `<option value="${p}">${p}</option>`).join('')
        : '<option disabled>No professors available for this program</option>';

    if (currentSelectedProf && profNames.includes(currentSelectedProf)) {
        sel.value = currentSelectedProf;
    }
}

function updateFacultyWorkloadDropdown() {
    const sel = document.getElementById('view-faculty-select');
    const programFilter = document.getElementById('workload-program-filter');
    const container = document.getElementById('faculty-calendar-container');
    if (!sel || !container || !programFilter) return;

    if (programFilter.options.length <= 1) {
        const programs = Object.keys(State.db.programs || {}).sort((a, b) => a.localeCompare(b));
        programFilter.innerHTML = ['<option value="All">All Programs</option>', ...programs.map(p => `<option value="${p}">${p}</option>`)].join('');

        programFilter.onchange = () => {
            filterWorkloadProfessorsByProgram();
            renderFacultyCalendar();
        };
    }

    filterWorkloadProfessorsByProgram();

    if (sel.value) renderFacultyCalendar();
}

function renderFacultyCalendar() {
    const container = document.getElementById('faculty-calendar-container');
    const headerStats = document.getElementById('workload-header-stats');
    const loadTypesSummary = document.getElementById('workload-type-summary');
    const subtitle = document.getElementById('workload-page-subtitle');
    const prof = document.getElementById('view-faculty-select')?.value;
    if (!container || !headerStats || !loadTypesSummary || !subtitle) return;
    if (!prof) {
        subtitle.innerText = 'Program: Information Technology';
        headerStats.innerHTML = '';
        loadTypesSummary.innerHTML = '';
        container.innerHTML = '<div class="text-gray-500 italic text-xs">Select a professor.</div>';
        return;
    }
    const programFilter = document.getElementById('workload-program-filter')?.value || 'All';
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears[0];
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const semMap = { '1': '1st Semester', '2': '2nd Semester', '3': 'Summer', 'Summer': 'Summer' };
    const loads = State.db.loads.filter(l => {
        if (l.prof !== prof || l.sy !== sy) return false;
        if (programFilter !== 'All' && l.program !== programFilter) return false;
        if (semester !== 'All') {
            const lSem = (l.semester || '1').toString();
            const filterSem = semester.toString();
            const lSemLabel = semMap[lSem] || lSem;
            const filterLabel = semMap[filterSem] || filterSem;
            if (lSemLabel !== filterLabel && lSem !== filterSem) return false;
        }
        return true;
    });
    const programName = displayProfessorProgram(prof) || State.activeProgram;
    const palette = getProgramPalette(programName);
    subtitle.innerHTML = `Professor: ${prof} · <span class="inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold uppercase ${palette ? palette.pill : 'bg-slate-100 text-slate-700'}">${programName}</span>`;
    headerStats.innerHTML = renderWorkloadHeaderStats(loads, prof, sy, programName);
    loadTypesSummary.innerHTML = renderWorkloadTypeSummary(loads);

    const scheduleMap = {}; const skipCell = {};
    Days.forEach(day => { scheduleMap[day] = {}; skipCell[day] = {}; });
    loads.forEach(load => {
        const start = load.time.split(' - ')[0];
        const startIndex = TimeStarts.indexOf(start);
        if (startIndex === -1) return;
        const span = Math.max(1, (load.units || 3) * 2);
        scheduleMap[load.day][start] = { load, span };
        for (let offset = 1; offset < span; offset++) {
            const slot = TimeStarts[startIndex + offset];
            if (slot) skipCell[load.day][slot] = true;
        }
    });
    let html = `<div class="overflow-x-auto"><table class="min-w-full border-collapse text-[11px]"><thead><tr><th class="border bg-slate-100 px-3 py-2 text-left text-slate-500 uppercase whitespace-nowrap">TIME (7:30 AM - 9:00 PM)</th>${Days.map(day => `<th class="border bg-slate-100 px-3 py-2 text-left text-slate-500 uppercase">${day}</th>`).join('')}</tr></thead><tbody>`;
    TimeStarts.forEach(start => {
        const slotEnd = formatTime(parseTimeStr(start) + 30);
        html += `<tr class="odd:bg-white even:bg-slate-50/50"><td class="border px-3 py-1.5 font-semibold text-slate-500 whitespace-nowrap">${start} - ${slotEnd}</td>`;
        Days.forEach(day => {
            if (skipCell[day][start]) return;
            const entry = scheduleMap[day][start];
            if (entry) {
                const load = entry.load;
                const isBridging = getSubjectBridgingStatus(load.program || programName, load.sub);
                const bridgingBadge = isBridging
                    ? '<span class="inline-block bg-orange-100 text-orange-800 border border-orange-300 px-1 py-0.5 rounded text-[8px] font-black uppercase tracking-wider mr-1">BRIDGING</span>'
                    : '';
                const cleanSub = String(load.sub || '').replace(/^\[\s*BRIDGING\s*\]\s*/i, '');
                const compHours = Number(load.units) || 0;
                const compType = load.component_type || 'Lec';
                const bldgRoom = formatBuildingRoom(load);
                const loadType = load.loadType || 'Regular Load';

                let cellClasses = 'bg-slate-50 text-slate-800 border-slate-200';
                if (isBridging) {
                    cellClasses = 'bg-orange-50 text-orange-950 border-orange-200';
                } else if (load.loadType === 'Regular Load') {
                    cellClasses = 'bg-emerald-50 text-emerald-800 border-emerald-200';
                } else if (load.loadType === 'Part-Time Load' || load.loadType === 'Part-time Load') {
                    cellClasses = 'bg-sky-50 text-sky-800 border-sky-200';
                } else if (load.loadType === 'Temporary Substitute Load' || load.loadType === 'Temporary Substitute') {
                    cellClasses = 'bg-amber-50 text-amber-800 border-amber-200';
                }

                html += `<td rowspan="${entry.span}" class="border p-2 align-top ${cellClasses} text-left">
                    <div class="font-black text-[11px] leading-tight mb-0.5 text-slate-900">${bridgingBadge}${escapeHtml(cleanSub)}</div>
                    <div class="text-[9px] font-semibold text-slate-700 leading-tight">${escapeHtml(loadType)}</div>
                    <div class="text-[9px] text-slate-600 leading-tight">${escapeHtml(load.sec || '')}</div>
                    <div class="text-[9px] text-slate-600 leading-tight"><span class="font-bold text-slate-800">${compHours} hours</span> - <span class="rounded bg-white/80 border border-slate-200 px-1 font-semibold text-[8px] text-slate-700">${escapeHtml(compType)}</span></div>
                    <div class="text-[9px] text-slate-600 font-medium leading-tight">${escapeHtml(bldgRoom)}</div>
                    <div class="text-[9px] font-bold text-slate-700 leading-tight mt-1">${escapeHtml(load.time || '')}</div>
                </td>`;
            } else {
                html += `<td class="border bg-white"></td>`;
            }
        });
        html += `</tr>`;
    });
    container.innerHTML = html + `</tbody></table></div>`;
}

function renderWorkloadHeaderStats(loads, professor, sy, programName) {
    const totalLoads = loads.length;
    const totalHours = loads.reduce((sum, load) => sum + (load.units || 0), 0);
    const palette = getProgramPalette(programName);
    const programCard = palette ? `border ${palette.card}` : 'border border-slate-200 bg-white';

    return `
        <div class="rounded-xl ${palette ? palette.card : 'border border-slate-200 bg-white'} px-3 py-2.5 shadow-sm h-20 flex flex-col justify-between">
            <div class="text-[9px] uppercase tracking-wider font-bold ${palette ? palette.text : 'text-slate-400'}">Total Loads</div>
            <div class="text-xl font-black ${palette ? palette.text : 'text-slate-900'}">${totalLoads}</div>
        </div>
        <div class="rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm h-20 flex flex-col justify-between">
            <div class="text-[9px] uppercase tracking-wider font-bold text-slate-400">Total Hours</div>
            <div class="text-xl font-black text-slate-900">${totalHours}</div>
        </div>
        <div class="rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm h-20 flex flex-col justify-between">
            <div class="text-[9px] uppercase tracking-wider font-bold text-slate-400">Academic Year</div>
            <div class="text-sm font-black text-slate-900 leading-tight">${sy}</div>
        </div>
        <div class="rounded-xl ${programCard} px-3 py-2.5 shadow-sm h-20 flex flex-col justify-between">
            <div class="text-[9px] uppercase tracking-wider font-bold ${palette ? palette.text : 'text-slate-400'}">Professor</div>
            <div class="text-xs font-black ${palette ? palette.text : 'text-slate-900'} truncate" title="${professor}">${professor}</div>
        </div>
    `;
}

function renderWorkloadTypeSummary(loads) {
    const counts = loads.reduce((acc, load) => {
        const type = load.loadType || 'Regular Load';
        if (!acc[type]) acc[type] = 0;
        acc[type] += 1;
        return acc;
    }, { 'Regular Load': 0, 'Part-Time Load': 0, 'Temporary Substitute Load': 0 });

    const items = [
        { label: 'Regular Load', count: counts['Regular Load'], bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200' },
        { label: 'Part-Time Load', count: counts['Part-Time Load'], bg: 'bg-sky-50', text: 'text-sky-700', border: 'border-sky-200' },
        { label: 'Temporary Substitute Load', count: counts['Temporary Substitute Load'], bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200' }
    ];

    return items.map(item => `
        <div class="rounded-xl border ${item.border} ${item.bg} px-3 py-2.5 shadow-sm h-20 flex flex-col justify-between">
            <div class="text-[9px] uppercase tracking-wider font-bold ${item.text}">${item.label}</div>
            <div class="text-2xl font-black ${item.text}">${item.count}</div>
        </div>
    `).join('');
}

function displayProfessorProgram(professorName) {
    const faculty = facultyRegistry.find(f => f.name === professorName);
    if (!faculty || !faculty.program) return null;
    const programFilter = document.getElementById('workload-program-filter')?.value || 'All';
    const programs = faculty.program.split(',').map(p => p.trim());
    if (programFilter !== 'All' && programs.includes(programFilter)) {
        return programFilter;
    }
    return programs[0];
}

function toggleCalendarFullscreen(target = null) {
    document.body.classList.toggle('calendar-fullscreen');
    if (target === 'sections') renderTimetable();
    if (target === 'rooms') renderRoomSchedulePreview();
    if (target === 'workloads') renderFacultyCalendar();
    lucide.createIcons();
}

function exportSectionTimetable() {
    const sec = document.getElementById('view-section-select')?.value;
    if (!sec) return showBanner('Please select a section.', 'error');
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || '';
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const data = State.db.loads.filter(l => l.sec === sec && l.sy === sy && matchesSemester(l, semester));
    const title = `${sec} SCHEDULE`;
    const subtitle = formatScheduleSubtitle(semester, sy);
    const filename = `Section_Timetable_${sec.replace(/\s+/g, '_')}_${sy.replace(/\s+/g, '_')}_${semester}`;
    const { rows, merges, cols } = buildScheduleGrid(title, subtitle, data, 'section');
    downloadExcelSheet(filename, rows, 'Section Schedule', { merges, cols });
    showBanner('Section timetable exported successfully.', 'success');
}

function exportRoomSchedule() {
    const room = document.getElementById('view-room-select')?.value;
    const building = document.getElementById('view-building-select')?.value || 'All';
    if (!room) return showBanner('Select room.', 'error');
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || '';
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const data = State.db.loads.filter(l => {
        if (l.room !== room || l.sy !== sy) return false;
        if (building && building !== 'All' && l.building !== building) return false;
        return matchesSemester(l, semester);
    });
    const title = `${room} SCHEDULE`;
    const subtitle = formatScheduleSubtitle(semester, sy);
    const filename = `Room_Schedule_${room.replace(/\s+/g, '_')}_${sy.replace(/\s+/g, '_')}_${semester}`;
    const { rows, merges, cols } = buildScheduleGrid(title, subtitle, data, 'room');
    downloadExcelSheet(filename, rows, 'Room Schedule', { merges, cols });
    showBanner('Room schedule exported successfully.', 'success');
}

function renderTimetable() {
    const sec = document.getElementById('view-section-select')?.value;
    const container = document.getElementById('timetable-container');
    if (!container) return;
    if (!sec) {
        container.innerHTML = '<div class="text-gray-500 italic text-xs">Select a section.</div>';
        return;
    }
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears[0];
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const semMap = { '1': '1st Semester', '2': '2nd Semester', '3': 'Summer', 'Summer': 'Summer' };
    const loads = State.db.loads.filter(l => {
        if (l.sec !== sec || l.sy !== sy) return false;
        if (semester !== 'All') {
            const lSem = (l.semester || '1').toString();
            const filterSem = semester.toString();
            const lSemLabel = semMap[lSem] || lSem;
            const filterLabel = semMap[filterSem] || filterSem;
            if (lSemLabel !== filterLabel && lSem !== filterSem) return false;
        }
        return true;
    });
    const scheduleMap = {}; const skipCell = {};
    Days.forEach(day => { scheduleMap[day] = {}; skipCell[day] = {}; });
    loads.forEach(load => {
        const start = load.time.split(' - ')[0];
        const startIndex = TimeStarts.indexOf(start);
        if (startIndex === -1) return;
        const span = (load.units || 3) * 2;
        scheduleMap[load.day][start] = { load, span };
        for (let offset = 1; offset < span; offset++) {
            const slot = TimeStarts[startIndex + offset];
            if (slot) skipCell[load.day][slot] = true;
        }
    });
    let html = `<div class="overflow-x-auto"><table class="min-w-full border-collapse text-[11px]"><thead><tr><th class="border bg-slate-100 px-3 py-2 text-left uppercase text-slate-500 whitespace-nowrap">TIME (7:30 AM - 9:00 PM)</th>${Days.map(day => `<th class="border bg-slate-100 px-3 py-2 text-left uppercase text-slate-500">${day}</th>`).join('')}</tr></thead><tbody>`;
    TimeStarts.forEach(start => {
        const slotEnd = formatTime(parseTimeStr(start) + 30);
        html += `<tr class="odd:bg-white even:bg-slate-50/50"><td class="border px-3 py-1.5 font-semibold text-slate-500 whitespace-nowrap">${start} - ${slotEnd}</td>`;
        Days.forEach(day => {
            if (skipCell[day][start]) return;
            const entry = scheduleMap[day][start];
            if (entry) {
                const load = entry.load;
                const isBridging = getSubjectBridgingStatus(load.program || State.activeProgram, load.sub);
                const bridgingBadge = isBridging
                    ? '<span class="inline-block bg-orange-100 text-orange-800 border border-orange-300 px-1 py-0.5 rounded text-[8px] font-black uppercase tracking-wider mr-1">BRIDGING</span>'
                    : '';
                const typeBadge = isBridging
                    ? '<span class="inline-block bg-orange-100 text-orange-800 border border-orange-300 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider">BRIDGING</span>'
                    : '<span class="inline-block bg-slate-100 text-slate-600 border border-slate-200 px-1.5 py-0.5 rounded text-[8px] font-semibold uppercase tracking-wider">Regular</span>';
                const cleanSub = String(load.sub || '').replace(/^\[\s*BRIDGING\s*\]\s*/i, '');
                const compHours = Number(load.units) || 0;
                const compType = load.component_type || 'Lec';
                const bldgRoom = formatBuildingRoom(load);

                const cellBg = isBridging ? 'bg-orange-50 text-slate-900 border-orange-200' : 'bg-blue-50 text-slate-900 border-blue-200';

                html += `<td rowspan="${entry.span}" class="border p-2 align-top ${cellBg} font-medium text-left">
                    <div class="font-black text-[11px] leading-tight mb-0.5 text-slate-900">${bridgingBadge}${escapeHtml(cleanSub)}</div>
                    <div class="text-[10px] font-semibold text-slate-800 leading-tight">${escapeHtml(load.prof || 'TBA')}</div>
                    <div class="my-0.5">${typeBadge}</div>
                    <div class="text-[9px] text-slate-600 leading-tight">${escapeHtml(load.sec || '')}</div>
                    <div class="text-[9px] text-slate-600 leading-tight"><span class="font-bold text-slate-800">${compHours} hours</span> - <span class="rounded bg-white/80 border border-slate-200 px-1 font-semibold text-[8px] text-slate-700">${escapeHtml(compType)}</span></div>
                    <div class="text-[9px] text-slate-600 font-medium leading-tight">${escapeHtml(bldgRoom)}</div>
                    <div class="text-[9px] font-bold text-slate-700 leading-tight mt-1">${escapeHtml(load.time || '')}</div>
                </td>`;
            } else {
                html += `<td class="border bg-white"></td>`;
            }
        });
        html += `</tr>`;
    });
    container.innerHTML = html + `</tbody></table></div>`;
}

function downloadWorkload() {
    const prof = document.getElementById('view-faculty-select')?.value;
    if (prof) exportFacultyWorkload(prof);
}

function exportFacultyWorkload(profName) {
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || '';
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const programFilter = document.getElementById('workload-program-filter')?.value || 'All';
    const loads = State.db.loads.filter(l => l.prof === profName && l.sy === sy && (programFilter === 'All' || l.program === programFilter));
    if (loads.length === 0) {
        return showBanner(`No workload data found for ${profName}.`, 'error');
    }

    const faculty = facultyRegistry.find(f => f.name === profName);
    const program = displayProfessorProgram(profName) || programFilter || 'All Programs';
    const rows = [
        ['Faculty Workload Report'],
        ['Professor', profName],
        ['Program', program],
        ['Academic Year', sy],
        ['Semester', semester === 'All' ? 'All Semesters' : semester === '1' ? '1st Semester' : semester === '2' ? '2nd Semester' : 'Summer'],
        ['Classification', faculty?.classification || 'N/A'],
        ['Designation', faculty?.baseDesignation || 'N/A'],
        [],
        ['#', 'Subject', 'Load Type', 'Section', 'Hours (Lec/Lab)', 'Building - Room', 'Time', 'Day', 'Program', 'Academic Year', 'Semester']
    ];

    loads.sort((a, b) => {
        const dayOrder = Days.indexOf(a.day) - Days.indexOf(b.day);
        if (dayOrder !== 0) return dayOrder;
        return parseTimeStr(a.time.split(' - ')[0]) - parseTimeStr(b.time.split(' - ')[0]);
    });

    loads.forEach((load, idx) => {
        const isBridging = getSubjectBridgingStatus(load.program || program, load.sub);
        const subDisplay = isBridging ? `[BRIDGING] ${load.sub || ''}` : (load.sub || '');
        const compHours = `${Number(load.units) || 0} hours - ${load.component_type || 'Lec'}`;
        const bldgRoom = formatBuildingRoom(load);
        rows.push([
            idx + 1,
            subDisplay,
            load.loadType || 'Regular Load',
            load.sec || '',
            compHours,
            bldgRoom,
            load.time || '',
            load.day || '',
            load.program || '',
            load.sy || '',
            load.semester || ''
        ]);
    });

    const filename = `Faculty_Workload_${profName.replace(/\s+/g, '_')}_${sy.replace(/\s+/g, '_')}_${semester}`;
    downloadExcelSheet(filename, rows, 'Workload');
    showBanner(`Workload exported for ${profName}.`, 'success');
}

function downloadExcelSheet(filename, rows, sheetName = 'Sheet1', options = {}) {
    if (typeof XLSX === 'undefined') {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
        script.onload = () => {
            createXLSX(rows, filename, sheetName, options);
        };
        document.head.appendChild(script);
    } else {
        createXLSX(rows, filename, sheetName, options);
    }
}

function createXLSX(rows, filename, sheetName, options = {}) {
    const worksheet = XLSX.utils.aoa_to_sheet(rows);
    if (options.merges) worksheet['!merges'] = options.merges;
    if (options.cols) worksheet['!cols'] = options.cols;
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
    XLSX.writeFile(workbook, `${filename}.xlsx`);
    logClientAuditEvent('EXCEL_EXPORTED', 'Data Export', `${filename}.xlsx`, `Exported Excel workbook (${sheetName}).`);
}

function matchesSemester(load, semester) {
    if (semester === 'All' || semester === undefined || semester === null) return true;
    const semMap = { '1': '1st Semester', '2': '2nd Semester', '3': 'Summer', 'Summer': 'Summer' };
    const filterLabel = semMap[semester] || semester;
    const loadLabel = semMap[load.semester] || load.semester || '';
    return String(filterLabel).toLowerCase() === String(loadLabel).toLowerCase() || String(load.semester) === String(semester);
}

function formatScheduleSubtitle(semester, sy) {
    const semLabel = semester === '1' ? 'FIRST SEMESTER' : semester === '2' ? 'SECOND SEMESTER' : semester === '3' || semester === 'Summer' ? 'SUMMER' : (semester === 'All' ? 'ALL SEMESTERS' : String(semester).toUpperCase());
    if (sy) return `${semLabel}, ${sy}`;
    return semLabel;
}

function normalizeTimeString(time) {
    if (!time) return '';
    try {
        return formatTime(parseTimeStr(time.trim()));
    } catch (e) {
        return time.trim();
    }
}

function formatScheduleCell(load, type) {
    const isBridging = typeof getSubjectBridgingStatus === 'function'
        ? getSubjectBridgingStatus(load.program || State.activeProgram, load.sub)
        : false;
    const cleanSub = String(load.sub || '').replace(/^\[\s*BRIDGING\s*\]\s*/i, '');
    const subjectTitle = isBridging ? `[BRIDGING] ${cleanSub}` : cleanSub;
    const compHours = Number(load.units) || 0;
    const compType = load.component_type || 'Lec';
    const hoursText = `${compHours} hours - ${compType}`;
    const bldgRoom = typeof formatBuildingRoom === 'function' ? formatBuildingRoom(load) : `${load.building || ''} - ${load.room || ''}`;
    const loadType = load.loadType || 'Regular Load';

    const lines = [];
    if (type === 'faculty') {
        lines.push(subjectTitle);
        lines.push(`Load Type: ${loadType}`);
        lines.push(`Section: ${load.sec || 'N/A'}`);
        lines.push(`Hours: ${hoursText}`);
        lines.push(bldgRoom);
        lines.push(`Time: ${load.time || 'N/A'}`);
    } else {
        lines.push(subjectTitle);
        lines.push(`Professor: ${load.prof || 'TBA'}`);
        lines.push(`Type: ${isBridging ? 'Bridging' : 'Regular'}`);
        lines.push(`Section: ${load.sec || 'N/A'}`);
        lines.push(`Hours: ${hoursText}`);
        lines.push(bldgRoom);
        lines.push(`Time: ${load.time || 'N/A'}`);
    }
    return lines.filter(Boolean).join('\n');
}

function getTimeRangeLabel(time) {
    const startMinutes = parseTimeStr(time);
    const endMinutes = startMinutes + 30;
    return `${formatTime(startMinutes).replace(/\s?AM|\s?PM/g, '')} - ${formatTime(endMinutes).replace(/\s?AM|\s?PM/g, '')}`;
}

function buildScheduleGrid(title, subtitle, loads, type) {
    const headerRow = ['Time', ...Days.map(day => day.toUpperCase())];
    const rows = [[title.toString().toUpperCase()], [subtitle], headerRow];
    const loadMap = {};
    const usedRowKeys = new Set();
    const createKey = (timeKey, day) => `${timeKey}|${day}`;

    loads.forEach(load => {
        const rawDay = load.day ? String(load.day).trim().toUpperCase() : '';
        const start = load.time ? load.time.split(' - ')[0].trim() : '';
        const timeKey = normalizeTimeString(start);
        if (!rawDay || !timeKey) return;
        const key = createKey(timeKey, rawDay);
        loadMap[key] = loadMap[key] || [];
        loadMap[key].push(load);
    });

    const merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 7 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 7 } }];
    const cols = [{ wch: 16 }, { wch: 25 }, { wch: 25 }, { wch: 25 }, { wch: 25 }, { wch: 25 }, { wch: 25 }, { wch: 25 }];

    TimeStarts.forEach((time, index) => {
        const normalizedTime = normalizeTimeString(time);
        const rowLabel = getTimeRangeLabel(time);
        const row = [rowLabel];
        Days.forEach(day => {
            const key = createKey(normalizedTime, day.toUpperCase());
            if (usedRowKeys.has(key)) {
                row.push(null);
                return;
            }
            const entries = loadMap[key] || [];
            if (entries.length === 0) {
                row.push('');
                return;
            }
            const cellText = entries.map(load => formatScheduleCell(load, type)).join('\n\n');
            row.push(cellText);
            const span = (entries[0].units || 3) * 2;
            if (span > 1) {
                const colIndex = Days.indexOf(day) + 1;
                for (let offset = 1; offset < span; offset++) {
                    const nextTime = TimeStarts[index + offset];
                    if (!nextTime) break;
                    usedRowKeys.add(createKey(normalizeTimeString(nextTime), day.toUpperCase()));
                }
                merges.push({ s: { r: rows.length, c: colIndex }, e: { r: rows.length + span - 1, c: colIndex } });
            }
        });
        rows.push(row);
    });

    return { rows, merges, cols };
}

function exportFacultyProfileExcel() {
    const selectedId = document.getElementById('faculty-profile-select')?.value;
    if (!selectedId) return showBanner('Select a faculty profile first.', 'error');
    const faculty = facultyRegistry.find(f => f.id === selectedId);
    if (!faculty) return showBanner('Faculty profile not found.', 'error');

    const context = typeof selectedContext === 'function' ? selectedContext() : { schoolYear: State.activeSchoolYear, semester: State.activeSemester };
    const activeSY = (context.schoolYear && context.schoolYear !== 'Academic Year' && context.schoolYear !== 'All School Years')
        ? context.schoolYear
        : (State.activeSchoolYear || State.db?.schoolYears?.[0] || '');
    const syLabel = activeSY ? (String(activeSY).startsWith('AY') ? String(activeSY) : `AY ${activeSY}`) : 'AY';

    const profNameClean = String(faculty.name || '').trim().toLowerCase();
    let profLoads = (State.db?.loads || []).filter(l =>
        String(l.prof || '').trim().toLowerCase() === profNameClean &&
        (!activeSY || l.sy === activeSY)
    );
    if (profLoads.length === 0) {
        profLoads = (State.db?.loads || []).filter(l => String(l.prof || '').trim().toLowerCase() === profNameClean);
    }

    const firstSemSubs = [];
    const secondSemSubs = [];

    profLoads.forEach(l => {
        const subName = String(l.sub || l.subject || '').trim();
        if (!subName) return;
        const semRaw = String(l.semester || '1').trim().toLowerCase();
        if (semRaw === '2' || semRaw.includes('2nd') || semRaw.includes('second')) {
            if (!secondSemSubs.some(s => s.toLowerCase() === subName.toLowerCase())) {
                secondSemSubs.push(subName);
            }
        } else if (semRaw === '3' || semRaw.includes('summer')) {
            const subWithTag = `${subName} (Summer)`;
            if (!secondSemSubs.some(s => s.toLowerCase() === subWithTag.toLowerCase())) {
                secondSemSubs.push(subWithTag);
            }
        } else {
            if (!firstSemSubs.some(s => s.toLowerCase() === subName.toLowerCase())) {
                firstSemSubs.push(subName);
            }
        }
    });

    const firstSemSummary = firstSemSubs.length > 0 ? firstSemSubs.join(', ') : 'None';
    const secondSemSummary = secondSemSubs.length > 0 ? secondSemSubs.join(', ') : 'None';

    const rows = [
        ['Name', faculty.name],
        ['Faculty Email', faculty.email || 'N/A'],
        ['Program', faculty.program],
        ['Employment Type', faculty.employmentType],
        ['Designation / Title', faculty.baseDesignation],
        ['Classification', faculty.classification],
        ['Classification Rank', getClassificationRankLabel(faculty.classification, faculty.classificationRank) || 'N/A'],
        ['Status', faculty.active !== false ? 'Active' : 'Inactive'],
        ['License Number', faculty.licenseNumber || 'N/A'],
        ['Specialization', faculty.specialization || 'N/A'],
        ['National Certificate', faculty.nationalCertificate || 'N/A'],
        ['Nature of Appointment', faculty.natureOfAppointment || 'N/A'],
        ['Extension', faculty.extension || 'N/A'],
        ['Rate / Day', (faculty.sensitiveFieldsMasked || faculty.ratePerDay === null)
            ? '[Restricted - Academic Head Only]'
            : `₱${Number(faculty.ratePerDay || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
        [`Subject Loaded - First Semester (${syLabel})`, firstSemSummary],
        [`Subject Loaded - Second Semester (${syLabel})`, secondSemSummary],
        ['Remarks', faculty.remarks || 'N/A'],
        ['Baccalaureate', faculty.educationalAttainment?.baccalaureate || 'N/A'],
        ['Masters', faculty.educationalAttainment?.masters || 'N/A'],
        ['Doctorate', faculty.educationalAttainment?.doctorate || 'N/A'],
        ['Post-Baccalaureate', faculty.educationalAttainment?.postBaccalaureate || 'N/A'],
        ['GEN-ED', faculty.courseHandle?.genEd || 'N/A'],
        ['Core Subject', faculty.courseHandle?.coreSubject || 'N/A'],
        ['Professional Subject', faculty.courseHandle?.professionalSubject || 'N/A'],
        ['Technical Subject', faculty.courseHandle?.technicalSubject || 'N/A'],
        ['Research Production', faculty.research?.production || '0'],
        ['Research Presentation', faculty.research?.presentation || '0'],
        ['Research Publication', faculty.research?.publication || '0'],
        ['Research Citation', faculty.research?.citation || '0']
    ];

    downloadExcel(`Faculty_Profile_${faculty.name.replace(/\s+/g, '_')}`, rows, ['Field', 'Value']);
    showBanner('Faculty profile exported successfully.', 'success');
}

function getExportContext() {
    const schoolYear = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || 'All School Years';
    const semester = document.getElementById('semester-selector')?.value
        || document.getElementById('load-semester-selector')?.value
        || 'All';
    const semesterLabel = semester === '1' ? '1st Semester'
        : semester === '2' ? '2nd Semester'
            : semester === '3' || semester === 'Summer' ? 'Summer Term'
                : semester === 'All' ? 'All Semesters' : String(semester);
    return { schoolYear, semesterLabel };
}

function addExportContextToRows(rows) {
    const { schoolYear, semesterLabel } = getExportContext();
    return [
        ['Academic Year', schoolYear],
        ['Term', semesterLabel],
        [],
        ...rows
    ];
}

async function initApp() {
    if (typeof injectSystemGuideButton === 'function') {
        injectSystemGuideButton();
    }

    // Login page does not fetch confidential database records before authentication
    if (isLoginPagePath()) {
        return;
    }

    // Strictly enforce authentication on all non-login pages
    if (!enforceAuthenticatedRoute()) {
        return;
    }

    await loadSavedState();
    try {
        const settings = await apiFetch('/api/settings');
        if (settings) {
            window.systemSettings = { ...(window.systemSettings || {}), ...settings };
            if (settings.signatory_prepared_by) localStorage.setItem('signatory_prepared_by', settings.signatory_prepared_by);
            if (settings.signatory_noted_by) localStorage.setItem('signatory_noted_by', settings.signatory_noted_by);
        }
    } catch (_) { }
    initializeSystemModules();
    updateSidebarUser();

    // Sync cross-device change requests immediately on load, start real-time polling & RA 10173 idle timeout
    if (getCurrentUserFromSession()?.token) {
        await syncApprovalsFromServer({ notify: false });
        startCrossDeviceSync();
        startInactivitySessionMonitor();
    }

    State.isLoaded = true;
    document.dispatchEvent(new CustomEvent('appStateLoaded'));
}

// EXCEL EXPORT FUNCTIONALITY
function downloadExcel(filename, data, headers) {
    if (typeof XLSX === 'undefined') {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
        script.onload = () => {
            generateAndDownloadXLSX(filename, data, headers);
        };
        document.head.appendChild(script);
    } else {
        generateAndDownloadXLSX(filename, data, headers);
    }
}

function generateAndDownloadXLSX(filename, data, headers) {
    const context = getExportContext();
    const safeSchoolYear = String(context.schoolYear).replace(/[^a-zA-Z0-9]+/g, '_');
    const safeSemester = String(context.semesterLabel).replace(/[^a-zA-Z0-9]+/g, '_');
    const contextSuffix = `_${safeSchoolYear}_${safeSemester}`;
    const finalFilename = filename.endsWith(contextSuffix) ? filename : `${filename}${contextSuffix}`;
    const rows = addExportContextToRows([headers, ...data]);
    const worksheet = XLSX.utils.aoa_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Sheet1");
    XLSX.writeFile(workbook, `${finalFilename}.xlsx`);
    logClientAuditEvent('EXCEL_EXPORTED', 'Data Export', `${finalFilename}.xlsx`, `Exported report (${data.length} rows).`);
}

function exportFacultyWorkloadReport() {
    const filename = `Faculty_Workload_Report_${State.activeProgram.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}`;
    const headers = ['Faculty Name', 'Classification', 'Title/Rank', 'Subject Code', 'Section', 'Load Type', 'Units', 'Room', 'Day', 'Time', 'Program'];

    const data = State.db.loads.map(load => {
        const faculty = facultyRegistry.find(f => f.name === load.prof);
        const rankLabel = faculty && faculty.classificationRank ? getClassificationRankLabel(faculty.classification, faculty.classificationRank) : 'N/A';
        return [
            load.prof,
            faculty ? faculty.classification : 'N/A',
            faculty ? faculty.baseDesignation : 'N/A',
            load.sub,
            load.sec,
            load.loadType,
            load.units,
            load.room,
            load.day,
            load.time,
            load.program
        ];
    });

    downloadExcel(filename, data, headers);
    showBanner(`Workload report exported successfully!`, 'success');
}

function exportFacultyRoster() {
    const filename = `Faculty_Roster_${State.activeProgram.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}`;
    const headers = ['Faculty Name', 'Classification', 'Classification Rank', 'Title/Designation', 'Employment Type', 'Program', 'Status', 'Total Load (Units)', 'License Number', 'Specialization'];

    const programFaculty = facultyRegistry.filter(f => matchesProgram(f.program, State.activeProgram));
    const data = programFaculty.map(faculty => {
        const totalLoad = calculateCumulativeLoadHours(faculty.name);
        const rankLabel = faculty.classificationRank ? getClassificationRankLabel(faculty.classification, faculty.classificationRank) : 'N/A';
        const limits = getLoadLimitsForFaculty(faculty);
        return [
            faculty.name,
            faculty.classification || 'N/A',
            rankLabel,
            faculty.baseDesignation,
            faculty.employmentType,
            faculty.program,
            isFacultyActive(faculty) ? 'Active' : 'Inactive',
            `${totalLoad} / ${limits ? limits.totalMaxLoad : '45'}`,
            faculty.licenseNumber,
            faculty.specialization
        ];
    });

    downloadExcel(filename, data, headers);
    showBanner(`Faculty roster exported successfully!`, 'success');
}

function exportAllFacultyRoster() {
    const filename = `All_Faculty_Roster_${new Date().toISOString().split('T')[0]}`;
    const headers = ['Faculty Name', 'Classification', 'Classification Rank', 'Title/Designation', 'Employment Type', 'Program', 'Status', 'Total Load (Units)', 'License Number', 'Specialization'];
    const data = facultyRegistry.map(faculty => {
        const totalLoad = calculateCumulativeLoadHours(faculty.name);
        const rankLabel = faculty.classificationRank ? getClassificationRankLabel(faculty.classification, faculty.classificationRank) : 'N/A';
        const limits = getLoadLimitsForFaculty(faculty);
        return [
            faculty.name,
            faculty.classification || 'N/A',
            rankLabel,
            faculty.baseDesignation,
            faculty.employmentType,
            faculty.program,
            faculty.active ? 'Active' : 'Inactive',
            `${totalLoad} / ${limits ? limits.totalMaxLoad : '45'}`,
            faculty.licenseNumber,
            faculty.specialization
        ];
    });
    downloadExcel(filename, data, headers);
    showBanner(`All faculty roster exported successfully!`, 'success');
}

function exportLoadDistributionSummary() {
    const filename = `Load_Distribution_Summary_${new Date().toISOString().split('T')[0]}`;
    const headers = ['Professor Name', 'Classification', 'Load Type Limits', 'Total Limit', 'Current Load', 'Remaining Capacity', 'Status'];

    const uniqueFaculty = [...new Set(State.db.loads.map(l => l.prof))];
    const data = uniqueFaculty.map(profName => {
        const faculty = facultyRegistry.find(f => f.name === profName);
        const limits = faculty ? getLoadLimitsForFaculty(faculty) : null;
        const currentLoad = calculateCumulativeLoadHours(profName);
        const maxLoad = limits ? limits.totalMaxLoad : 45;
        const remaining = Math.max(0, maxLoad - currentLoad);
        const status = currentLoad > maxLoad ? 'EXCEEDS LIMIT' : (currentLoad > maxLoad * 0.8 ? 'WARNING' : 'OK');

        let loadTypesStr = '';
        if (limits) {
            loadTypesStr = Object.entries(limits.loadLimits)
                .map(([type, limit]) => `${type}: ${limit}`)
                .join(' | ');
        }

        return [
            profName,
            faculty ? faculty.classification : 'N/A',
            loadTypesStr,
            maxLoad,
            currentLoad,
            remaining,
            status
        ];
    });

    downloadExcel(filename, data, headers);
    showBanner(`Load distribution summary exported successfully!`, 'success');
}

function exportProgramCurriculum() {
    const filename = `Program_Curriculum_${State.activeProgram.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}`;
    const headers = ['Year Level', 'Semester', 'Subject Code', 'Subject Name', 'Units'];

    const program = State.db.programs[State.activeProgram];
    const data = [];

    if (program && program.subjects) {
        Object.keys(program.subjects).forEach(yearKey => {
            Object.keys(program.subjects[yearKey]).forEach(semKey => {
                program.subjects[yearKey][semKey].forEach(subject => {
                    const subjCode = subject.name.split(' - ')[0] || 'N/A';
                    const subjName = subject.name || '';
                    data.push([yearKey, semKey, subjCode, subjName, subject.units]);
                });
            });
        });
    }

    downloadExcel(filename, data, headers);
    showBanner(`Program curriculum exported successfully!`, 'success');
}

// ============================================================
// ACCOUNT SETTINGS & USER MANAGEMENT
// ============================================================

function apiFetch(url, options = {}) {
    const userStr = sessionStorage.getItem('loggedInUser');
    let token = null;
    if (userStr) {
        try { token = JSON.parse(userStr).token; } catch (e) { }
    }
    const headers = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
        ...(options.headers || {})
    };
    return fetch(url, { ...options, headers })
        .then(async res => {
            if (res.status === 401 && !isLoginPagePath()) {
                clearSensitiveClientCaches();
                window.location.replace('index.html?reason=session_expired');
                throw new Error('Session expired. Please log in again.');
            }
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                throw new Error(body.message || body.error || `HTTP error ${res.status}`);
            }
            return res.json();
        });
}

function updateSidebarUser() {
    const userStr = sessionStorage.getItem('loggedInUser');
    let role = 'ACADEMIC AIDE';
    let name = 'aide_pq';

    if (userStr) {
        try {
            const user = JSON.parse(userStr);
            const rawRole = String(user.role || '').trim();
            const rawName = String(user.display_name || user.username || '').trim();

            if (rawRole.toLowerCase().includes('head')) {
                role = 'ACADEMIC HEAD';
            } else {
                role = 'ACADEMIC AIDE';
            }

            name = rawName || name;
        } catch (e) { }
    }

    const aside = document.querySelector('aside');
    if (aside) {
        const divs = aside.querySelectorAll('div');
        const userBlock = Array.from(divs).find(d => d.className && d.className.includes('bg-[#710000]'));
        if (userBlock) {
            const paragraphs = userBlock.querySelectorAll('p');
            if (paragraphs.length >= 2) {
                paragraphs[0].innerText = role;
                paragraphs[1].innerText = name;
            }
            userBlock.classList.add('hover:bg-[#5a0000]', 'cursor-pointer');
            const logoutLink = userBlock.querySelector('a[href="index.html"]');
            userBlock.onclick = (event) => {
                if (event.target.closest('a')) return;
                openAccountSettingsMenuModal();
            };
            if (logoutLink) {
                logoutLink.onclick = (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    logout();
                };
            }
        }
    }
    setPageAccessRestrictions();
}

function openAccountSettingsMenuModal() {
    const userStr = sessionStorage.getItem('loggedInUser');
    let username = 'aide_pq';
    let role = 'Academic Aide';
    let displayName = '';
    if (userStr) {
        try {
            const user = JSON.parse(userStr);
            username = user.username || username;
            role = user.role || role;
            displayName = user.display_name || '';
        } catch (e) { }
    }
    const isHead = role.toLowerCase().includes('head');

    const html = `
        <div class="space-y-2">
            <div class="p-3 bg-slate-100 rounded-xl mb-4">
                <p class="text-xs text-slate-500 uppercase font-semibold">Logged in as</p>
                <p class="text-sm font-bold text-slate-800">${escapeHtml(displayName || username)}</p>
                <p class="text-xs text-slate-500">${escapeHtml(role)}</p>
            </div>
            <button onclick="closeModal(); setTimeout(openChangeCredentialsModal, 150)" class="w-full text-left px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-sm font-medium text-slate-700 flex items-center gap-3 transition-all">
                <i data-lucide="key" class="w-4 h-4 text-slate-400"></i> Change Credentials
            </button>
            ${isHead ? `
            <button onclick="closeModal(); setTimeout(openUserManagementModal, 150)" class="w-full text-left px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-sm font-medium text-slate-700 flex items-center gap-3 transition-all">
                <i data-lucide="users" class="w-4 h-4 text-slate-400"></i> User Management
            </button>
            <button onclick="closeModal(); setTimeout(openSignatoryManagementModal, 150)" class="w-full text-left px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-sm font-medium text-slate-700 flex items-center gap-3 transition-all">
                <i data-lucide="pen-line" class="w-4 h-4 text-slate-400"></i> Signatory Names
            </button>
            <button onclick="closeModal(); setTimeout(openManageEmailsModal, 150)" class="w-full text-left px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-sm font-medium text-slate-700 flex items-center gap-3 transition-all">
                <i data-lucide="mail" class="w-4 h-4 text-slate-400"></i> Manage Emails
            </button>
            <button onclick="closeModal(); setTimeout(openManageForgotPasswordModal, 150)" class="w-full text-left px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-sm font-medium text-slate-700 flex items-center justify-between gap-3 transition-all">
                <span class="flex items-center gap-3">
                    <i data-lucide="shield-alert" class="w-4 h-4 text-slate-400"></i> Manage Forgot Password
                </span>
                <span id="settings-forgot-pw-badge" class="hidden px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200"></span>
            </button>
            <button onclick="closeModal(); setTimeout(openAuditTrailModal, 150)" class="w-full text-left px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-sm font-medium text-slate-700 flex items-center gap-3 transition-all">
                <i data-lucide="clipboard-list" class="w-4 h-4 text-slate-400"></i> Administrative Audit Trail
            </button>
            <button onclick="closeModal(); setTimeout(openDatabaseBackupModal, 150)" class="w-full text-left px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-sm font-medium text-slate-700 flex items-center gap-3 transition-all">
                <i data-lucide="database-backup" class="w-4 h-4 text-slate-400"></i> Database Backup &amp; Recovery
            </button>
            <button onclick="closeModal(); setTimeout(openSecurityOpsModal, 150)" class="w-full text-left px-4 py-3 rounded-xl bg-red-50/70 border border-red-200 hover:border-red-300 hover:bg-red-50 text-sm font-semibold text-red-900 flex items-center gap-3 transition-all">
                <i data-lucide="shield-alert" class="w-4 h-4 text-red-700"></i> Security Operations &amp; Incident Response
            </button>
            <label class="w-full px-4 py-3 rounded-xl bg-amber-50/70 border border-amber-200 flex items-center justify-between gap-3 cursor-pointer">
                <div class="flex items-start gap-3">
                    <i data-lucide="lock" class="w-4 h-4 text-amber-700 mt-0.5 flex-shrink-0"></i>
                    <div>
                        <p class="text-sm font-semibold text-amber-950">Lock Schedules for Academic Aides</p>
                        <p class="text-[11px] text-amber-800">Prevent unauthorized schedule edits or deletions by non-Head accounts.</p>
                    </div>
                </div>
                <input id="settings-schedule-lock-toggle" type="checkbox" ${String(window.systemSettings?.schedule_locked) === 'true' ? 'checked' : ''} onchange="toggleScheduleLockSetting(this.checked)" class="w-4 h-4 accent-[#7f0000] rounded cursor-pointer flex-shrink-0" />
            </label>
            ` : ''}
            <button onclick="closeModal(); setTimeout(openDataPrivacyNoticeModal, 150)" class="w-full text-left px-4 py-3 rounded-xl bg-emerald-50/60 border border-emerald-200 hover:border-emerald-300 hover:bg-emerald-50 text-sm font-medium text-emerald-900 flex items-center gap-3 transition-all">
                <i data-lucide="shield-check" class="w-4 h-4 text-emerald-700"></i> Data Privacy Policy (RA 10173)
            </button>
        </div>
    `;
    openModal({
        title: 'Account & System Settings',
        body: html,
        submitLabel: null
    });

    if (isHead) {
        apiFetch('/api/settings')
            .then(settings => {
                if (settings) {
                    window.systemSettings = { ...(window.systemSettings || {}), ...settings };
                    const lockToggle = document.getElementById('settings-schedule-lock-toggle');
                    if (lockToggle) lockToggle.checked = String(settings.schedule_locked) === 'true';
                }
            })
            .catch(() => { });
        apiFetch('/api/forgot-password-requests')
            .then(data => {
                const badge = document.getElementById('settings-forgot-pw-badge');
                const pendingCount = (data?.requests || []).filter(r => r.status === 'pending').length;
                if (badge && pendingCount > 0) {
                    badge.textContent = `${pendingCount} Pending`;
                    badge.classList.remove('hidden');
                }
            })
            .catch(() => { });
    }
}

function openChangeCredentialsModal() {
    const userStr = sessionStorage.getItem('loggedInUser');
    let currentUsername = 'aide_pq';
    if (userStr) {
        try { currentUsername = JSON.parse(userStr).username; } catch (e) { }
    }

    const body = `
        <div class="mb-4">
            <button type="button" onclick="closeModal(); setTimeout(openAccountSettingsMenuModal, 150)" class="flex items-center gap-2 text-sm text-slate-600 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-lg shadow-sm">
                <i data-lucide="arrow-left" class="w-4 h-4"></i> Return to Settings
            </button>
        </div>
        <div id="change-credentials-error" class="hidden mb-4 p-3 bg-red-50 text-red-800 border border-red-200 rounded-2xl text-xs"></div>
        <div class="space-y-4">
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">New Username</label>
                <input id="cred-new-username" type="text" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" value="${escapeHtml(currentUsername)}">
            </div>
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">Current Password</label>
                <input id="cred-current-password" type="password" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" placeholder="Enter current password to verify">
            </div>
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">New Password (Leave blank to keep current)</label>
                <input id="cred-new-password" type="password" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" placeholder="8+ chars, A-Z, a-z, 0-9 & symbol">
                <p class="text-[11px] text-slate-500 mt-1">${PASSWORD_POLICY_HINT}</p>
            </div>
        </div>
    `;

    openModal({
        title: 'Change Credentials',
        body: body,
        submitLabel: 'Save Changes',
        cancelLabel: 'Close',
        onSubmit: async () => {
            const newUsername = document.getElementById('cred-new-username').value.trim();
            const currentPassword = document.getElementById('cred-current-password').value;
            const newPassword = document.getElementById('cred-new-password').value;
            const errDiv = document.getElementById('change-credentials-error');

            if (!newUsername) {
                errDiv.textContent = 'Username cannot be empty.';
                errDiv.classList.remove('hidden');
                return;
            }
            if (!currentPassword) {
                errDiv.textContent = 'Current password is required to make changes.';
                errDiv.classList.remove('hidden');
                return;
            }
            if (newPassword && newPassword.trim() !== '') {
                const pwCheck = validatePassword(newPassword);
                if (!pwCheck.valid) {
                    errDiv.textContent = pwCheck.message;
                    errDiv.classList.remove('hidden');
                    return;
                }
            }

            try {
                await apiFetch('/api/users/me/credentials', {
                    method: 'PATCH',
                    body: JSON.stringify({
                        new_username: newUsername,
                        current_password: currentPassword,
                        new_password: newPassword || undefined
                    })
                });
                showBanner('Credentials updated successfully. Please log in again.', 'success');
                closeModal();
                setTimeout(() => { logout(); }, 1200);
            } catch (err) {
                errDiv.textContent = err.message || 'Failed to update credentials.';
                errDiv.classList.remove('hidden');
            }
        }
    });
}

function openUserManagementModal() {
    openModal({
        title: 'User Management',
        body: `
            <div id="user-management-container" class="p-4 bg-slate-50 border border-slate-200 rounded-xl">
                <div class="animate-pulse flex space-x-4">
                    <div class="flex-1 space-y-4 py-1">
                        <div class="h-2 bg-slate-200 rounded"></div>
                        <div class="space-y-3">
                            <div class="h-2 bg-slate-200 rounded"></div>
                            <div class="h-2 bg-slate-200 rounded"></div>
                        </div>
                    </div>
                </div>
            </div>
        `,
        submitLabel: null,
        cancelLabel: 'Close'
    });

    apiFetch('/api/users')
        .then(users => {
            const container = document.getElementById('user-management-container');
            if (!container) return;

            let html = `
                <div class="flex justify-between items-center mb-4">
                    <button onclick="closeModal(); setTimeout(openAccountSettingsMenuModal, 150)" class="flex items-center gap-2 text-sm text-slate-600 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-lg shadow-sm">
                        <i data-lucide="arrow-left" class="w-4 h-4"></i> Return to Settings
                    </button>
                </div>
                <div class="flex justify-between items-center mb-4">
                    <p class="text-sm text-slate-600">Manage system users, passwords, and roles.</p>
                    <button class="px-3 py-1.5 bg-[#7f0000] text-white text-xs font-semibold rounded-lg hover:bg-[#660000]" onclick="closeModal(); setTimeout(() => openUserFormModal(), 150)">Add User</button>
                </div>
                <div class="bg-white border border-slate-200 rounded-lg overflow-hidden">
                    <table class="w-full text-left text-sm text-slate-600">
                        <thead class="bg-slate-50 border-b border-slate-200 text-xs uppercase font-semibold text-slate-500">
                            <tr>
                                <th class="px-4 py-3">Username</th>
                                <th class="px-4 py-3">Role</th>
                                <th class="px-4 py-3">Name</th>
                                <th class="px-4 py-3 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
            `;

            users.forEach(u => {
                html += `
                    <tr class="hover:bg-slate-50">
                        <td class="px-4 py-3 font-medium text-slate-900">${escapeHtml(u.username)}</td>
                        <td class="px-4 py-3">
                            <span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${u.role === 'Academic Head' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}">
                                ${escapeHtml(u.role)}
                            </span>
                        </td>
                        <td class="px-4 py-3">${escapeHtml(u.display_name || '')}</td>
                        <td class="px-4 py-3 text-right">
                            <button class="text-indigo-600 hover:text-indigo-900 text-xs font-semibold mr-3" onclick="closeModal(); setTimeout(() => openUserFormModal('${escapeHtml(u.username)}', '${escapeHtml(u.role)}', '${escapeHtml(u.display_name || '')}'), 150)">Edit</button>
                            <button class="text-red-600 hover:text-red-900 text-xs font-semibold" onclick="deleteUser('${escapeHtml(u.username)}')">Delete</button>
                        </td>
                    </tr>
                `;
            });

            html += `
                        </tbody>
                    </table>
                </div>
            `;
            container.innerHTML = html;
            if (typeof lucide !== 'undefined') lucide.createIcons();
        })
        .catch(err => {
            const container = document.getElementById('user-management-container');
            if (container) container.innerHTML = `<p class="text-red-600 text-sm">Failed to load users: ${err.message}</p>`;
        });
}

function openUserFormModal(existingUsername = null, existingRole = 'Academic Aide', existingDisplayName = '') {
    const isEdit = !!existingUsername;
    const title = isEdit ? 'Edit User' : 'Add New User';

    const body = `
        <div class="mb-4">
            <button type="button" onclick="closeModal(); setTimeout(openUserManagementModal, 150)" class="flex items-center gap-2 text-sm text-slate-600 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-lg shadow-sm">
                <i data-lucide="arrow-left" class="w-4 h-4"></i> Back to Users
            </button>
        </div>
        <div id="user-form-error" class="hidden mb-4 p-3 bg-red-50 text-red-800 border border-red-200 rounded-2xl text-xs"></div>
        <div class="space-y-4">
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">Username (for login only)</label>
                <input id="user-form-username" type="text" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" value="${escapeHtml(existingUsername || '')}" ${isEdit ? 'disabled' : ''}>
            </div>
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">Display Name (shown in system)</label>
                <input id="user-form-display-name" type="text" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" value="${escapeHtml(existingDisplayName)}" placeholder="Full name shown after login">
            </div>
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">Role</label>
                <select id="user-form-role" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none">
                    <option value="Academic Aide" ${existingRole === 'Academic Aide' ? 'selected' : ''}>Academic Aide</option>
                    <option value="Academic Head" ${existingRole === 'Academic Head' ? 'selected' : ''}>Academic Head</option>
                </select>
            </div>
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">Recovery ID Number (Optional — auto-generated if blank)</label>
                <input id="user-form-id-number" type="text" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" placeholder="e.g. PUP-2026-001 (leave blank to auto-generate)">
            </div>
            <div>
                <label class="block text-xs font-semibold text-slate-500 uppercase mb-2">Password ${isEdit ? '(Leave blank to keep current)' : ''}</label>
                <input id="user-form-password" type="password" class="w-full rounded-2xl border border-slate-300 p-3 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" placeholder="${isEdit ? '8+ chars, A-Z, a-z, 0-9 & symbol' : '8+ chars, A-Z, a-z, 0-9 & symbol'}">
                <p class="text-[11px] text-slate-500 mt-1">${PASSWORD_POLICY_HINT}</p>
            </div>
        </div>
    `;

    openModal({
        title: title,
        body: body,
        submitLabel: 'Save User',
        cancelLabel: 'Close',
        onSubmit: async () => {
            const username = document.getElementById('user-form-username').value.trim();
            const role = document.getElementById('user-form-role').value;
            const displayName = document.getElementById('user-form-display-name').value.trim();
            const idNumber = document.getElementById('user-form-id-number')?.value.trim() || '';
            const password = document.getElementById('user-form-password').value;
            const errDiv = document.getElementById('user-form-error');

            if (!username) {
                errDiv.textContent = 'Username is required.';
                errDiv.classList.remove('hidden');
                return;
            }
            if (!isEdit && !password) {
                errDiv.textContent = 'Password is required for new users.';
                errDiv.classList.remove('hidden');
                return;
            }
            if (password && password.trim() !== '') {
                const pwCheck = validatePassword(password);
                if (!pwCheck.valid) {
                    errDiv.textContent = pwCheck.message;
                    errDiv.classList.remove('hidden');
                    return;
                }
            }

            try {
                const url = isEdit ? `/api/users/${encodeURIComponent(existingUsername)}` : '/api/users';
                const method = isEdit ? 'PATCH' : 'POST';
                const payload = { role, display_name: displayName };
                if (idNumber) payload.id_number = idNumber;
                if (password) payload.password = password;
                if (!isEdit) payload.username = username;

                const res = await apiFetch(url, { method, body: JSON.stringify(payload) });

                showBanner(
                    !isEdit && res?.id_number
                        ? `User created! Assigned Recovery ID: ${res.id_number}`
                        : `User ${isEdit ? 'updated' : 'created'} successfully`,
                    'success',
                    6000
                );
                closeModal();
                setTimeout(openUserManagementModal, 150);
            } catch (err) {
                errDiv.textContent = err.message || 'Failed to save user.';
                errDiv.classList.remove('hidden');
            }
        }
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

async function deleteUser(username) {
    if (!confirm(`Are you sure you want to delete the user "${username}"?`)) return;
    try {
        await apiFetch(`/api/users/${encodeURIComponent(username)}`, { method: 'DELETE' });
        showBanner('User deleted successfully', 'success');
        closeModal();
        setTimeout(openUserManagementModal, 150);
    } catch (err) {
        showBanner(err.message || 'Failed to delete user', 'error');
    }
}

function openSignatoryManagementModal() {
    openModal({
        title: 'Signatory Names Management',
        body: `
            <div id="signatory-management-container" class="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
                <div class="animate-pulse space-y-4">
                    <div class="h-10 bg-slate-200 rounded-lg"></div>
                    <div class="h-10 bg-slate-200 rounded-lg"></div>
                </div>
            </div>
        `,
        submitLabel: 'Save Changes',
        cancelLabel: 'Close',
        onSubmit: async () => {
            const prep = document.getElementById('sig-prepared-by').value;
            const noted = document.getElementById('sig-noted-by').value;
            try {
                await apiFetch('/api/settings', {
                    method: 'PATCH',
                    body: JSON.stringify({ signatory_prepared_by: prep, signatory_noted_by: noted })
                });
                window.systemSettings = { ...(window.systemSettings || {}), signatory_prepared_by: prep, signatory_noted_by: noted };
                localStorage.setItem('signatory_prepared_by', prep);
                localStorage.setItem('signatory_noted_by', noted);
                showBanner('Signatories updated successfully', 'success');
                closeModal();
            } catch (err) {
                showBanner(err.message, 'error');
            }
        }
    });

    apiFetch('/api/settings')
        .then(settings => {
            window.systemSettings = { ...(window.systemSettings || {}), ...settings };
            const container = document.getElementById('signatory-management-container');
            if (!container) return;

            const prep = settings.signatory_prepared_by || 'Jefferson F. Serrano';
            const noted = settings.signatory_noted_by || 'Prof. Jaime P. Gutierrez Jr.';
            localStorage.setItem('signatory_prepared_by', prep);
            localStorage.setItem('signatory_noted_by', noted);

            container.innerHTML = `
                <div class="mb-4">
                    <button type="button" onclick="closeModal(); setTimeout(openAccountSettingsMenuModal, 150)" class="flex items-center gap-2 text-sm text-slate-600 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-lg shadow-sm">
                        <i data-lucide="arrow-left" class="w-4 h-4"></i> Return to Settings
                    </button>
                </div>
                <p class="text-sm text-slate-600">Update the names used for signatures on exported documents.</p>
                <div>
                    <label class="block text-xs font-semibold text-slate-600 mb-1">Prepared By (Academic Head)</label>
                    <input id="sig-prepared-by" type="text" class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" value="${escapeHtml(prep)}">
                </div>
                <div>
                    <label class="block text-xs font-semibold text-slate-600 mb-1">Noted By (Campus Director)</label>
                    <input id="sig-noted-by" type="text" class="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" value="${escapeHtml(noted)}">
                </div>
            `;
            if (typeof lucide !== 'undefined') lucide.createIcons();
        })
        .catch(err => {
            const container = document.getElementById('signatory-management-container');
            if (container) container.innerHTML = `<p class="text-red-600 text-sm">Failed to load signatories: ${err.message}</p>`;
        });
}

// Real-Time Email Management Dashboard State
window._loadedEmails = window._loadedEmails || [];
window._emailStatusFilter = 'all';
window._emailSearchFilter = '';
window._emailPollInterval = null;

function formatEmailTimestamp(isoStr) {
    if (!isoStr) return 'N/A';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return 'N/A';
    const now = Date.now();
    const diffSec = Math.floor((now - d.getTime()) / 1000);
    if (diffSec < 45) return '<span class="text-emerald-600 font-bold animate-pulse">Just now</span>';
    if (diffSec < 3600) return `<span class="text-emerald-700 font-medium">${Math.floor(diffSec / 60)}m ago</span>`;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

function recordEmailDispatched(emailData) {
    if (!emailData) return;
    if (!Array.isArray(window._loadedEmails)) window._loadedEmails = [];
    const targetEmail = (emailData.recipient_email || emailData.recipient || '').trim();
    const newRecord = {
        id: emailData.id || `local-${Date.now()}`,
        recipient: targetEmail,
        recipient_email: targetEmail,
        recipient_name: (emailData.recipient_name || '').trim(),
        subject: emailData.subject || 'Official PUP Schedule/Workload',
        body: emailData.body || '',
        status: emailData.status || 'sent',
        sent_by: emailData.sent_by || (typeof getCurrentUserFromSession === 'function' ? (getCurrentUserFromSession()?.displayName || 'Academic Head') : 'Academic Head'),
        created_at: emailData.created_at || new Date().toISOString()
    };

    // Avoid duplicates if matching ID exists
    const existingIdx = window._loadedEmails.findIndex(e => String(e.id) === String(newRecord.id));
    if (existingIdx !== -1) {
        window._loadedEmails[existingIdx] = { ...window._loadedEmails[existingIdx], ...newRecord };
    } else {
        window._loadedEmails.unshift(newRecord);
    }

    // If modal is actively open, re-render immediately
    if (document.getElementById('email-table-tbody')) {
        renderEmailsTable();
    }
    const syncStatus = document.getElementById('manage-emails-sync-status');
    if (syncStatus) {
        syncStatus.textContent = 'Updated just now';
    }
}
window.recordEmailDispatched = recordEmailDispatched;

function filterEmailsList(query) {
    window._emailSearchFilter = (query || '').toLowerCase().trim();
    renderEmailsTable();
}
window.filterEmailsList = filterEmailsList;

function setEmailStatusFilter(status) {
    window._emailStatusFilter = status || 'all';
    document.querySelectorAll('[data-email-filter-btn]').forEach(btn => {
        const isCurrent = btn.dataset.emailFilterBtn === window._emailStatusFilter;
        btn.className = isCurrent
            ? 'px-3 py-1 rounded-lg text-xs font-bold bg-[#7f0000] text-white shadow-sm transition'
            : 'px-3 py-1 rounded-lg text-xs font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition';
    });
    renderEmailsTable();
}
window.setEmailStatusFilter = setEmailStatusFilter;

async function deleteEmailLog(emailId) {
    if (!confirm('Are you sure you want to remove this email log record?')) return;
    window._loadedEmails = (window._loadedEmails || []).filter(e => String(e.id) !== String(emailId));
    renderEmailsTable();
    try {
        await apiFetch(`/api/emails/${emailId}`, { method: 'DELETE' });
        showBanner('Email log record removed.', 'info');
    } catch (err) {
        console.warn('Failed to delete email record from server:', err);
    }
}
window.deleteEmailLog = deleteEmailLog;

function renderEmailsTable() {
    const tbody = document.getElementById('email-table-tbody');
    const countBadge = document.getElementById('email-total-count-badge');
    const emptyState = document.getElementById('email-table-empty');
    if (!tbody) return;

    const all = window._loadedEmails || [];
    if (countBadge) {
        countBadge.textContent = `${all.length} total`;
    }

    // Update filter counts
    const countAll = all.length;
    const countSent = all.filter(e => e.status === 'sent').length;
    const countLogged = all.filter(e => e.status === 'logged').length;
    const countFailed = all.filter(e => e.status === 'failed').length;

    const elCountAll = document.getElementById('count-filter-all');
    const elCountSent = document.getElementById('count-filter-sent');
    const elCountLogged = document.getElementById('count-filter-logged');
    const elCountFailed = document.getElementById('count-filter-failed');
    if (elCountAll) elCountAll.textContent = countAll;
    if (elCountSent) elCountSent.textContent = countSent;
    if (elCountLogged) elCountLogged.textContent = countLogged;
    if (elCountFailed) elCountFailed.textContent = countFailed;

    const filterStatus = window._emailStatusFilter || 'all';
    const searchQuery = window._emailSearchFilter || '';

    const filtered = all.filter(e => {
        if (filterStatus !== 'all' && (e.status || 'sent').toLowerCase() !== filterStatus.toLowerCase()) {
            return false;
        }
        if (searchQuery) {
            const recipient = (e.recipient_email || e.recipient || '').toLowerCase();
            const name = (e.recipient_name || '').toLowerCase();
            const subject = (e.subject || '').toLowerCase();
            if (!recipient.includes(searchQuery) && !name.includes(searchQuery) && !subject.includes(searchQuery)) {
                return false;
            }
        }
        return true;
    });

    if (filtered.length === 0) {
        tbody.innerHTML = '';
        if (emptyState) {
            emptyState.classList.remove('hidden');
            emptyState.innerHTML = all.length === 0
                ? '<div class="text-center py-10 text-slate-400 text-sm"><i data-lucide="mail-open" class="w-8 h-8 mx-auto mb-2 opacity-50"></i>No email dispatches recorded in the database yet.</div>'
                : '<div class="text-center py-10 text-slate-400 text-sm">No email records match your search/filter.</div>';
        }
        if (typeof lucide !== 'undefined') lucide.createIcons();
        return;
    }

    if (emptyState) emptyState.classList.add('hidden');

    tbody.innerHTML = filtered.map(e => {
        let statusBadge = '';
        const st = (e.status || 'sent').toLowerCase();
        if (st === 'sent') {
            statusBadge = '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200"><i data-lucide="check-circle" class="w-3 h-3"></i> Delivered</span>';
        } else if (st === 'failed') {
            statusBadge = '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-200"><i data-lucide="alert-circle" class="w-3 h-3"></i> Failed</span>';
        } else {
            statusBadge = '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-200"><i data-lucide="clock" class="w-3 h-3"></i> Logged</span>';
        }

        const dateHtml = formatEmailTimestamp(e.created_at);
        const recipientDisplay = e.recipient_name
            ? `<div class="font-semibold text-slate-800 text-xs">${escapeHtml(e.recipient_name)}</div><div class="text-[11px] text-slate-400 font-mono">${escapeHtml(e.recipient_email || e.recipient)}</div>`
            : `<div class="font-semibold text-slate-800 text-xs">${escapeHtml(e.recipient_email || e.recipient)}</div>`;

        return `
            <tr class="hover:bg-slate-50 transition border-b border-slate-100">
                <td class="px-4 py-3">${recipientDisplay}</td>
                <td class="px-4 py-3">
                    <div class="font-medium text-slate-800 text-xs max-w-xs truncate" title="${escapeHtml(e.subject)}">${escapeHtml(e.subject)}</div>
                </td>
                <td class="px-4 py-3">${statusBadge}</td>
                <td class="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">${dateHtml}</td>
                <td class="px-4 py-3 text-right">
                    <div class="flex items-center justify-end gap-1.5">
                        <button type="button" onclick="viewEmailDetails('${escapeHtml(String(e.id))}')" class="px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition">View</button>
                        <button type="button" onclick="deleteEmailLog('${escapeHtml(String(e.id))}')" class="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition" title="Delete log"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');

    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.renderEmailsTable = renderEmailsTable;

async function refreshManageEmails(silent = false) {
    const refreshIcon = document.getElementById('manage-emails-refresh-icon');
    const syncStatus = document.getElementById('manage-emails-sync-status');
    if (!silent && refreshIcon) {
        refreshIcon.classList.add('animate-spin');
    }
    if (syncStatus && !silent) {
        syncStatus.textContent = 'Syncing...';
    }

    try {
        const emails = await apiFetch('/api/emails');
        if (Array.isArray(emails)) {
            window._loadedEmails = emails;
            renderEmailsTable();
        }
        if (syncStatus) {
            const now = new Date();
            syncStatus.textContent = `Live (${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })})`;
        }
    } catch (err) {
        console.warn('Real-time email sync warning:', err);
        if (syncStatus) syncStatus.textContent = 'Sync offline';
    } finally {
        if (refreshIcon) {
            refreshIcon.classList.remove('animate-spin');
        }
    }
}
window.refreshManageEmails = refreshManageEmails;

function openManageEmailsModal() {
    if (window._emailPollInterval) {
        clearInterval(window._emailPollInterval);
        window._emailPollInterval = null;
    }

    window._emailStatusFilter = 'all';
    window._emailSearchFilter = '';

    openModal({
        title: 'Manage Automated Emails',
        body: `
            <div id="email-management-container" class="space-y-4">
                <!-- Header Toolbar: Return + Real-Time Sync Indicator + Refresh Button -->
                <div class="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <button type="button" onclick="closeModal(); setTimeout(openAccountSettingsMenuModal, 150)" class="flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-xl shadow-sm transition">
                        <i data-lucide="arrow-left" class="w-4 h-4"></i> Settings
                    </button>
                    <div class="flex items-center gap-2">
                        <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full shadow-sm">
                            <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                            <span id="manage-emails-sync-status">Real-Time Active</span>
                        </span>
                        <button type="button" id="manage-emails-refresh-btn" onclick="refreshManageEmails(false)" class="flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-950 bg-white hover:bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-xl shadow-sm transition" title="Force sync database now">
                            <i id="manage-emails-refresh-icon" data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                            <span>Refresh</span>
                        </button>
                    </div>
                </div>

                <!-- Search and Filters -->
                <div class="flex flex-col sm:flex-row gap-2">
                    <div class="relative flex-1">
                        <i data-lucide="search" class="w-4 h-4 absolute left-3 top-2.5 text-slate-400"></i>
                        <input id="manage-emails-search" type="text" placeholder="Search recipient, professor, or subject..." oninput="filterEmailsList(this.value)" class="w-full text-xs pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl outline-none focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] transition" />
                    </div>
                    <div class="flex items-center gap-1.5 overflow-x-auto pb-1">
                        <button type="button" data-email-filter-btn="all" onclick="setEmailStatusFilter('all')" class="px-3 py-1 rounded-lg text-xs font-bold bg-[#7f0000] text-white shadow-sm transition">
                            All (<span id="count-filter-all">0</span>)
                        </button>
                        <button type="button" data-email-filter-btn="sent" onclick="setEmailStatusFilter('sent')" class="px-3 py-1 rounded-lg text-xs font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition">
                            Delivered (<span id="count-filter-sent">0</span>)
                        </button>
                        <button type="button" data-email-filter-btn="logged" onclick="setEmailStatusFilter('logged')" class="px-3 py-1 rounded-lg text-xs font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition">
                            Logged (<span id="count-filter-logged">0</span>)
                        </button>
                        <button type="button" data-email-filter-btn="failed" onclick="setEmailStatusFilter('failed')" class="px-3 py-1 rounded-lg text-xs font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition">
                            Failed (<span id="count-filter-failed">0</span>)
                        </button>
                    </div>
                </div>

                <!-- Email List Table -->
                <div class="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                    <div class="max-h-96 overflow-y-auto">
                        <table class="w-full text-left text-sm text-slate-600">
                            <thead class="bg-slate-50 border-b border-slate-200 text-[11px] uppercase font-bold text-slate-500 sticky top-0 tracking-wider">
                                <tr>
                                    <th class="px-4 py-3">Recipient</th>
                                    <th class="px-4 py-3">Subject</th>
                                    <th class="px-4 py-3">Status</th>
                                    <th class="px-4 py-3">Timestamp</th>
                                    <th class="px-4 py-3 text-right">Action</th>
                                </tr>
                            </thead>
                            <tbody id="email-table-tbody" class="divide-y divide-slate-100">
                                <tr>
                                    <td colspan="5" class="py-8 text-center text-slate-400 text-xs">
                                        <div class="animate-pulse flex justify-center items-center gap-2">
                                            <div class="w-2 h-2 rounded-full bg-slate-300"></div>
                                            <div class="w-2 h-2 rounded-full bg-slate-400"></div>
                                            <div class="w-2 h-2 rounded-full bg-slate-300"></div>
                                            <span>Loading real-time emails...</span>
                                        </div>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                        <div id="email-table-empty" class="hidden"></div>
                    </div>
                </div>
            </div>
        `,
        submitLabel: null,
        cancelLabel: 'Close'
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();

    // Render immediately if we already have emails in memory
    if (window._loadedEmails && window._loadedEmails.length > 0) {
        renderEmailsTable();
    }

    // Immediately fetch latest from cloud backend
    refreshManageEmails(false);

    // Setup real-time polling interval (every 3.5s while modal is active)
    window._emailPollInterval = setInterval(() => {
        if (document.getElementById('email-table-tbody')) {
            refreshManageEmails(true);
        } else {
            clearInterval(window._emailPollInterval);
            window._emailPollInterval = null;
        }
    }, 3500);
}
window.openManageEmailsModal = openManageEmailsModal;

function viewEmailDetails(emailId) {
    const email = (window._loadedEmails || []).find(e => String(e.id) === String(emailId));
    if (!email) return;

    openModal({
        title: `Email: ${email.subject}`,
        submitLabel: null,
        cancelLabel: 'Back to Email List',
        onCancel: () => {
            closeModal();
            setTimeout(openManageEmailsModal, 150);
        },
        body: `
            <div class="space-y-4">
                <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                    <button type="button" onclick="closeModal(); setTimeout(openManageEmailsModal, 150);" class="flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200 border border-slate-300 px-3 py-1.5 rounded-xl shadow-sm transition">
                        <i data-lucide="arrow-left" class="w-4 h-4"></i>
                        <span>Return to Email List</span>
                    </button>
                    <span class="text-xs text-slate-400 font-mono">Record ID: #${email.id}</span>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-2xl border border-slate-200">
                    <div>
                        <span class="text-slate-500 font-semibold uppercase text-[10px] block">Recipient</span>
                        <span class="font-bold text-slate-800">${escapeHtml(email.recipient_email || email.recipient)}</span>
                        ${email.recipient_name ? `<span class="text-slate-500">(${escapeHtml(email.recipient_name)})</span>` : ''}
                    </div>
                    <div>
                        <span class="text-slate-500 font-semibold uppercase text-[10px] block">Delivery Status</span>
                        <span class="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold capitalize ${email.status === 'sent' ? 'bg-emerald-100 text-emerald-800' : email.status === 'failed' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}">${escapeHtml(email.status || 'sent')}</span>
                    </div>
                    <div>
                        <span class="text-slate-500 font-semibold uppercase text-[10px] block">Dispatched By</span>
                        <span class="text-slate-700 font-medium">${escapeHtml(email.sent_by || 'Academic Head')}</span>
                    </div>
                    <div>
                        <span class="text-slate-500 font-semibold uppercase text-[10px] block">Timestamp</span>
                        <span class="text-slate-700 font-medium">${email.created_at ? new Date(email.created_at).toLocaleString() : 'N/A'}</span>
                    </div>
                </div>

                <div>
                    <label class="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">Message Content</label>
                    <div class="border border-slate-200 rounded-2xl p-4 bg-white max-h-80 overflow-y-auto shadow-inner text-xs">
                        ${email.body || '<p class="text-slate-400 italic">No content body recorded.</p>'}
                    </div>
                </div>
            </div>
        `
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.viewEmailDetails = viewEmailDetails;

// ==========================================
// MANAGE FORGOT PASSWORD (ACADEMIC HEAD)
// ==========================================
window._forgotPasswordState = {
    tab: 'requests',
    requests: [],
    users: [],
    settings: {
        forgot_password_enabled: true,
        forgot_password_require_approval: false
    }
};
window._forgotPasswordPollInterval = null;

function setManageForgotPasswordTab(tab) {
    window._forgotPasswordState.tab = tab === 'accounts' ? 'accounts' : 'requests';
    document.querySelectorAll('[data-fp-tab-btn]').forEach(btn => {
        const active = btn.dataset.fpTabBtn === window._forgotPasswordState.tab;
        btn.className = active
            ? 'px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#7f0000] text-white shadow-sm transition flex items-center gap-1.5'
            : 'px-3.5 py-1.5 rounded-xl text-xs font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition flex items-center gap-1.5';
    });
    renderManageForgotPasswordContent();
}
window.setManageForgotPasswordTab = setManageForgotPasswordTab;

async function toggleForgotPasswordSetting(key, checked) {
    window._forgotPasswordState.settings[key] = Boolean(checked);
    try {
        await apiFetch('/api/settings', {
            method: 'PATCH',
            body: JSON.stringify({ [key]: String(Boolean(checked)) })
        });
        const label = key === 'forgot_password_enabled'
            ? (checked ? 'Forgot Password self-service enabled on Login page.' : 'Forgot Password self-service disabled on Login page.')
            : (checked ? 'Forgot Password requests now require Academic Head approval.' : 'Forgot Password now resets immediately after ID Number verification.');
        showBanner(label, 'success');
    } catch (err) {
        showBanner(err.message || 'Failed to save Forgot Password policy.', 'error');
        refreshManageForgotPassword(false);
    }
}
window.toggleForgotPasswordSetting = toggleForgotPasswordSetting;

async function approveForgotPasswordReq(requestId) {
    if (!confirm('Approve this password reset request? The user will immediately be able to log in with their new password.')) return;
    try {
        const res = await apiFetch(`/api/forgot-password-requests/${encodeURIComponent(requestId)}/approve`, {
            method: 'POST'
        });
        showBanner(res?.message || 'Password reset request approved.', 'success');
        await refreshManageForgotPassword(false);
    } catch (err) {
        showBanner(err.message || 'Failed to approve password reset request.', 'error');
    }
}
window.approveForgotPasswordReq = approveForgotPasswordReq;

async function rejectForgotPasswordReq(requestId) {
    if (!confirm('Reject this password reset request? The user password will remain unchanged.')) return;
    try {
        const res = await apiFetch(`/api/forgot-password-requests/${encodeURIComponent(requestId)}/reject`, {
            method: 'POST'
        });
        showBanner(res?.message || 'Password reset request rejected.', 'info');
        await refreshManageForgotPassword(false);
    } catch (err) {
        showBanner(err.message || 'Failed to reject password reset request.', 'error');
    }
}
window.rejectForgotPasswordReq = rejectForgotPasswordReq;

async function deleteForgotPasswordReq(requestId) {
    if (!confirm('Remove this password reset log entry?')) return;
    window._forgotPasswordState.requests = (window._forgotPasswordState.requests || []).filter(r => String(r.id) !== String(requestId));
    renderManageForgotPasswordContent();
    try {
        await apiFetch(`/api/forgot-password-requests/${encodeURIComponent(requestId)}`, {
            method: 'DELETE'
        });
        showBanner('Password reset log removed.', 'info');
    } catch (err) {
        console.warn('Delete forgot password log warning:', err);
    }
}
window.deleteForgotPasswordReq = deleteForgotPasswordReq;

function openForgotPasswordUserRecoveryModal(username) {
    const user = (window._forgotPasswordState.users || []).find(u => u.username === username);
    if (!user) return;

    openModal({
        title: `Account Recovery & Reset: ${user.username}`,
        submitLabel: 'Save Recovery Changes',
        cancelLabel: 'Back',
        body: `
            <div class="space-y-4">
                <div class="mb-2">
                    <button type="button" onclick="closeModal(); setTimeout(openManageForgotPasswordModal, 150)" class="flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-xl shadow-sm">
                        <i data-lucide="arrow-left" class="w-4 h-4"></i> Return to Manage Forgot Password
                    </button>
                </div>
                <div id="fp-admin-reset-error" class="hidden rounded-2xl border border-red-200 bg-red-50 p-3 text-xs text-red-700"></div>
                <div class="p-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs text-slate-600">
                    Update the verification details used by <strong>Forgot Password</strong> on the login screen, or directly assign a new password for <strong>${escapeHtml(user.username)}</strong>.
                </div>
                <div>
                    <label class="block text-xs font-semibold text-slate-500 uppercase mb-1.5">Username</label>
                    <input type="text" value="${escapeHtml(user.username)}" disabled class="w-full rounded-2xl border border-slate-200 bg-slate-100 px-3.5 py-2.5 text-sm text-slate-500" />
                </div>
                <div>
                    <label class="block text-xs font-semibold text-slate-500 uppercase mb-1.5">Full Name (Used for Forgot Password Verification)</label>
                    <input id="fp-admin-display-name" type="text" value="${escapeHtml(user.display_name || '')}" placeholder="e.g. Juan Dela Cruz" class="w-full rounded-2xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" />
                </div>
                <div>
                    <label class="block text-xs font-semibold text-slate-500 uppercase mb-1.5">Recovery ID Number (Used for Forgot Password Verification)</label>
                    <input id="fp-admin-id-number" type="text" value="${escapeHtml(user.id_number || '')}" placeholder="e.g. 2025-0001" class="w-full rounded-2xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" />
                </div>
                <div class="border-t border-slate-200 pt-3">
                    <label class="block text-xs font-semibold text-slate-500 uppercase mb-1.5">Direct Password Reset (Optional — Strong Password Policy)</label>
                    <input id="fp-admin-new-password" type="password" autocomplete="new-password" placeholder="Leave blank to keep current password" class="w-full rounded-2xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" />
                    <p class="text-[11px] text-slate-500 mt-1">${PASSWORD_POLICY_HINT}</p>
                </div>
                <div>
                    <label class="block text-xs font-semibold text-slate-500 uppercase mb-1.5">Confirm New Password</label>
                    <input id="fp-admin-confirm-password" type="password" autocomplete="new-password" placeholder="Repeat new password" class="w-full rounded-2xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[#7f0000] focus:ring-1 focus:ring-[#7f0000] outline-none" />
                </div>
            </div>
        `,
        onSubmit: async () => {
            const display_name = document.getElementById('fp-admin-display-name')?.value.trim() || '';
            const id_number = document.getElementById('fp-admin-id-number')?.value.trim() || '';
            const newPassword = document.getElementById('fp-admin-new-password')?.value || '';
            const confirmPassword = document.getElementById('fp-admin-confirm-password')?.value || '';
            const errDiv = document.getElementById('fp-admin-reset-error');
            if (errDiv) errDiv.classList.add('hidden');

            if (newPassword) {
                const pwCheck = validatePassword(newPassword);
                if (!pwCheck.valid) {
                    if (errDiv) {
                        errDiv.textContent = pwCheck.message;
                        errDiv.classList.remove('hidden');
                    }
                    return;
                }
                if (newPassword !== confirmPassword) {
                    if (errDiv) {
                        errDiv.textContent = 'Password confirmation does not match.';
                        errDiv.classList.remove('hidden');
                    }
                    return;
                }
            }

            try {
                const payload = { username: user.username, display_name, id_number };
                if (newPassword) payload.newPassword = newPassword;

                const res = await apiFetch('/api/forgot-password-reset-user', {
                    method: 'POST',
                    body: JSON.stringify(payload)
                });
                showBanner(res?.message || `Updated recovery settings for ${user.username}.`, 'success');
                closeModal();
                setTimeout(() => {
                    window._forgotPasswordState.tab = 'accounts';
                    openManageForgotPasswordModal();
                }, 150);
            } catch (err) {
                if (errDiv) {
                    errDiv.textContent = err.message || 'Failed to update account recovery details.';
                    errDiv.classList.remove('hidden');
                }
            }
        }
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.openForgotPasswordUserRecoveryModal = openForgotPasswordUserRecoveryModal;

function renderManageForgotPasswordContent() {
    const contentEl = document.getElementById('manage-fp-content');
    const pendingBadge = document.getElementById('manage-fp-pending-count');
    const enabledToggle = document.getElementById('fp-toggle-enabled');
    const approvalToggle = document.getElementById('fp-toggle-approval');

    const { tab, requests, users, settings } = window._forgotPasswordState;

    if (enabledToggle) enabledToggle.checked = Boolean(settings.forgot_password_enabled);
    if (approvalToggle) approvalToggle.checked = Boolean(settings.forgot_password_require_approval);

    const pendingCount = (requests || []).filter(r => r.status === 'pending').length;
    if (pendingBadge) {
        pendingBadge.textContent = String(pendingCount);
        pendingBadge.classList.toggle('hidden', pendingCount === 0);
    }

    if (!contentEl) return;

    if (tab === 'accounts') {
        if (!users || users.length === 0) {
            contentEl.innerHTML = '<div class="text-center py-8 text-slate-400 text-xs">No user accounts found.</div>';
            return;
        }
        contentEl.innerHTML = `
            <div class="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <div class="max-h-80 overflow-y-auto">
                    <table class="w-full text-left text-xs text-slate-600">
                        <thead class="bg-slate-50 border-b border-slate-200 text-[11px] uppercase font-bold text-slate-500 sticky top-0">
                            <tr>
                                <th class="px-4 py-3">Account</th>
                                <th class="px-4 py-3">Full Name</th>
                                <th class="px-4 py-3">Recovery ID No.</th>
                                <th class="px-4 py-3 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            ${users.map(u => `
                                <tr class="hover:bg-slate-50 transition">
                                    <td class="px-4 py-3">
                                        <div class="font-bold text-slate-800">${escapeHtml(u.username)}</div>
                                        <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold mt-0.5 ${u.role === 'Academic Head' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}">${escapeHtml(u.role || 'Academic Aide')}</span>
                                    </td>
                                    <td class="px-4 py-3 font-medium text-slate-700">${escapeHtml(u.display_name || '—')}</td>
                                    <td class="px-4 py-3">
                                        ${u.id_number
                ? `<span class="font-mono text-slate-700 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">${escapeHtml(u.id_number)}</span>`
                : '<span class="text-amber-600 italic">Not set</span>'}
                                    </td>
                                    <td class="px-4 py-3 text-right">
                                        <button type="button" data-fp-manage-user="${escapeHtml(u.username)}" class="px-2.5 py-1.5 rounded-lg bg-[#7f0000] hover:bg-[#660000] text-white text-[11px] font-semibold transition">
                                            Recovery / Reset
                                        </button>
                                    </td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
        contentEl.querySelectorAll('[data-fp-manage-user]').forEach(btn => {
            btn.addEventListener('click', () => openForgotPasswordUserRecoveryModal(btn.getAttribute('data-fp-manage-user')));
        });
    } else {
        if (!requests || requests.length === 0) {
            contentEl.innerHTML = `
                <div class="bg-white border border-slate-200 rounded-2xl p-8 text-center text-slate-400 text-xs">
                    <i data-lucide="shield-check" class="w-8 h-8 mx-auto mb-2 opacity-50"></i>
                    <p class="font-semibold text-slate-500">No password reset requests or logs yet.</p>
                    <p class="mt-1">Forgot Password requests and resets will appear here in real time.</p>
                </div>
            `;
            if (typeof lucide !== 'undefined') lucide.createIcons();
            return;
        }

        contentEl.innerHTML = `
            <div class="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <div class="max-h-80 overflow-y-auto">
                    <table class="w-full text-left text-xs text-slate-600">
                        <thead class="bg-slate-50 border-b border-slate-200 text-[11px] uppercase font-bold text-slate-500 sticky top-0">
                            <tr>
                                <th class="px-4 py-3">User</th>
                                <th class="px-4 py-3">ID Number</th>
                                <th class="px-4 py-3">Status</th>
                                <th class="px-4 py-3">Date / Time</th>
                                <th class="px-4 py-3 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100">
                            ${requests.map(r => {
            let badge = '';
            if (r.status === 'pending') {
                badge = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">Pending</span>';
            } else if (r.status === 'approved' || r.status === 'completed') {
                badge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">${r.status === 'approved' ? 'Approved' : 'Reset'}</span>`;
            } else if (r.status === 'admin_reset') {
                badge = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800 border border-blue-200">Admin Reset</span>';
            } else {
                badge = '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-200">Rejected</span>';
            }

            const actionsHtml = r.status === 'pending'
                ? `
                                        <div class="flex items-center justify-end gap-1.5">
                                            <button type="button" data-fp-approve="${escapeHtml(String(r.id))}" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold transition">Approve</button>
                                            <button type="button" data-fp-reject="${escapeHtml(String(r.id))}" class="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition">Reject</button>
                                        </div>
                                    `
                : `
                                        <button type="button" data-fp-delete="${escapeHtml(String(r.id))}" class="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition" title="Remove log">
                                            <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                                        </button>
                                    `;

            return `
                                    <tr class="hover:bg-slate-50 transition">
                                        <td class="px-4 py-3">
                                            <div class="font-bold text-slate-800">${escapeHtml(r.username || '')}</div>
                                            <div class="text-[11px] text-slate-400">${escapeHtml(r.display_name || '')}</div>
                                        </td>
                                        <td class="px-4 py-3 font-mono text-slate-600">${escapeHtml(r.id_number || '—')}</td>
                                        <td class="px-4 py-3">
                                            ${badge}
                                            ${r.reviewed_by ? `<div class="text-[10px] text-slate-400 mt-0.5">by ${escapeHtml(r.reviewed_by)}</div>` : ''}
                                        </td>
                                        <td class="px-4 py-3 text-slate-500 whitespace-nowrap">${formatEmailTimestamp(r.created_at)}</td>
                                        <td class="px-4 py-3 text-right">${actionsHtml}</td>
                                    </tr>
                                `;
        }).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;

        contentEl.querySelectorAll('[data-fp-approve]').forEach(btn => {
            btn.addEventListener('click', () => approveForgotPasswordReq(btn.getAttribute('data-fp-approve')));
        });
        contentEl.querySelectorAll('[data-fp-reject]').forEach(btn => {
            btn.addEventListener('click', () => rejectForgotPasswordReq(btn.getAttribute('data-fp-reject')));
        });
        contentEl.querySelectorAll('[data-fp-delete]').forEach(btn => {
            btn.addEventListener('click', () => deleteForgotPasswordReq(btn.getAttribute('data-fp-delete')));
        });
    }

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

async function refreshManageForgotPassword(silent = false) {
    const refreshIcon = document.getElementById('manage-fp-refresh-icon');
    const syncStatus = document.getElementById('manage-fp-sync-status');
    if (!silent && refreshIcon) refreshIcon.classList.add('animate-spin');
    if (!silent && syncStatus) syncStatus.textContent = 'Syncing...';

    try {
        const data = await apiFetch('/api/forgot-password-requests');
        if (data) {
            window._forgotPasswordState.requests = Array.isArray(data.requests) ? data.requests : [];
            window._forgotPasswordState.users = Array.isArray(data.users) ? data.users : [];
            if (data.settings) {
                window._forgotPasswordState.settings = {
                    forgot_password_enabled: data.settings.forgot_password_enabled !== false,
                    forgot_password_require_approval: Boolean(data.settings.forgot_password_require_approval)
                };
            }
            renderManageForgotPasswordContent();
        }
        if (syncStatus) {
            const now = new Date();
            syncStatus.textContent = `Live (${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })})`;
        }
    } catch (err) {
        console.warn('Manage Forgot Password sync warning:', err);
        if (syncStatus) syncStatus.textContent = 'Sync offline';
    } finally {
        if (refreshIcon) refreshIcon.classList.remove('animate-spin');
    }
}
window.refreshManageForgotPassword = refreshManageForgotPassword;

function openManageForgotPasswordModal() {
    if (window._forgotPasswordPollInterval) {
        clearInterval(window._forgotPasswordPollInterval);
        window._forgotPasswordPollInterval = null;
    }
    if (window._auditTrailPollInterval) {
        clearInterval(window._auditTrailPollInterval);
        window._auditTrailPollInterval = null;
    }

    const activeTab = window._forgotPasswordState.tab || 'requests';

    openModal({
        title: 'Manage Forgot Password',
        body: `
            <div id="manage-forgot-password-container" class="space-y-4">
                <!-- Header Toolbar -->
                <div class="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <button type="button" onclick="closeModal(); setTimeout(openAccountSettingsMenuModal, 150)" class="flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-xl shadow-sm transition">
                        <i data-lucide="arrow-left" class="w-4 h-4"></i> Return to Settings
                    </button>
                    <div class="flex items-center gap-2">
                        <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full shadow-sm">
                            <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                            <span id="manage-fp-sync-status">Real-Time Active</span>
                        </span>
                        <button type="button" onclick="refreshManageForgotPassword(false)" class="flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-950 bg-white hover:bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-xl shadow-sm transition">
                            <i id="manage-fp-refresh-icon" data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                            <span>Refresh</span>
                        </button>
                    </div>
                </div>

                <!-- Policy Controls -->
                <div class="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                    <p class="text-[11px] font-bold uppercase tracking-wider text-slate-500">Forgot Password Policy</p>
                    <label class="flex items-center justify-between gap-3 cursor-pointer bg-white px-3 py-2.5 rounded-xl border border-slate-200">
                        <div>
                            <p class="text-xs font-semibold text-slate-800">Allow Forgot Password on Login Page</p>
                            <p class="text-[11px] text-slate-500">When disabled, users must contact the Academic Head to reset passwords.</p>
                        </div>
                        <input id="fp-toggle-enabled" type="checkbox" checked onchange="toggleForgotPasswordSetting('forgot_password_enabled', this.checked)" class="w-4 h-4 accent-[#7f0000] rounded cursor-pointer" />
                    </label>
                    <label class="flex items-center justify-between gap-3 cursor-pointer bg-white px-3 py-2.5 rounded-xl border border-slate-200">
                        <div>
                            <p class="text-xs font-semibold text-slate-800">Require Academic Head Approval</p>
                            <p class="text-[11px] text-slate-500">Queue Forgot Password requests below for your approval before applying new passwords.</p>
                        </div>
                        <input id="fp-toggle-approval" type="checkbox" onchange="toggleForgotPasswordSetting('forgot_password_require_approval', this.checked)" class="w-4 h-4 accent-[#7f0000] rounded cursor-pointer" />
                    </label>
                </div>

                <!-- Tabs -->
                <div class="flex items-center gap-2">
                    <button type="button" data-fp-tab-btn="requests" onclick="setManageForgotPasswordTab('requests')" class="${activeTab === 'requests' ? 'px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#7f0000] text-white shadow-sm transition flex items-center gap-1.5' : 'px-3.5 py-1.5 rounded-xl text-xs font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition flex items-center gap-1.5'}">
                        <span>Reset Requests & Logs</span>
                        <span id="manage-fp-pending-count" class="hidden px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-300 text-slate-900">0</span>
                    </button>
                    <button type="button" data-fp-tab-btn="accounts" onclick="setManageForgotPasswordTab('accounts')" class="${activeTab === 'accounts' ? 'px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#7f0000] text-white shadow-sm transition flex items-center gap-1.5' : 'px-3.5 py-1.5 rounded-xl text-xs font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition flex items-center gap-1.5'}">
                        <span>Account Recovery & Quick Reset</span>
                    </button>
                </div>

                <!-- Dynamic Content Area -->
                <div id="manage-fp-content">
                    <div class="py-8 text-center text-slate-400 text-xs animate-pulse">Loading forgot password records...</div>
                </div>
            </div>
        `,
        submitLabel: null,
        cancelLabel: 'Close'
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
    refreshManageForgotPassword(false);

    window._forgotPasswordPollInterval = setInterval(() => {
        if (document.getElementById('manage-fp-content')) {
            refreshManageForgotPassword(true);
        } else {
            clearInterval(window._forgotPasswordPollInterval);
            window._forgotPasswordPollInterval = null;
        }
    }, 4000);
}
window.openManageForgotPasswordModal = openManageForgotPasswordModal;

function openEmailWorkloadModal() {
    const profName = document.getElementById('view-faculty-select')?.value;
    if (!profName) {
        return showBanner('Please select a professor first.', 'error');
    }
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || 'Academic Year';
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const semesterLabel = semester === '1' ? '1st Semester' : semester === '2' ? '2nd Semester' : semester === '3' ? 'Summer Term' : 'All Semesters';
    const programFilter = document.getElementById('workload-program-filter')?.value || 'All';
    const loads = State.db.loads.filter(l => l.prof === profName && l.sy === sy && (programFilter === 'All' || l.program === programFilter) && (semester === 'All' || String(l.semester) === String(semester)));

    if (!loads.length) {
        return showBanner(`No workload records found for ${profName} in this term.`, 'error');
    }

    const faculty = facultyRegistry.find(f => f.name === profName);
    const facultyEmail = faculty?.email || '';
    const totalUnits = loads.reduce((sum, l) => sum + (Number(l.units) || 0), 0);

    loads.sort((a, b) => {
        const dayOrder = Days.indexOf(a.day) - Days.indexOf(b.day);
        if (dayOrder !== 0) return dayOrder;
        return parseTimeStr(a.time.split(' - ')[0]) - parseTimeStr(b.time.split(' - ')[0]);
    });

    const subjectRowsHtml = loads.map(l => `
        <tr class="border-b border-slate-100 text-xs hover:bg-slate-50">
            <td class="p-2 font-medium text-slate-800">${escapeHtml(l.sub)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.sec)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(formatBuildingRoom(l))}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.component_type || 'Lec')}</td>
            <td class="p-2 font-bold text-slate-800">${Number(l.units) || 0}u</td>
        </tr>
    `).join('');

    const defaultSubject = `[PUP-PQ] Official Teaching Workload - ${profName} (AY ${sy}, ${semesterLabel})`;

    // Helper to generate formatted plain-text workload message for email clients
    const buildPlainTextBody = (customNotes = '') => {
        const scheduleLines = loads.map((l, i) =>
            `  ${i + 1}. ${l.sub}\n     Section: ${l.sec} | Schedule: ${l.day} ${l.time}\n     Room: ${formatBuildingRoom(l)} | Type: ${l.component_type || 'Lec'} | Units: ${Number(l.units) || 0}u`
        ).join('\n\n');

        return `Dear Prof. ${profName},

Here is your official teaching workload schedule for AY ${sy}, ${semesterLabel}:

=======================================================
TEACHING WORKLOAD ASSIGNMENT
=======================================================
Faculty: ${profName}
Academic Term: AY ${sy}, ${semesterLabel}
Total Classes: ${loads.length}
Total Cumulative Units: ${totalUnits} Units
=======================================================

CLASS SCHEDULE:
${scheduleLines}

=======================================================
Total Units: ${totalUnits} Units
=======================================================
${customNotes ? `\nAdditional Notes:\n${customNotes}\n` : ''}
Please review your schedule. If you have any inquiries or adjustments, please coordinate with the Academic Head office.

Warm regards,
Academic Administration
Polytechnic University of the Philippines - Parañaque City Campus`;
    };

    // Helper to generate rich HTML body for direct SMTP and system logging
    const buildHtmlBody = (customNotes = '') => `
        <div style="font-family: Arial, sans-serif; color: #333; max-width: 650px; line-height: 1.5; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #7f0000; color: #ffffff; padding: 18px 24px;">
                <h2 style="margin: 0; font-size: 18px; font-weight: bold; letter-spacing: 0.5px;">Polytechnic University of the Philippines</h2>
                <p style="margin: 4px 0 0 0; font-size: 13px; opacity: 0.9;">Parañaque City Campus &bull; Official Teaching Workload Assignment</p>
            </div>
            <div style="padding: 24px;">
                <p style="margin-top: 0;">Dear <strong>${escapeHtml(profName)}</strong>,</p>
                <p>Below is your official teaching workload assignment for <strong>AY ${escapeHtml(sy)}, ${escapeHtml(semesterLabel)}</strong>:</p>
                
                <table style="width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 12px;">
                    <thead>
                        <tr style="background-color: #f1f5f9; text-align: left; color: #475569;">
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Subject</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Section</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Day & Time</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Room</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Type</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center;">Units</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${loads.map(l => `
                            <tr>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: 600; color: #1e293b;">${escapeHtml(l.sub)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.sec)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(formatBuildingRoom(l))}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.component_type || 'Lec')}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: bold; color: #1e293b;">${Number(l.units) || 0}</td>
                            </tr>
                        `).join('')}
                        <tr style="background-color: #f8fafc; font-weight: bold;">
                            <td colspan="5" style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: right; color: #1e293b;">Total Cumulative Units:</td>
                            <td style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center; color: #7f0000; font-size: 13px;">${totalUnits} Units</td>
                        </tr>
                    </tbody>
                </table>
                
                ${customNotes ? `
                    <div style="background-color: #fef2f2; border-left: 4px solid #7f0000; padding: 12px 14px; margin: 18px 0; font-size: 13px; color: #991b1b; border-radius: 4px;">
                        <strong>Important Note:</strong> ${escapeHtml(customNotes)}
                    </div>
                ` : ''}

                <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin-top: 24px;">
                    Please review your schedule and confirm your availability. If adjustments are needed, kindly contact the Academic Head office.<br/><br/>
                    <em>Polytechnic University of the Philippines &bull; Parañaque City Campus</em>
                </p>
            </div>
        </div>
    `;

    // Global 1-click dispatcher accessible from modal buttons
    window.dispatchWorkload1Click = async (service) => {
        const recipientEmail = document.getElementById('email-workload-recipient')?.value.trim();
        const subject = document.getElementById('email-workload-subject')?.value.trim();
        const notes = document.getElementById('email-workload-notes')?.value.trim() || '';

        if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
            return showBanner('Please provide a valid recipient email address.', 'error');
        }
        if (!subject) {
            return showBanner('Please provide an email subject line.', 'error');
        }

        // Auto-persist email to faculty profile if updated
        if (faculty && faculty.email !== recipientEmail) {
            faculty.email = recipientEmail;
            if (typeof updateFacultyAPI === 'function') {
                updateFacultyAPI(faculty).catch(() => { });
            }
        }

        const plainBody = buildPlainTextBody(notes);
        const htmlBody = buildHtmlBody(notes);

        // Always log dispatch into Manage Emails database
        try {
            const emailRes = await apiFetch('/api/emails', {
                method: 'POST',
                body: JSON.stringify({
                    recipient: recipientEmail,
                    recipient_email: recipientEmail,
                    recipient_name: profName,
                    subject: subject,
                    body: htmlBody,
                    status: 'sent'
                })
            });
            if (typeof recordEmailDispatched === 'function') {
                recordEmailDispatched(emailRes?.email || {
                    id: emailRes?.id || Date.now(),
                    recipient: recipientEmail,
                    recipient_email: recipientEmail,
                    recipient_name: profName,
                    subject: subject,
                    body: htmlBody,
                    status: 'sent',
                    created_at: new Date().toISOString()
                });
            }
        } catch (e) {
            console.warn('Logging dispatch to backend returned:', e);
            if (typeof recordEmailDispatched === 'function') {
                recordEmailDispatched({
                    id: Date.now(),
                    recipient: recipientEmail,
                    recipient_email: recipientEmail,
                    recipient_name: profName,
                    subject: subject,
                    body: htmlBody,
                    status: 'sent',
                    created_at: new Date().toISOString()
                });
            }
        }

        if (service === 'outlook') {
            // Official PUP Webmail is Microsoft 365 Outlook
            const outlookUrl = `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(recipientEmail)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            window.open(outlookUrl, '_blank');
            closeModal();
            showBanner(`Opened 1-Click PUP Outlook Webmail & logged to Manage Emails!`, 'success');
        } else if (service === 'gmail') {
            const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipientEmail)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            window.open(gmailUrl, '_blank');
            closeModal();
            showBanner(`Opened 1-Click Gmail & logged to Manage Emails!`, 'success');
        } else if (service === 'mailto') {
            const mailtoUrl = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            const mailLink = document.createElement('a');
            mailLink.href = mailtoUrl;
            mailLink.click();
            closeModal();
            showBanner(`Opened default mail client & logged to Manage Emails!`, 'info');
        }
    };

    window.setEmailDomainShortcut = (domain) => {
        const input = document.getElementById('email-workload-recipient');
        if (!input) return;
        let val = input.value.trim();
        if (!val) {
            const cleanName = profName.toLowerCase().replace(/[^a-z0-9]/g, '.').replace(/\.+/g, '.').replace(/^\.|\.$/g, '');
            input.value = `${cleanName}@${domain}`;
        } else if (val.includes('@')) {
            const userPart = val.split('@')[0];
            input.value = `${userPart}@${domain}`;
        } else {
            input.value = `${val}@${domain}`;
        }
        input.focus();
    };

    openModal({
        title: 'Email Workload Assignment',
        submitLabel: 'Send via System (Direct SMTP)',
        body: `
            <div class="space-y-4">
                <div class="p-3 bg-blue-50 border border-blue-200 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div class="flex items-start gap-2.5">
                        <div class="text-blue-600 mt-0.5"><i data-lucide="mail" class="w-5 h-5"></i></div>
                        <div class="text-xs text-blue-900 leading-relaxed">
                            Send official teaching workload schedule to <strong>${escapeHtml(profName)}</strong>. Every dispatch is permanently logged under <strong>Academic Head &gt; Manage Emails</strong>.
                        </div>
                    </div>
                    <button type="button" onclick="closeModal(); setTimeout(openEmailAllFacultyWorkloadsModal, 150);" class="flex-shrink-0 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-sm" title="Email all faculty who have email addresses in their profile">
                        <i data-lucide="send" class="w-3.5 h-3.5"></i>
                        <span>Email All Faculty</span>
                    </button>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Faculty Name</label>
                        <input type="text" id="email-workload-faculty" value="${escapeHtml(profName)}" readonly class="w-full rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 outline-none" />
                    </div>
                    <div>
                        <div class="flex items-center justify-between mb-1">
                            <label class="text-xs font-bold text-slate-600 uppercase">Recipient Email <span class="text-red-500">*</span></label>
                            <div class="flex items-center gap-1">
                                <button type="button" onclick="setEmailDomainShortcut('pup.edu.ph')" class="text-[10px] bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold px-1.5 py-0.5 rounded border border-amber-200" title="Switch domain to official PUP Outlook">@pup.edu.ph</button>
                                <button type="button" onclick="setEmailDomainShortcut('gmail.com')" class="text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-1.5 py-0.5 rounded border border-slate-300" title="Switch domain to Gmail">@gmail.com</button>
                            </div>
                        </div>
                        <input type="email" id="email-workload-recipient" value="${escapeHtml(facultyEmail)}" placeholder="e.g. professor@pup.edu.ph" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" required />
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Subject</label>
                    <input type="text" id="email-workload-subject" value="${escapeHtml(defaultSubject)}" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" />
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Workload Schedule Preview (${loads.length} classes &middot; ${totalUnits} units)</label>
                    <div class="border border-slate-200 rounded-xl overflow-hidden max-h-40 overflow-y-auto">
                        <table class="w-full text-left">
                            <thead class="bg-slate-100 text-[10px] uppercase font-bold text-slate-500 border-b border-slate-200">
                                <tr>
                                    <th class="p-2">Subject</th>
                                    <th class="p-2">Section</th>
                                    <th class="p-2">Schedule</th>
                                    <th class="p-2">Room</th>
                                    <th class="p-2">Type</th>
                                    <th class="p-2">Units</th>
                                </tr>
                            </thead>
                            <tbody>${subjectRowsHtml}</tbody>
                        </table>
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Additional Notes / Instructions (Optional)</label>
                    <textarea id="email-workload-notes" rows="2" placeholder="e.g. Please confirm receipt of your official workload assignment before classes start." class="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-[#7f0000]"></textarea>
                </div>

                <!-- Attachments & Download Option -->
                <div class="p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5">
                        <div class="p-2 bg-amber-100 text-amber-800 rounded-xl">
                            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
                        </div>
                        <div>
                            <div class="text-xs font-bold text-amber-950">Attach Official Excel Workload (.xlsx)</div>
                            <div class="text-[11px] text-amber-800">Faculty will receive the official spreadsheet file to download directly from the email.</div>
                        </div>
                    </div>
                    <button type="button" onclick="exportFacultyWorkload('${escapeHtml(profName)}')" class="px-3 py-1.5 bg-white border border-amber-300 text-amber-900 rounded-xl text-xs font-bold hover:bg-amber-100 shadow-sm transition flex items-center gap-1.5 flex-shrink-0" title="Download copy to your computer right now">
                        <i data-lucide="download" class="w-3.5 h-3.5"></i>
                        <span>Download Now</span>
                    </button>
                </div>

                <!-- 1-Click Action Dispatch Bar -->
                <div class="border-t border-slate-200 pt-3">
                    <label class="block text-xs font-bold text-slate-700 uppercase mb-2 flex items-center gap-1.5">
                        <i data-lucide="zap" class="w-4 h-4 text-amber-500"></i>
                        1-Click Instant Dispatch (Pre-filled &amp; Logged)
                    </label>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button type="button" onclick="dispatchWorkload1Click('outlook')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#0078d4] hover:bg-[#0060aa] text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95" title="Opens Microsoft 365 Outlook with workload prefilled and logs to Manage Emails">
                            <i data-lucide="mail" class="w-4 h-4"></i>
                            <span>PUP Outlook Web</span>
                        </button>
                        <button type="button" onclick="dispatchWorkload1Click('gmail')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#ea4335] hover:bg-[#d93025] text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95" title="Opens Google Gmail with workload prefilled and logs to Manage Emails">
                            <i data-lucide="send" class="w-4 h-4"></i>
                            <span>Gmail Web</span>
                        </button>
                        <button type="button" onclick="dispatchWorkload1Click('mailto')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95" title="Opens Default Mail Client / Desktop Outlook and logs to Manage Emails">
                            <i data-lucide="external-link" class="w-4 h-4"></i>
                            <span>Mail App</span>
                        </button>
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1.5 italic">
                        Tip: Clicking any 1-Click button opens the webmail composer with the complete workload and recipient pre-filled, and logs the dispatch under <strong>Academic Head &gt; Manage Emails</strong>.
                    </p>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const recipientEmail = document.getElementById('email-workload-recipient')?.value.trim();
            const subject = document.getElementById('email-workload-subject')?.value.trim();
            const notes = document.getElementById('email-workload-notes')?.value.trim() || '';

            if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
                return showBanner('Please provide a valid recipient email address.', 'error');
            }
            if (!subject) {
                return showBanner('Please provide an email subject line.', 'error');
            }

            // Save/update faculty's email address if it was missing or changed
            if (faculty && faculty.email !== recipientEmail) {
                faculty.email = recipientEmail;
                if (typeof updateFacultyAPI === 'function') {
                    updateFacultyAPI(faculty).catch(() => { });
                }
            }

            const bodyHtml = buildHtmlBody(notes);

            // Generate formatted Excel workload attachment using ExcelJS (from app.excel-export.js)
            let attachments = [];
            const sanitizedProf = profName.replace(/[^a-zA-Z0-9_-]/g, '_');
            const sanitizedTerm = `${sy}_${semesterLabel}`.replace(/[^a-zA-Z0-9_-]/g, '_');
            const attachmentFilename = `Faculty_Workload_${sanitizedProf}_${sanitizedTerm}.xlsx`;

            try {
                if (typeof window.buildFacultyWorkloadWorkbookBuffer === 'function') {
                    const b64Data = await window.buildFacultyWorkloadWorkbookBuffer(profName);
                    if (b64Data) {
                        attachments.push({
                            filename: attachmentFilename,
                            content: b64Data,
                            encoding: 'base64',
                            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                        });
                    }
                }
            } catch (excelJsErr) {
                console.warn('Could not generate ExcelJS formatted attachment:', excelJsErr);
            }

            // Fallback to SheetJS aoa_to_sheet if ExcelJS buffer wasn't generated
            if (attachments.length === 0 && typeof XLSX !== 'undefined') {
                try {
                    const program = (typeof displayProfessorProgram === 'function' ? displayProfessorProgram(profName) : '') || programFilter || 'All Programs';
                    const rows = [
                        ['Polytechnic University of the Philippines - Parañaque Campus'],
                        ['Official Teaching Workload Assignment'],
                        [],
                        ['Professor', profName],
                        ['Program', program],
                        ['Academic Year', sy],
                        ['Semester', semesterLabel],
                        ['Classification', faculty?.classification || 'N/A'],
                        ['Designation', faculty?.baseDesignation || 'N/A'],
                        ['Total Units', `${totalUnits} Units`],
                        [],
                        ['#', 'Subject', 'Load Type', 'Section', 'Hours (Lec/Lab)', 'Building - Room', 'Time', 'Day', 'Program', 'Academic Year', 'Semester']
                    ];

                    loads.forEach((load, idx) => {
                        const isBridging = typeof getSubjectBridgingStatus === 'function' && getSubjectBridgingStatus(load.program || program, load.sub);
                        const subDisplay = isBridging ? `[BRIDGING] ${load.sub || ''}` : (load.sub || '');
                        const compHours = `${Number(load.units) || 0} hours - ${load.component_type || 'Lec'}`;
                        const bldgRoom = formatBuildingRoom(load);
                        rows.push([
                            idx + 1,
                            subDisplay,
                            load.loadType || 'Regular Load',
                            load.sec || '',
                            compHours,
                            bldgRoom,
                            load.time || '',
                            load.day || '',
                            load.program || '',
                            load.sy || '',
                            load.semester || ''
                        ]);
                    });

                    if (notes) {
                        rows.push([]);
                        rows.push(['Special Notes / Instructions:', notes]);
                    }

                    const ws = XLSX.utils.aoa_to_sheet(rows);
                    const wb = XLSX.utils.book_new();
                    XLSX.utils.book_append_sheet(wb, ws, 'Workload');
                    const b64Data = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });

                    attachments.push({
                        filename: attachmentFilename,
                        content: b64Data,
                        encoding: 'base64',
                        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                    });
                } catch (xlsxErr) {
                    console.warn('Could not generate SheetJS attachment fallback:', xlsxErr);
                }
            }

            const submitBtn = document.querySelector('#modal-container button[type="submit"]') || document.querySelector('button[type="submit"]');
            const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = `
                    <span class="inline-flex items-center gap-1.5">
                        <svg class="animate-spin h-3.5 w-3.5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
                        </svg>
                        <span>Sending via System SMTP...</span>
                    </span>
                `;
            }

            try {
                const res = await apiFetch('/api/emails', {
                    method: 'POST',
                    body: JSON.stringify({
                        recipient: recipientEmail,
                        recipient_email: recipientEmail,
                        recipient_name: profName,
                        subject: subject,
                        body: bodyHtml,
                        status: 'sent',
                        attachments: attachments
                    })
                });
                if (typeof recordEmailDispatched === 'function') {
                    recordEmailDispatched(res?.email || {
                        id: res?.id || Date.now(),
                        recipient: recipientEmail,
                        recipient_email: recipientEmail,
                        recipient_name: profName,
                        subject: subject,
                        body: bodyHtml,
                        status: res?.delivery?.delivered ? 'sent' : 'logged',
                        created_at: new Date().toISOString()
                    });
                }
                closeModal();
                if (res?.delivery?.delivered) {
                    const via = res?.delivery?.provider ? ` via ${res.delivery.provider.toUpperCase()}` : '';
                    showBanner(`Workload assignment & official Excel schedule delivered to ${recipientEmail}${via}!`, 'success');
                } else {
                    const errorMsg = res?.delivery?.error || 'System SMTP could not reach mail server (timeout).';
                    showBanner(`Workload saved to Manage Emails! ${errorMsg}`, 'info');
                }
            } catch (err) {
                console.error('Failed to dispatch workload email:', err);
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = originalBtnHtml;
                }
                showBanner(`Could not complete SMTP dispatch: ${err.message || 'Server error'}. Please try 1-Click PUP Outlook or Gmail buttons.`, 'error');
            }
        }
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

function openEmailAllFacultyWorkloadsModal() {
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || 'Academic Year';
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const semesterLabel = semester === '1' ? '1st Semester' : semester === '2' ? '2nd Semester' : semester === '3' ? 'Summer Term' : 'All Semesters';
    const programFilter = document.getElementById('workload-program-filter')?.value || 'All';

    // Get all faculty matching the current program filter
    const allFaculty = facultyRegistry.filter(f => {
        if (!f.name) return false;
        if (programFilter !== 'All') {
            if (typeof matchesProgram === 'function') {
                return matchesProgram(f.program, programFilter);
            }
            if (f.program) {
                const progs = f.program.split(',').map(p => p.trim().toLowerCase());
                return progs.includes(programFilter.toLowerCase());
            }
            return false;
        }
        return true;
    });

    if (allFaculty.length === 0) {
        return openModal({
            title: 'Batch Email Faculty Workloads',
            hideSubmit: true,
            body: `
                <div class="space-y-4 p-4 text-center">
                    <div class="mx-auto w-12 h-12 bg-amber-100 text-amber-600 rounded-full flex items-center justify-center mb-2">
                        <i data-lucide="users" class="w-6 h-6"></i>
                    </div>
                    <h3 class="text-sm font-bold text-slate-800">No Faculty Members Found</h3>
                    <p class="text-xs text-slate-500">There are no faculty members found matching program: <strong>${escapeHtml(programFilter)}</strong>.</p>
                    <div class="pt-2">
                        <button type="button" onclick="closeModal()" class="px-5 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-200 transition">Close</button>
                    </div>
                </div>
            `
        });
    }

    const isEmailValid = (email) => Boolean(email && String(email).trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim()));

    const facultyList = allFaculty.map(f => {
        const loads = State.db.loads.filter(l =>
            l.prof === f.name &&
            l.sy === sy &&
            (programFilter === 'All' || l.program === programFilter) &&
            (semester === 'All' || String(l.semester) === String(semester))
        );
        const totalUnits = loads.reduce((sum, l) => sum + (Number(l.units) || 0), 0);
        const hasEmail = isEmailValid(f.email);

        return {
            id: f.id,
            name: f.name,
            email: String(f.email || '').trim(),
            hasEmail: hasEmail,
            program: f.program || 'General Education',
            designation: f.baseDesignation || 'Instructor',
            employmentType: f.employmentType || 'Regular',
            loads: loads,
            totalUnits: totalUnits
        };
    });

    // Sort: professors with email first (loads first, then A-Z), then professors without email (loads first, then A-Z)
    facultyList.sort((a, b) => {
        if (a.hasEmail !== b.hasEmail) {
            return b.hasEmail ? 1 : -1;
        }
        if ((a.loads.length > 0) !== (b.loads.length > 0)) {
            return b.loads.length - a.loads.length;
        }
        return a.name.localeCompare(b.name);
    });

    const defaultSubjectTemplate = `[PUP-PQ] Official Teaching Workload Assignment - AY ${sy}, ${semesterLabel}`;

    // Generate table rows
    const facultyRowsHtml = facultyList.map(item => `
        <tr class="border-b border-slate-100 text-xs hover:bg-slate-50 transition" id="batch-row-${escapeHtml(item.id)}">
            <td class="p-3 text-center">
                ${item.hasEmail ? `
                    <input type="checkbox" 
                           class="batch-faculty-checkbox rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer transition" 
                           data-id="${escapeHtml(item.id)}" 
                           ${item.loads.length > 0 ? 'checked' : ''} 
                           onchange="updateBatchSelectedCount()" />
                ` : `
                    <input type="checkbox" 
                           class="batch-faculty-checkbox rounded border-slate-200 bg-slate-100 text-slate-300 w-4 h-4 cursor-not-allowed opacity-35 transition" 
                           data-id="${escapeHtml(item.id)}" 
                           disabled 
                           title="Cannot select: ${escapeHtml(item.name)} does not have an email in profile." 
                           onchange="updateBatchSelectedCount()" />
                `}
            </td>
            <td class="p-3">
                <div class="font-bold text-slate-900 flex items-center gap-1.5">
                    <span>${escapeHtml(item.name)}</span>
                    ${!item.hasEmail ? `<span class="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0" title="Email not configured in profile"></span>` : ''}
                </div>
                <div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(item.designation)} &bull; ${escapeHtml(item.employmentType)}</div>
            </td>
            <td class="p-3" id="batch-email-cell-${escapeHtml(item.id)}">
                ${item.hasEmail ? `
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 font-mono">
                        ${escapeHtml(item.email)}
                    </span>
                ` : `
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                            No Email in Profile
                        </span>
                        <button type="button" 
                                onclick="promptInlineSetFacultyEmail('${escapeHtml(item.id)}')" 
                                class="text-[10px] font-bold text-blue-600 hover:text-blue-800 underline cursor-pointer">
                            + Add Email
                        </button>
                    </div>
                `}
            </td>
            <td class="p-3">
                ${item.loads.length > 0
            ? `<span class="font-semibold text-slate-800">${item.loads.length} classes <span class="text-slate-400 font-normal">(${item.totalUnits}u)</span></span>`
            : `<span class="text-slate-400 italic">0 classes</span>`
        }
            </td>
            <td class="p-3 text-right" id="batch-status-${escapeHtml(item.id)}">
                ${item.hasEmail ? `
                    <span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-emerald-100 text-emerald-700">Ready</span>
                ` : `
                    <span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-slate-100 text-slate-400" title="Must add an email to enable checkbox selection">Unselectable</span>
                `}
            </td>
        </tr>
    `).join('');

    // Toggle all enabled checkboxes
    window.toggleSelectAllBatchFaculty = (checked) => {
        document.querySelectorAll('.batch-faculty-checkbox:not(:disabled)').forEach(cb => {
            cb.checked = checked;
        });
        updateBatchSelectedCount();
    };

    window.updateBatchSelectedCount = () => {
        const checked = document.querySelectorAll('.batch-faculty-checkbox:checked').length;
        const totalEligible = facultyList.filter(f => f.hasEmail).length;
        const totalFaculty = facultyList.length;

        const countEl = document.getElementById('batch-selected-count');
        if (countEl) {
            countEl.innerText = `${checked} of ${totalEligible} eligible selected (${totalFaculty} professors total)`;
        }

        const countHeader = document.getElementById('batch-header-eligible-count');
        if (countHeader) {
            countHeader.innerText = `${totalEligible} of ${totalFaculty} Ready`;
        }

        const submitBtn = document.getElementById('btn-batch-send-now');
        if (submitBtn) {
            submitBtn.innerText = `Send via System SMTP (${checked})`;
            submitBtn.disabled = checked === 0;
            submitBtn.className = checked === 0
                ? "px-5 py-2.5 rounded-xl bg-slate-300 text-slate-500 text-xs font-bold cursor-not-allowed transition"
                : "px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow transition flex items-center gap-1.5 cursor-pointer";
        }
    };

    // Inline email setter for unselectable professors
    window.promptInlineSetFacultyEmail = async (facultyId) => {
        const faculty = facultyRegistry.find(f => String(f.id) === String(facultyId));
        if (!faculty) return showBanner('Faculty member not found.', 'error');

        const newEmail = prompt(`Enter profile email address for ${faculty.name}:`, faculty.email || '');
        if (newEmail === null) return; // user cancelled

        const cleanEmail = String(newEmail).trim();
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return showBanner('Please enter a valid email address (e.g. professor@pup.edu.ph).', 'error');
        }

        faculty.email = cleanEmail;
        if (typeof updateFacultyAPI === 'function') {
            updateFacultyAPI(faculty).catch(err => console.error('Failed to update faculty email API:', err));
        }
        if (typeof persistState === 'function') {
            persistState();
        }

        const listItem = facultyList.find(f => String(f.id) === String(facultyId));
        if (listItem) {
            listItem.email = cleanEmail;
            listItem.hasEmail = true;
        }

        // Update DOM row
        const row = document.getElementById(`batch-row-${facultyId}`);
        if (row) {
            const cb = row.querySelector('.batch-faculty-checkbox');
            if (cb) {
                cb.disabled = false;
                cb.checked = true;
                cb.classList.remove('opacity-35', 'cursor-not-allowed', 'bg-slate-100', 'border-slate-200', 'text-slate-300');
                cb.classList.add('text-emerald-600', 'focus:ring-emerald-500', 'cursor-pointer', 'border-slate-300');
                cb.removeAttribute('title');
            }
            const emailCell = document.getElementById(`batch-email-cell-${facultyId}`);
            if (emailCell) {
                emailCell.innerHTML = `
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 font-mono">
                        ${escapeHtml(cleanEmail)}
                    </span>
                `;
            }
            const statusCell = document.getElementById(`batch-status-${facultyId}`);
            if (statusCell) {
                statusCell.innerHTML = `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-emerald-100 text-emerald-700">Ready</span>`;
            }
        }

        updateBatchSelectedCount();
        showBanner(`Email saved for ${faculty.name}! Checkbox is now enabled and selected.`, 'success');
    };

    window.dispatchBatchWebmailBcc = (service) => {
        const selectedCheckboxes = Array.from(document.querySelectorAll('.batch-faculty-checkbox:checked'));
        const selectedIds = selectedCheckboxes.map(cb => cb.dataset.id);
        const selectedFaculty = facultyList.filter(f => selectedIds.includes(String(f.id)) && f.hasEmail);
        if (!selectedFaculty.length) {
            return showBanner('Please select at least one faculty member with a valid email.', 'error');
        }
        const bccList = selectedFaculty.map(f => f.email).join(',');
        const subject = document.getElementById('batch-email-subject')?.value.trim() || defaultSubjectTemplate;
        const notes = document.getElementById('batch-email-notes')?.value.trim() || '';

        const genericBody = `Dear Faculty Members,\n\nOfficial Teaching Workload Assignments for Academic Year ${sy}, ${semesterLabel} have been finalized.\n\n${notes ? `Additional Instructions:\n${notes}\n\n` : ''}Please check your individual timetable under the Academic Management System or coordinate with the Academic Head office if you have any questions.\n\nWarm regards,\nAcademic Administration\nPolytechnic University of the Philippines - Parañaque City Campus`;

        if (service === 'outlook') {
            const url = `https://outlook.office.com/mail/deeplink/compose?bcc=${encodeURIComponent(bccList)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(genericBody)}`;
            window.open(url, '_blank');
            showBanner(`Opened PUP Outlook with ${selectedFaculty.length} recipients in BCC!`, 'success');
        } else if (service === 'gmail') {
            const url = `https://mail.google.com/mail/?view=cm&fs=1&bcc=${encodeURIComponent(bccList)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(genericBody)}`;
            window.open(url, '_blank');
            showBanner(`Opened Gmail with ${selectedFaculty.length} recipients in BCC!`, 'success');
        } else {
            const url = `mailto:?bcc=${encodeURIComponent(bccList)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(genericBody)}`;
            const mailLink = document.createElement('a');
            mailLink.href = url;
            mailLink.click();
            showBanner(`Opened default mail client with ${selectedFaculty.length} recipients in BCC!`, 'info');
        }
    };

    // Helper to build individual faculty HTML workload table
    const generateFacultyHtml = (fItem, customNotes) => {
        const loads = fItem.loads;
        const totalUnits = fItem.totalUnits;

        loads.sort((a, b) => {
            const dayOrder = Days.indexOf(a.day) - Days.indexOf(b.day);
            if (dayOrder !== 0) return dayOrder;
            return parseTimeStr(a.time.split(' - ')[0]) - parseTimeStr(b.time.split(' - ')[0]);
        });

        return `
                    <table style="width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 12px;">
                        <thead>
                            <tr style="background-color: #f1f5f9; text-align: left; color: #475569;">
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Subject</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Section</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Day & Time</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Room</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Type</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center;">Units</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${loads.map(l => `
                                <tr>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: 600; color: #1e293b;">${escapeHtml(l.sub)}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.sec)}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(formatBuildingRoom(l))}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.component_type || 'Lec')}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: bold; color: #1e293b;">${Number(l.units) || 0}</td>
                                </tr>
                            `).join('')}
                            <tr style="background-color: #f8fafc; font-weight: bold;">
                                <td colspan="5" style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: right; color: #1e293b;">Total Cumulative Units:</td>
                                <td style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center; color: #7f0000; font-size: 13px;">${totalUnits} Units</td>
                            </tr>
                        </tbody>
                    </table>
                    
                    ${customNotes ? `
                        <div style="background-color: #fef2f2; border-left: 4px solid #7f0000; padding: 12px 14px; margin: 18px 0; font-size: 13px; color: #991b1b; border-radius: 4px;">
                            <strong>Important Note:</strong> ${escapeHtml(customNotes)}
                        </div>
                    ` : ''}

                    <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin-top: 24px;">
                        Please review your schedule and confirm your availability. If adjustments are needed, kindly contact the Academic Head office.<br/><br/>
                        <em>Polytechnic University of the Philippines &bull; Parañaque City Campus</em>
                    </p>
                </div>
            </div>
        `;
    };

    const initialEligibleCount = facultyList.filter(f => f.hasEmail).length;
    const initialWithoutEmailCount = facultyList.filter(f => !f.hasEmail).length;

    openModal({
        title: 'Batch Email Faculty Workloads',
        hideSubmit: true,
        body: `
            <div class="space-y-4">
                <div class="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-start justify-between gap-3">
                    <div class="flex items-start gap-2.5">
                        <div class="text-emerald-600 mt-0.5"><i data-lucide="send" class="w-5 h-5"></i></div>
                        <div>
                            <div class="text-xs font-bold text-emerald-950 flex items-center gap-2">
                                <span>Email Workloads to Faculty Members</span>
                                <span id="batch-header-eligible-count" class="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-900">${initialEligibleCount} of ${facultyList.length} Ready</span>
                            </div>
                            <div class="text-[11px] text-emerald-800 mt-1 leading-relaxed">
                                Select professors from the list to receive personalized teaching workload emails for <strong>AY ${escapeHtml(sy)}, ${escapeHtml(semesterLabel)}</strong>.
                                <br/><span class="text-slate-600 font-semibold">&bull; Note: Checkboxes can only be clicked if the professor already has an email in their profile.</span>
                                ${initialWithoutEmailCount > 0 ? `<br/><span class="text-amber-800 font-semibold">&bull; ${initialWithoutEmailCount} professor(s) have no email. Click <u>+ Add Email</u> next to their name to enable selection.</span>` : ''}
                            </div>
                        </div>
                    </div>
                    <span id="batch-selected-count" class="flex-shrink-0 text-[11px] font-bold px-2.5 py-1 bg-white text-emerald-800 rounded-full border border-emerald-300 shadow-xs">
                        ${facultyList.filter(f => f.hasEmail && f.loads.length > 0).length} of ${initialEligibleCount} selected
                    </span>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Email Subject Line</label>
                    <input type="text" id="batch-email-subject" value="${escapeHtml(defaultSubjectTemplate)}" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" />
                </div>

                <div>
                    <div class="flex items-center justify-between mb-1.5">
                        <label class="text-xs font-bold text-slate-600 uppercase">Select Faculty Recipients</label>
                        <div class="flex items-center gap-2">
                            <button type="button" onclick="toggleSelectAllBatchFaculty(true)" class="text-[11px] font-bold text-emerald-700 hover:underline">Select All Eligible</button>
                            <span class="text-slate-300">|</span>
                            <button type="button" onclick="toggleSelectAllBatchFaculty(false)" class="text-[11px] font-bold text-slate-500 hover:underline">Deselect All</button>
                        </div>
                    </div>
                    <div class="border border-slate-200 rounded-2xl overflow-hidden max-h-60 overflow-y-auto bg-white">
                        <table class="w-full text-left border-collapse">
                            <thead class="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-bold text-slate-500 sticky top-0">
                                <tr>
                                    <th class="p-3 text-center w-10">Pick</th>
                                    <th class="p-3">Professor</th>
                                    <th class="p-3">Email Address</th>
                                    <th class="p-3">Workload</th>
                                    <th class="p-3 text-right">Status</th>
                                </tr>
                            </thead>
                            <tbody>${facultyRowsHtml}</tbody>
                        </table>
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Additional Notes / Instructions (Optional)</label>
                    <textarea id="batch-email-notes" rows="2" placeholder="e.g. Please review your official workload and report any conflicts to the Academic Head office." class="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-[#7f0000]"></textarea>
                </div>

                <div id="batch-progress-container" class="hidden p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                    <div class="flex items-center justify-between text-xs font-semibold text-slate-700">
                        <span id="batch-progress-label">Preparing batch email dispatch...</span>
                        <span id="batch-progress-percent">0%</span>
                    </div>
                    <div class="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                        <div id="batch-progress-bar" class="h-full bg-emerald-600 transition-all duration-300" style="width: 0%"></div>
                    </div>
                </div>

                <div class="border-t border-slate-200 pt-3 flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-1.5">
                        <button type="button" onclick="dispatchBatchWebmailBcc('outlook')" class="px-3 py-2 rounded-xl bg-[#0078d4] hover:bg-[#0060aa] text-white text-[11px] font-semibold transition flex items-center gap-1.5">
                            <i data-lucide="mail" class="w-3.5 h-3.5"></i> Outlook BCC
                        </button>
                        <button type="button" onclick="dispatchBatchWebmailBcc('gmail')" class="px-3 py-2 rounded-xl bg-[#ea4335] hover:bg-[#d93025] text-white text-[11px] font-semibold transition flex items-center gap-1.5">
                            <i data-lucide="send" class="w-3.5 h-3.5"></i> Gmail BCC
                        </button>
                        <button type="button" onclick="dispatchBatchWebmailBcc('mailto')" class="px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-[11px] font-semibold transition flex items-center gap-1.5">
                            <i data-lucide="external-link" class="w-3.5 h-3.5"></i> Mail App
                        </button>
                    </div>
                    <button type="button" id="btn-batch-send-now" onclick="sendBatchEmailsNow()" class="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow transition flex items-center gap-1.5 cursor-pointer">
                        Send via System SMTP (${facultyList.filter(f => f.hasEmail && f.loads.length > 0).length})
                    </button>
                </div>
            </div>
        `
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
    updateBatchSelectedCount();

    window.sendBatchEmailsNow = async () => {
        const selectedCheckboxes = Array.from(document.querySelectorAll('.batch-faculty-checkbox:checked'));
        const selectedIds = selectedCheckboxes.map(cb => cb.dataset.id);
        const targets = facultyList.filter(f => selectedIds.includes(String(f.id)) && f.hasEmail);

        if (!targets.length) {
            return showBanner('Please select at least one eligible faculty member first.', 'error');
        }

        const subject = document.getElementById('batch-email-subject')?.value.trim() || defaultSubjectTemplate;
        const notes = document.getElementById('batch-email-notes')?.value.trim() || '';
        const progressContainer = document.getElementById('batch-progress-container');
        const progressLabel = document.getElementById('batch-progress-label');
        const progressPercent = document.getElementById('batch-progress-percent');
        const progressBar = document.getElementById('batch-progress-bar');
        const sendBtn = document.getElementById('btn-batch-send-now');

        if (progressContainer) progressContainer.classList.remove('hidden');
        if (sendBtn) {
            sendBtn.disabled = true;
            sendBtn.innerText = 'Sending...';
        }

        let sentSuccessCount = 0;
        let failedCount = 0;

        for (let i = 0; i < targets.length; i++) {
            const fItem = targets[i];
            const pct = Math.round(((i) / targets.length) * 100);
            if (progressLabel) progressLabel.innerText = `Sending to ${fItem.name} (${i + 1}/${targets.length})...`;
            if (progressPercent) progressPercent.innerText = `${pct}%`;
            if (progressBar) progressBar.style.width = `${pct}%`;

            const statusCell = document.getElementById(`batch-status-${fItem.id}`);
            if (statusCell) {
                statusCell.innerHTML = `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-blue-100 text-blue-700 animate-pulse">Sending...</span>`;
            }

            try {
                const bodyHtml = generateFacultyHtml(fItem, notes);
                const attachments = [];
                try {
                    if (typeof window.buildFacultyWorkloadWorkbookBuffer === 'function') {
                        const b64Data = await window.buildFacultyWorkloadWorkbookBuffer(fItem.name);
                        if (b64Data) {
                            const safeProf = fItem.name.replace(/[^a-zA-Z0-9_-]/g, '_');
                            attachments.push({
                                filename: `Faculty_Workload_${safeProf}.xlsx`,
                                content: b64Data,
                                encoding: 'base64',
                                contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                            });
                        }
                    }
                } catch (_) { }

                const res = await apiFetch('/api/emails', {
                    method: 'POST',
                    body: JSON.stringify({
                        recipient: fItem.email,
                        recipient_email: fItem.email,
                        recipient_name: fItem.name,
                        subject: `${subject} - ${fItem.name}`,
                        body: bodyHtml,
                        status: 'sent',
                        attachments
                    })
                });
                if (typeof recordEmailDispatched === 'function') {
                    recordEmailDispatched(res?.email || {
                        id: res?.id || Date.now(),
                        recipient: fItem.email,
                        recipient_email: fItem.email,
                        recipient_name: fItem.name,
                        subject: `${subject} - ${fItem.name}`,
                        body: bodyHtml,
                        status: res?.delivery?.delivered ? 'sent' : 'logged',
                        created_at: new Date().toISOString()
                    });
                }
                sentSuccessCount++;
                if (statusCell) {
                    statusCell.innerHTML = res?.delivery?.delivered
                        ? `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-emerald-100 text-emerald-700">Sent</span>`
                        : `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-amber-100 text-amber-800">Logged</span>`;
                }
            } catch (err) {
                failedCount++;
                if (statusCell) {
                    statusCell.innerHTML = `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider bg-rose-100 text-rose-700" title="${escapeHtml(err.message || 'Send failed')}">Failed</span>`;
                }
            }
        }

        if (progressLabel) {
            progressLabel.innerText = failedCount > 0
                ? `Completed: ${sentSuccessCount} sent, ${failedCount} failed.`
                : `All ${sentSuccessCount} workload email(s) dispatched successfully!`;
        }
        if (progressPercent) progressPercent.innerText = '100%';
        if (progressBar) progressBar.style.width = '100%';
        if (sendBtn) {
            sendBtn.disabled = false;
            sendBtn.innerText = 'Done';
            sendBtn.className = "px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow transition flex items-center gap-1.5 cursor-pointer";
        }
        showBanner(
            failedCount > 0
                ? `Batch email finished: ${sentSuccessCount} sent, ${failedCount} failed.`
                : `Successfully emailed workloads to ${sentSuccessCount} faculty member(s)!`,
            failedCount > 0 ? 'info' : 'success'
        );
    };
}

function openEmailSectionModal() {
    const sec = document.getElementById('view-section-select')?.value;
    if (!sec) {
        return showBanner('Please select a section first.', 'error');
    }
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || 'Academic Year';
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const semesterLabel = semester === '1' ? '1st Semester' : semester === '2' ? '2nd Semester' : semester === '3' ? 'Summer Term' : 'All Semesters';
    const loads = State.db.loads.filter(l => l.sec === sec && l.sy === sy && (semester === 'All' || String(l.semester) === String(semester)));

    if (!loads.length) {
        return showBanner(`No timetable records found for section ${sec} in this term.`, 'error');
    }

    const totalUnits = loads.reduce((sum, l) => sum + (Number(l.units) || 0), 0);

    loads.sort((a, b) => {
        const dayOrder = Days.indexOf(a.day) - Days.indexOf(b.day);
        if (dayOrder !== 0) return dayOrder;
        return parseTimeStr(a.time.split(' - ')[0]) - parseTimeStr(b.time.split(' - ')[0]);
    });

    const subjectRowsHtml = loads.map(l => `
        <tr class="border-b border-slate-100 text-xs hover:bg-slate-50">
            <td class="p-2 font-medium text-slate-800">${escapeHtml(l.sub)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.prof || 'TBA')}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(formatBuildingRoom(l))}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.component_type || 'Lec')}</td>
            <td class="p-2 font-bold text-slate-800 text-center">${Number(l.units) || 0}u</td>
        </tr>
    `).join('');

    const defaultSubject = `[PUP-PQ] Official Class Timetable - ${sec} (AY ${sy}, ${semesterLabel})`;

    // Retrieve any previously saved Class President name and email for this section
    const savedPresName = localStorage.getItem(`pup_class_pres_name_${sec}`) || '';
    const savedPresEmail = localStorage.getItem(`pup_class_pres_email_${sec}`) || '';

    // Plain text generator for webmail clients
    const buildPlainTextBody = (presName = '', customNotes = '') => {
        const recipientGreeting = presName ? `Dear ${presName},` : `Dear Class President & Section Officers of ${sec},`;
        const scheduleLines = loads.map((l, i) =>
            `  ${i + 1}. ${l.sub}\n     Instructor: ${l.prof || 'TBA'} | Schedule: ${l.day} ${l.time}\n     Room: ${formatBuildingRoom(l)} | Type: ${l.component_type || 'Lec'} | Units: ${Number(l.units) || 0}u`
        ).join('\n\n');

        return `${recipientGreeting}

Here is the official class schedule timetable for Section ${sec} for AY ${sy}, ${semesterLabel}:

=======================================================
OFFICIAL SECTION CLASS TIMETABLE
=======================================================
Section: ${sec}
Academic Term: AY ${sy}, ${semesterLabel}
Total Subjects: ${loads.length}
Total Cumulative Units: ${totalUnits} Units
=======================================================

CLASS SCHEDULE:
${scheduleLines}

=======================================================
Total Units: ${totalUnits} Units
=======================================================
${customNotes ? `\nAdditional Notes / Room Updates:\n${customNotes}\n` : ''}
Please disseminate this official schedule to all students in your section. If there are any schedule conflicts or questions, kindly coordinate with the Academic Head office.

Warm regards,
Academic Administration
Polytechnic University of the Philippines - Parañaque City Campus`;
    };

    // Rich HTML email body for direct SMTP & system archive
    const buildHtmlBody = (presName = '', customNotes = '') => {
        const recipientGreeting = presName ? `Dear <strong>${escapeHtml(presName)}</strong>,` : `Dear <strong>Class President & Section Officers of ${escapeHtml(sec)}</strong>,`;
        return `
        <div style="font-family: Arial, sans-serif; color: #333; max-width: 650px; line-height: 1.5; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #7f0000; color: #ffffff; padding: 18px 24px;">
                <h2 style="margin: 0; font-size: 18px; font-weight: bold; letter-spacing: 0.5px;">Polytechnic University of the Philippines</h2>
                <p style="margin: 4px 0 0 0; font-size: 13px; opacity: 0.9;">Parañaque City Campus &bull; Official Section Timetable</p>
            </div>
            <div style="padding: 24px;">
                <p style="margin-top: 0;">${recipientGreeting}</p>
                <p>Below is the official class schedule timetable for <strong>Section ${escapeHtml(sec)}</strong> for <strong>AY ${escapeHtml(sy)}, ${escapeHtml(semesterLabel)}</strong>:</p>
                
                <table style="width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 12px;">
                    <thead>
                        <tr style="background-color: #f1f5f9; text-align: left; color: #475569;">
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Subject</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Instructor</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Day & Time</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Room</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Type</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center;">Units</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${loads.map(l => `
                            <tr>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: 600; color: #1e293b;">${escapeHtml(l.sub)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.prof || 'TBA')}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(formatBuildingRoom(l))}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.component_type || 'Lec')}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: bold; color: #1e293b;">${Number(l.units) || 0}</td>
                            </tr>
                        `).join('')}
                        <tr style="background-color: #f8fafc; font-weight: bold;">
                            <td colspan="5" style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: right; color: #1e293b;">Total Cumulative Units:</td>
                            <td style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center; color: #7f0000; font-size: 13px;">${totalUnits} Units</td>
                        </tr>
                    </tbody>
                </table>
                
                ${customNotes ? `
                    <div style="background-color: #fef2f2; border-left: 4px solid #7f0000; padding: 12px 14px; margin: 18px 0; font-size: 13px; color: #991b1b; border-radius: 4px;">
                        <strong>Important Note / Room Advisory:</strong> ${escapeHtml(customNotes)}
                    </div>
                ` : ''}

                <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin-top: 24px;">
                    Please disseminate this schedule to your classmates. For any concerns or room adjustments, kindly consult the Academic Head office.<br/><br/>
                    <em>Polytechnic University of the Philippines &bull; Parañaque City Campus</em>
                </p>
            </div>
        </div>
        `;
    };

    // Global 1-click dispatcher for section timetables
    window.dispatchSection1Click = async (service) => {
        const presName = document.getElementById('email-section-recipient-name')?.value.trim() || '';
        const recipientEmail = document.getElementById('email-section-recipient-email')?.value.trim();
        const subject = document.getElementById('email-section-subject')?.value.trim();
        const notes = document.getElementById('email-section-notes')?.value.trim() || '';

        if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
            return showBanner('Please provide a valid recipient email address.', 'error');
        }
        if (!subject) {
            return showBanner('Please provide an email subject line.', 'error');
        }

        // Save class president info for this section to local storage for quick access
        if (presName) localStorage.setItem(`pup_class_pres_name_${sec}`, presName);
        if (recipientEmail) localStorage.setItem(`pup_class_pres_email_${sec}`, recipientEmail);

        const plainBody = buildPlainTextBody(presName, notes);
        const htmlBody = buildHtmlBody(presName, notes);

        // Always log dispatch into Manage Emails database
        try {
            const emailRes = await apiFetch('/api/emails', {
                method: 'POST',
                body: JSON.stringify({
                    recipient: recipientEmail,
                    recipient_email: recipientEmail,
                    recipient_name: presName || `Class President (${sec})`,
                    subject: subject,
                    body: htmlBody,
                    status: 'sent'
                })
            });
            if (typeof recordEmailDispatched === 'function') {
                recordEmailDispatched(emailRes?.email || {
                    id: emailRes?.id || Date.now(),
                    recipient: recipientEmail,
                    recipient_email: recipientEmail,
                    recipient_name: presName || `Class President (${sec})`,
                    subject: subject,
                    body: htmlBody,
                    status: 'sent',
                    created_at: new Date().toISOString()
                });
            }
        } catch (e) {
            console.warn('Logging section timetable dispatch to backend returned:', e);
            if (typeof recordEmailDispatched === 'function') {
                recordEmailDispatched({
                    id: Date.now(),
                    recipient: recipientEmail,
                    recipient_email: recipientEmail,
                    recipient_name: presName || `Class President (${sec})`,
                    subject: subject,
                    body: htmlBody,
                    status: 'sent',
                    created_at: new Date().toISOString()
                });
            }
        }

        if (service === 'outlook') {
            const outlookUrl = `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(recipientEmail)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            window.open(outlookUrl, '_blank');
            closeModal();
            showBanner(`Opened 1-Click PUP Outlook Webmail & logged to Manage Emails!`, 'success');
        } else if (service === 'gmail') {
            const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipientEmail)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            window.open(gmailUrl, '_blank');
            closeModal();
            showBanner(`Opened 1-Click Gmail & logged to Manage Emails!`, 'success');
        } else if (service === 'mailto') {
            const mailtoUrl = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            const mailLink = document.createElement('a');
            mailLink.href = mailtoUrl;
            mailLink.click();
            closeModal();
            showBanner(`Opened default mail client & logged to Manage Emails!`, 'info');
        }
    };

    window.setSectionEmailDomainShortcut = (domain) => {
        const input = document.getElementById('email-section-recipient-email');
        if (!input) return;
        let val = input.value.trim();
        if (!val) {
            const nameInput = document.getElementById('email-section-recipient-name')?.value.trim();
            const clean = (nameInput || sec).toLowerCase().replace(/[^a-z0-9]/g, '.').replace(/\.+/g, '.').replace(/^\.|\.$/g, '');
            input.value = `${clean}@${domain}`;
        } else if (val.includes('@')) {
            const userPart = val.split('@')[0];
            input.value = `${userPart}@${domain}`;
        } else {
            input.value = `${val}@${domain}`;
        }
        input.focus();
    };

    openModal({
        title: `Email Section Timetable (${sec})`,
        submitLabel: 'Send via System (Direct SMTP)',
        body: `
            <div class="space-y-4">
                <div class="p-3 bg-blue-50 border border-blue-200 rounded-2xl flex items-start gap-3">
                    <div class="text-blue-600 mt-0.5"><i data-lucide="mail" class="w-5 h-5"></i></div>
                    <div class="text-xs text-blue-900 leading-relaxed">
                        Send the official class schedule for <strong>${escapeHtml(sec)}</strong> directly to the <strong>Class President</strong> or section officers. You can dispatch via <strong>PUP Outlook</strong>, <strong>Gmail</strong>, or direct system SMTP. All dispatches are saved in <strong>Academic Head &gt; Manage Emails</strong>.
                    </div>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-bold text-slate-600 uppercase mb-1">
                            Recipient Name (e.g. Class President) <span class="text-red-500">*</span>
                        </label>
                        <input type="text" id="email-section-recipient-name" value="${escapeHtml(savedPresName)}" placeholder="e.g. Juan Dela Cruz (Class President)" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" required />
                    </div>
                    <div>
                        <div class="flex items-center justify-between mb-1">
                            <label class="text-xs font-bold text-slate-600 uppercase">Recipient Email <span class="text-red-500">*</span></label>
                            <div class="flex items-center gap-1">
                                <button type="button" onclick="setSectionEmailDomainShortcut('pup.edu.ph')" class="text-[10px] bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold px-1.5 py-0.5 rounded border border-amber-200" title="Switch domain to official PUP Outlook">@pup.edu.ph</button>
                                <button type="button" onclick="setSectionEmailDomainShortcut('gmail.com')" class="text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-1.5 py-0.5 rounded border border-slate-300" title="Switch domain to Gmail">@gmail.com</button>
                            </div>
                        </div>
                        <input type="email" id="email-section-recipient-email" value="${escapeHtml(savedPresEmail)}" placeholder="e.g. classpresident@pup.edu.ph" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" required />
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Subject</label>
                    <input type="text" id="email-section-subject" value="${escapeHtml(defaultSubject)}" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" />
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Timetable Preview (${loads.length} subjects &middot; ${totalUnits} units)</label>
                    <div class="border border-slate-200 rounded-xl overflow-hidden max-h-40 overflow-y-auto">
                        <table class="w-full text-left">
                            <thead class="bg-slate-100 text-[10px] uppercase font-bold text-slate-500 border-b border-slate-200">
                                <tr>
                                    <th class="p-2">Subject</th>
                                    <th class="p-2">Instructor</th>
                                    <th class="p-2">Schedule</th>
                                    <th class="p-2">Room</th>
                                    <th class="p-2">Type</th>
                                    <th class="p-2 text-center">Units</th>
                                </tr>
                            </thead>
                            <tbody>${subjectRowsHtml}</tbody>
                        </table>
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Additional Notes / Room Advisories (Optional)</label>
                    <textarea id="email-section-notes" rows="2" placeholder="e.g. Please take note of room assignments and inform your classmates accordingly." class="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-[#7f0000]"></textarea>
                </div>

                <!-- Attachments & Download Option -->
                <div class="p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5">
                        <div class="p-2 bg-amber-100 text-amber-800 rounded-xl">
                            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
                        </div>
                        <div>
                            <div class="text-xs font-bold text-amber-950">Attach Official Excel Timetable (.xlsx)</div>
                            <div class="text-[11px] text-amber-800">The section officer will receive the formatted spreadsheet file directly with the email.</div>
                        </div>
                    </div>
                    <button type="button" onclick="exportSectionTimetable('${escapeHtml(sec)}')" class="px-3 py-1.5 bg-white border border-amber-300 text-amber-900 rounded-xl text-xs font-bold hover:bg-amber-100 shadow-sm transition flex items-center gap-1.5 flex-shrink-0" title="Download copy to your computer right now">
                        <i data-lucide="download" class="w-3.5 h-3.5"></i>
                        <span>Download Now</span>
                    </button>
                </div>

                <!-- 1-Click Action Dispatch Bar -->
                <div class="border-t border-slate-200 pt-3">
                    <label class="block text-xs font-bold text-slate-700 uppercase mb-2 flex items-center gap-1.5">
                        <i data-lucide="zap" class="w-4 h-4 text-amber-500"></i>
                        1-Click Instant Dispatch (Pre-filled &amp; Logged)
                    </label>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button type="button" onclick="dispatchSection1Click('outlook')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#0078d4] hover:bg-[#0060aa] text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95" title="Opens Microsoft 365 Outlook with timetable prefilled and logs to Manage Emails">
                            <i data-lucide="mail" class="w-4 h-4"></i>
                            <span>PUP Outlook Web</span>
                        </button>
                        <button type="button" onclick="dispatchSection1Click('gmail')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#ea4335] hover:bg-[#d93025] text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95" title="Opens Google Gmail with timetable prefilled and logs to Manage Emails">
                            <i data-lucide="send" class="w-4 h-4"></i>
                            <span>Gmail Web</span>
                        </button>
                        <button type="button" onclick="dispatchSection1Click('mailto')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95" title="Opens Default Mail Client / Desktop Outlook and logs to Manage Emails">
                            <i data-lucide="external-link" class="w-4 h-4"></i>
                            <span>Mail App</span>
                        </button>
                    </div>
                    <p class="text-[11px] text-slate-500 mt-1.5 italic">
                        Tip: Clicking any 1-Click button opens the webmail composer with the complete section timetable pre-filled, and logs the dispatch under <strong>Academic Head &gt; Manage Emails</strong>.
                    </p>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const presName = document.getElementById('email-section-recipient-name')?.value.trim() || '';
            const recipientEmail = document.getElementById('email-section-recipient-email')?.value.trim();
            const subject = document.getElementById('email-section-subject')?.value.trim();
            const notes = document.getElementById('email-section-notes')?.value.trim() || '';

            if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
                return showBanner('Please provide a valid recipient email address.', 'error');
            }
            if (!subject) {
                return showBanner('Please provide an email subject line.', 'error');
            }

            // Save class president details to local storage
            if (presName) localStorage.setItem(`pup_class_pres_name_${sec}`, presName);
            if (recipientEmail) localStorage.setItem(`pup_class_pres_email_${sec}`, recipientEmail);

            const bodyHtml = buildHtmlBody(presName, notes);

            // Generate formatted Excel section timetable attachment using ExcelJS
            let attachments = [];
            const sanitizedSec = sec.replace(/[^a-zA-Z0-9_-]/g, '_');
            const sanitizedTerm = `${sy}_${semesterLabel}`.replace(/[^a-zA-Z0-9_-]/g, '_');
            const attachmentFilename = `Section_Timetable_${sanitizedSec}_${sanitizedTerm}.xlsx`;

            try {
                if (typeof window.buildSectionTimetableWorkbookBuffer === 'function') {
                    const b64Data = await window.buildSectionTimetableWorkbookBuffer(sec);
                    if (b64Data) {
                        attachments.push({
                            filename: attachmentFilename,
                            content: b64Data,
                            encoding: 'base64',
                            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                        });
                    }
                }
            } catch (excelJsErr) {
                console.warn('Could not generate ExcelJS formatted attachment for section timetable:', excelJsErr);
            }

            const submitBtn = document.querySelector('#modal-container button[type="submit"]') || document.querySelector('button[type="submit"]');
            const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = `
                    <span class="inline-flex items-center gap-1.5">
                        <svg class="animate-spin h-3.5 w-3.5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
                        </svg>
                        <span>Sending via System SMTP...</span>
                    </span>
                `;
            }

            try {
                const res = await apiFetch('/api/emails', {
                    method: 'POST',
                    body: JSON.stringify({
                        recipient: recipientEmail,
                        recipient_email: recipientEmail,
                        recipient_name: presName || `Class President (${sec})`,
                        subject: subject,
                        body: bodyHtml,
                        status: 'sent',
                        attachments: attachments
                    })
                });
                if (typeof recordEmailDispatched === 'function') {
                    recordEmailDispatched(res?.email || {
                        id: res?.id || Date.now(),
                        recipient: recipientEmail,
                        recipient_email: recipientEmail,
                        recipient_name: presName || `Class President (${sec})`,
                        subject: subject,
                        body: bodyHtml,
                        status: res?.delivery?.delivered ? 'sent' : 'logged',
                        created_at: new Date().toISOString()
                    });
                }
                closeModal();
                if (res?.delivery?.delivered) {
                    const via = res?.delivery?.provider ? ` via ${res.delivery.provider.toUpperCase()}` : '';
                    showBanner(`Section timetable & Excel file delivered to ${recipientEmail}${via}!`, 'success');
                } else {
                    const errorMsg = res?.delivery?.error || 'System SMTP could not reach mail server (timeout).';
                    showBanner(`Timetable email saved to Manage Emails! ${errorMsg}`, 'info');
                }
            } catch (err) {
                console.error('Failed to dispatch section timetable email:', err);
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = originalBtnHtml;
                }
                showBanner(`Could not complete SMTP dispatch: ${err.message || 'Server error'}. Please try 1-Click PUP Outlook or Gmail buttons.`, 'error');
            }
        }
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.openEmailSectionModal = openEmailSectionModal;
window.openEmailWorkloadModal = openEmailWorkloadModal;
window.openEmailAllFacultyWorkloadsModal = openEmailAllFacultyWorkloadsModal;
window.viewEmailDetails = viewEmailDetails;

// ============================================================
// INTERACTIVE SYSTEM USER GUIDE (? GUIDE BUTTON + MODAL)
// ============================================================
function getCurrentGuidePageKey() {
    const path = (window.location.pathname || '').toLowerCase();
    const file = path.split('/').pop() || 'index.html';
    if (file === '' || file === 'index.html') return 'login';
    if (file.includes('dashboard')) return 'dashboard';
    if (file.includes('program-resources')) return 'program-resources';
    if (file.includes('add-faculty-profile')) return 'add-faculty-profile';
    if (file.includes('faculty-profile')) return 'faculty-profile';
    if (file.includes('faculty-status')) return 'faculty-status';
    if (file.includes('faculty-loading')) return 'faculty-loading';
    if (file.includes('faculty-workloads')) return 'faculty-workloads';
    if (file.includes('section-timetables')) return 'section-timetables';
    if (file.includes('room-schedules')) return 'room-schedules';
    if (file.includes('room-management')) return 'room-management';
    if (file.includes('file-management')) return 'file-management';
    return 'dashboard';
}

function getPageGuideCatalog() {
    return {
        'login': {
            title: 'Login & Account Recovery',
            badge: 'Sign In',
            summary: 'Sign in with your Academic Head or Academic Aide credentials to access the PUP PQ-Scheduler.',
            steps: [
                { title: 'Enter Credentials', detail: 'Type your assigned Username and Password, then click "Enter System" (or press Enter).' },
                { title: 'Forgot Your Password?', detail: 'Type your Username in the login box first, then click "Forgot Password?". Your username will be filled automatically — enter your ID Number and a new password (at least 8 characters).' },
                { title: 'Need an Account or ID Number?', detail: 'Contact the Academic Head. They can manage accounts, update Recovery ID Numbers, or approve password resets in Account & System Settings.' }
            ],
            tip: 'After 5 consecutive failed attempts, login temporarily locks for security. Wait for the countdown to finish or reset your password.'
        },
        'dashboard': {
            title: 'Dashboard Overview',
            badge: 'Dashboard',
            summary: 'Monitor campus-wide faculty counts, room availability, assigned units progress, scheduling conflicts, and overloaded faculty at a glance.',
            steps: [
                { title: 'Select Academic Year & Semester', detail: 'Use the top dropdown filters to switch between Academic Years, Semesters, and Programs.' },
                { title: 'Inspect Summary Cards', detail: 'Click the Faculty cards to view employment/education charts, or click "Assigned Units" to inspect professors and sections that still need classes scheduled.' },
                { title: 'Review Approvals or History', detail: 'Academic Heads click "Changes for Approval" to approve/reject pending requests in real time. Academic Aides click "Request History" to track submitted requests.' },
                { title: 'Account & System Settings', detail: 'Click your account block at the bottom-left of the sidebar to change credentials or (for Academic Heads) manage Users, Signatories, Emails, and Forgot Password.' }
            ],
            tip: 'Dashboard numbers and pending approval badges sync automatically across devices every few seconds.'
        },
        'program-resources': {
            title: 'Program Resources (Curriculum & Sections)',
            badge: 'Program Resources',
            summary: 'Manage degree programs, year-level subjects (lecture/lab hours and bridging subjects), and active class sections.',
            steps: [
                { title: 'Choose a Program', detail: 'Click a program tab (BSIT, BSCpE, BSHM, BSOA, Gen-Ed, etc.) or click "Add Program" to create a new one.' },
                { title: 'Add or Edit Subjects', detail: 'Click "Add Subject" to add a course with Lecture/Lab hours and Semester, or click any existing subject card to edit or delete it.' },
                { title: 'Manage Active Sections', detail: 'Use "Add Section" to register sections (e.g., BSIT 1-1) so they become selectable in Faculty Loading and Section Timetables.' },
                { title: 'Export Curriculum', detail: 'Click the Export button to download the program curriculum spreadsheet in official PUP format.' }
            ],
            tip: 'Make sure each subject has accurate Lecture and Laboratory hours so Faculty Loading tracks remaining hours accurately.'
        },
        'faculty-profile': {
            title: 'Faculty Profile Directory',
            badge: 'Faculty Profile',
            summary: 'View, search, filter, add, edit, and export complete faculty profiles, qualifications, emails, and teaching preferences.',
            steps: [
                { title: 'Filter or Search Faculty', detail: 'Filter by Program, Classification (Regular, Designee, Part-Time), or Status (Active/Inactive), or type a name in the search bar.' },
                { title: 'Inspect Full Profile', detail: 'Select a professor to view their educational attainment, PRC license, specialization, email address, compensation rates, and preferred subjects/times.' },
                { title: 'Add or Edit a Professor', detail: 'Click "Add Faculty" to create a new profile or "Edit Professor Profile" to update details (including their email for 1-click workload emailing).' },
                { title: 'Export Roster', detail: 'Use the Export buttons to download formatted Excel faculty profile sheets.' }
            ],
            tip: 'Adding each professor\'s email address here automatically pre-fills it when emailing workloads.'
        },
        'add-faculty-profile': {
            title: 'Add New Faculty Profile',
            badge: 'Add Faculty',
            summary: 'Register a new instructor with their personal, academic, classification, and scheduling preference details.',
            steps: [
                { title: 'Fill Basic & Contact Info', detail: 'Enter the professor\'s Full Name, Email Address, Assigned Program(s), Employment Type, and Classification.' },
                { title: 'Add Qualifications & Preferences', detail: 'Record Baccalaureate/Masters/Doctorate degrees, Specialization, and Preferred Subjects/Times (these appear as helpful yellow hints during Faculty Loading).' },
                { title: 'Save Profile', detail: 'Click "Save Faculty Profile" (Academic Head saves directly; Academic Aide submits a request with remarks for approval).' }
            ],
            tip: 'Preferred Times entered here will highlight matching cells in light yellow on the Faculty Loading calendar.'
        },
        'faculty-status': {
            title: 'Faculty Status Management',
            badge: 'Faculty Status',
            summary: 'Activate or deactivate faculty members to control who can receive teaching loads.',
            steps: [
                { title: 'Locate the Instructor', detail: 'Filter by Program or search by name to find the faculty member.' },
                { title: 'Toggle Active / Inactive', detail: 'Switch a professor\'s status between Active and Inactive. Inactive professors are disabled from Faculty Loading.' },
                { title: 'Approval Workflow (Aides)', detail: 'If logged in as Academic Aide, enter your remark when prompted so the Academic Head can review and approve the status change.' }
            ],
            tip: 'Deactivating a professor removes them from active scheduling to prevent accidental assignments.'
        },
        'faculty-loading': {
            title: 'Faculty Loading (Professor-First Scheduler)',
            badge: 'Faculty Loading',
            summary: 'Load subjects per professor across programs and sections using the interactive Weekly Schedule Grid.',
            steps: [
                { title: 'Select Professor & Term', detail: 'At the top (matching Faculty Workloads), choose the Academic Year, Semester, Professor, and optional Program Filter.' },
                { title: 'Click an Empty Calendar Slot', detail: 'Click any open day & 30-minute time slot on the professor\'s Weekly Schedule Grid (cells highlighted in light yellow indicate their preferred times).' },
                { title: 'Fill Assignment Details', detail: 'On the right panel, choose the Program, Section, Subject, Component Type (Lec / Lab / Lec/Lab), Load Type, Building, Room, and Hours.' },
                { title: 'Apply, Edit, or Remove Load', detail: 'Click "Apply Load" to schedule (the system automatically validates Lec/Lab hours, load caps, and professor/room/section conflicts). Click any existing card on the grid to edit or remove it.' }
            ],
            tip: 'The grid shows ALL of the selected professor\'s classes across every program & section, with live Regular / Part-Time / Total load counters at the top.'
        },
        'faculty-workloads': {
            title: 'Faculty Workloads & Email Distribution',
            badge: 'Faculty Workloads',
            summary: 'Inspect individual professor calendars, unit summaries, print/export official Excel workloads, and email schedules to faculty.',
            steps: [
                { title: 'Select Professor & Term', detail: 'Pick the Academic Year, Semester, Program Filter, and Professor from the top dropdowns.' },
                { title: 'Review Load Breakdown', detail: 'Check Regular, Part-Time, and Temporary Substitute load counts, total hours, and weekly calendar blocks.' },
                { title: 'Print or Export Excel', detail: 'Click "Print Workload" for a printable layout or "Export Reports" to download individual or summary Excel files.' },
                { title: 'Email Workloads', detail: 'Click "Email Workload" to send the current professor\'s schedule with Excel attachment (via System Email, 1-Click PUP Outlook, or Gmail), or "Email All Faculty" for batch sending.' }
            ],
            tip: 'All sent workload emails are automatically logged in real time under Account Settings → Manage Emails.'
        },
        'section-timetables': {
            title: 'Section Timetables',
            badge: 'Section Timetables',
            summary: 'View complete weekly class schedules per section, export formatted Excel timetables, and email them to class presidents.',
            steps: [
                { title: 'Choose Term & Section', detail: 'Select the Academic Year, Semester, and target Section (e.g., BSHM 1-1) to load its weekly timetable.' },
                { title: 'Export Single or All Sections', detail: 'Click "Export Schedule" for the selected section or "Export All" to download a multi-sheet Excel workbook of all sections.' },
                { title: 'Email Timetable', detail: 'Click "Email Timetable" to send the section schedule (with attached Excel timetable) to the Class President.' }
            ],
            tip: 'Use the Fullscreen button on the right to expand the timetable grid for easier classroom review.'
        },
        'room-schedules': {
            title: 'Room Schedules',
            badge: 'Room Schedules',
            summary: 'Check room occupancy across the week by building and export formatted room schedule spreadsheets.',
            steps: [
                { title: 'Filter Building & Room', detail: 'Choose the Academic Year, Semester, Building (Main / New Building), and specific Room.' },
                { title: 'Inspect Weekly Occupancy', detail: 'Review which subjects, professors, and sections occupy the room across Monday–Sunday.' },
                { title: 'Export Room Schedules', detail: 'Click "Export Room Schedule" for the selected room or "Export Room Schedule (All)" to export all rooms in one workbook.' }
            ],
            tip: 'Room schedules update automatically whenever classes are added, edited, or removed in Faculty Loading.'
        },
        'room-management': {
            title: 'Room Management',
            badge: 'Room Management',
            summary: 'Manage campus buildings and rooms available for class scheduling.',
            steps: [
                { title: 'Browse Rooms by Building', detail: 'View all registered rooms grouped under Main Building, New Building, or custom buildings.' },
                { title: 'Add a New Room', detail: 'Click "Add Room", enter the room name/code and building, then save.' },
                { title: 'Remove Unused Rooms', detail: 'Click the delete icon on a room card to remove it (Academic Aides submit a request with remarks for Academic Head approval).' }
            ],
            tip: 'Rooms added here appear immediately in Faculty Loading and Room Schedules.'
        },
        'file-management': {
            title: 'File Management, Sync & Bulk Export',
            badge: 'File Management',
            summary: 'Upload Excel/ODS spreadsheets, sync them into the database, retrieve original imported (old) files, or export all updated (new) system Excel files in one click.',
            steps: [
                { title: 'Upload Spreadsheets', detail: 'Drag & drop or click the Upload area to add Room Assignment, Faculty Profile, or Course Offering spreadsheets (.xlsx / .ods).' },
                { title: 'Retrieve Old (Imported) Files', detail: 'Click the blue Download icon on any row in Spreadsheet Directory to retrieve an original imported file, or click "Export Old Files (.ZIP)" to download all imported files at once.' },
                { title: 'One-Click Export All New Files', detail: 'Select Academic Year and Semester in "Export New Files" and click "One-Click Export All New Files (.ZIP)" to download all updated system reports (Workloads, Rates, Profiles, Curricula, Section Timetables, Room & Program Schedules) in one ZIP, or click any individual card.' },
                { title: 'Scan and Sync Database', detail: 'Click "Scan and Sync Database" to parse active spreadsheets and update Rooms, Faculty, Sections, and Subjects in the cloud database.' }
            ],
            tip: 'Scanning preserves your existing Faculty Loading class schedules and manually saved faculty emails, and One-Click Export always pulls the latest live cloud data first.'
        }
    };
}

function setSystemGuideTab(tab) {
    window._systemGuideTab = tab === 'workflow' ? 'workflow' : 'page';
    document.querySelectorAll('[data-guide-tab]').forEach(btn => {
        const active = btn.dataset.guideTab === window._systemGuideTab;
        btn.className = active
            ? 'px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#7f0000] text-white shadow-sm transition'
            : 'px-3.5 py-1.5 rounded-xl text-xs font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition';
    });
    renderSystemGuideBody();
}
window.setSystemGuideTab = setSystemGuideTab;

function openGuideImageZoom(imgSrc, caption = '') {
    const existing = document.getElementById('guide-image-zoom-overlay');
    if (existing) existing.remove();
    const overlay = document.createElement('div');
    overlay.id = 'guide-image-zoom-overlay';
    overlay.className = 'fixed inset-0 z-[10050] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 cursor-zoom-out';
    overlay.innerHTML = `
        <div class="max-w-5xl w-full bg-white rounded-3xl p-3 sm:p-4 shadow-2xl space-y-2 cursor-default" onclick="event.stopPropagation()">
            <div class="flex items-center justify-between px-1">
                <span class="text-xs font-bold text-slate-700">${escapeHtml(caption || 'Visual Guide Preview')}</span>
                <button type="button" onclick="document.getElementById('guide-image-zoom-overlay')?.remove()" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700">Close ✕</button>
            </div>
            <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(caption || 'System Guide Diagram')}" class="w-full h-auto rounded-2xl border border-slate-200 bg-slate-50" />
        </div>
    `;
    overlay.onclick = () => overlay.remove();
    document.body.appendChild(overlay);
}
window.openGuideImageZoom = openGuideImageZoom;

function renderSystemGuideBody() {
    const container = document.getElementById('system-guide-body');
    if (!container) return;

    const tab = window._systemGuideTab || 'page';
    const pageKey = getCurrentGuidePageKey();
    const catalog = getPageGuideCatalog();
    const guide = catalog[pageKey] || catalog.dashboard;
    const isLoggedIn = Boolean(getCurrentUserFromSession()?.token);
    const isHead = isLoggedIn && isAcademicHeadUser();
    const isAide = isLoggedIn && isAcademicAideUser();

    if (tab === 'page') {
        const imgSrc = `../style/guide/guide-${pageKey}.svg?v=20261203`;
        const roleBox = isHead
            ? `<div class="rounded-2xl bg-purple-50 border border-purple-200 p-3 text-xs text-purple-900">
                   <span class="font-bold">Academic Head Access:</span> Your edits apply immediately across all devices. Check <strong>Changes for Approval</strong> on the Dashboard for Aide requests, and click your bottom-left profile for <strong>User Management</strong>, <strong>Signatories</strong>, <strong>Manage Emails</strong>, and <strong>Manage Forgot Password</strong>.
               </div>`
            : isAide
                ? `<div class="rounded-2xl bg-blue-50 border border-blue-200 p-3 text-xs text-blue-900">
                       <span class="font-bold">Academic Aide Access:</span> Structural changes (adding/editing/deleting faculty, subjects, sections, or rooms) require a short remark and are sent to the Academic Head in real time. Track approval status anytime via <strong>Request History</strong> on the Dashboard.
                   </div>`
                : '';

        container.innerHTML = `
            <div class="space-y-4">
                <div class="rounded-2xl bg-slate-50 border border-slate-200 p-4">
                    <div class="flex items-center justify-between gap-2 mb-1">
                        <h4 class="text-sm font-bold text-slate-900">${escapeHtml(guide.title)}</h4>
                        <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-red-50 text-[#7f0000] border border-red-200">${escapeHtml(guide.badge)}</span>
                    </div>
                    <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(guide.summary)}</p>
                </div>

                <!-- Annotated Visual Guide Image -->
                <div class="rounded-2xl bg-white border border-slate-200 p-2.5 shadow-xs">
                    <div class="relative group cursor-zoom-in overflow-hidden rounded-xl border border-slate-100 bg-slate-50" onclick="openGuideImageZoom('${imgSrc}', '${escapeHtml(guide.title)}')">
                        <img src="${imgSrc}" alt="${escapeHtml(guide.title)} Visual Guide" class="w-full h-auto block transition-transform duration-200 group-hover:scale-[1.01]" onerror="this.closest('.rounded-2xl').classList.add('hidden')" />
                        <span class="absolute bottom-2 right-2 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-[10px] font-semibold backdrop-blur-xs opacity-90 group-hover:opacity-100">Click to enlarge</span>
                    </div>
                    <p class="text-[11px] text-slate-500 mt-2 px-1 text-center">Red numbered markers (1, 2, 3...) match the step-by-step instructions below.</p>
                </div>

                <div class="space-y-2.5">
                    ${guide.steps.map((step, idx) => `
                        <div class="flex items-start gap-3 rounded-2xl bg-white border border-slate-200 p-3 shadow-xs">
                            <div class="w-6 h-6 rounded-full bg-[#7f0000] text-white text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">${idx + 1}</div>
                            <div>
                                <div class="text-xs font-bold text-slate-800">${escapeHtml(step.title)}</div>
                                <div class="text-xs text-slate-600 mt-0.5 leading-relaxed">${escapeHtml(step.detail)}</div>
                            </div>
                        </div>
                    `).join('')}
                </div>

                ${guide.tip ? `
                    <div class="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
                        <i data-lucide="lightbulb" class="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5"></i>
                        <span><strong>Tip:</strong> ${escapeHtml(guide.tip)}</span>
                    </div>
                ` : ''}

                ${roleBox}
            </div>
        `;
    } else {
        const workflowImgSrc = '../style/guide/guide-workflow.svg?v=20261203';
        const workflowSteps = [
            { num: 1, title: 'Import Spreadsheets (Optional)', page: isHead ? 'file-management.html' : null, desc: 'Academic Heads can upload Room, Faculty Profile, and Course Offering Excel/ODS files in File Management and click "Scan and Sync Database".' },
            { num: 2, title: 'Verify Rooms & Buildings', page: isLoggedIn ? 'room-management.html' : null, desc: 'Check or add rooms under Main Building and New Building in Room Management.' },
            { num: 3, title: 'Set Up Programs, Sections & Subjects', page: isLoggedIn ? 'program-resources.html' : null, desc: 'Manage curriculum subjects (Lecture/Lab hours, Bridging) and active class sections in Program Resources.' },
            { num: 4, title: 'Maintain Faculty Profiles & Active Status', page: isLoggedIn ? 'faculty-profile.html' : null, desc: 'Add/update instructors, emails, classifications, and preferred times in Faculty Profile, and control availability in Faculty Status.' },
            { num: 5, title: 'Build Schedules in Faculty Loading', page: isLoggedIn ? 'faculty-loading.html' : null, desc: 'Select Program, Section, Academic Year, and Semester → click an empty slot on the Weekly Schedule Grid → assign Professor, Subject, Room, and Hours.' },
            { num: 6, title: 'Review, Export & Email Schedules', page: isLoggedIn ? 'faculty-workloads.html' : null, desc: 'Inspect and export Excel files or email schedules directly from Faculty Workloads, Section Timetables, and Room Schedules.' },
            { num: 7, title: 'Approvals, Emails & Security Settings', page: isLoggedIn ? 'dashboard.html' : null, desc: 'Use Changes for Approval / Request History for real-time cross-device approvals, and click your bottom-left profile for Account Settings, Manage Emails, and Manage Forgot Password.' }
        ];

        container.innerHTML = `
            <div class="space-y-3">
                <div class="rounded-2xl bg-white border border-slate-200 p-2.5 shadow-xs">
                    <div class="relative group cursor-zoom-in overflow-hidden rounded-xl border border-slate-100 bg-slate-50" onclick="openGuideImageZoom('${workflowImgSrc}', 'Complete 7-Step Semester Workflow')">
                        <img src="${workflowImgSrc}" alt="Complete 7-Step Semester Workflow Diagram" class="w-full h-auto block transition-transform duration-200 group-hover:scale-[1.01]" onerror="this.closest('.rounded-2xl').classList.add('hidden')" />
                        <span class="absolute bottom-2 right-2 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-[10px] font-semibold backdrop-blur-xs opacity-90 group-hover:opacity-100">Click to enlarge</span>
                    </div>
                </div>
                <p class="text-xs text-slate-600">Follow these steps in order to set up a semester and distribute official schedules:</p>
                ${workflowSteps.map(step => `
                    <div class="flex items-start justify-between gap-3 rounded-2xl bg-white border border-slate-200 p-3 shadow-xs">
                        <div class="flex items-start gap-3">
                            <div class="w-6 h-6 rounded-full bg-[#7f0000] text-white text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">${step.num}</div>
                            <div>
                                <div class="text-xs font-bold text-slate-800">${escapeHtml(step.title)}</div>
                                <div class="text-xs text-slate-600 mt-0.5 leading-relaxed">${escapeHtml(step.desc)}</div>
                            </div>
                        </div>
                        ${step.page ? `<a href="${step.page}" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-700 whitespace-nowrap flex-shrink-0 transition">Open &rarr;</a>` : ''}
                    </div>
                `).join('')}
            </div>
        `;
    }

    if (typeof lucide !== 'undefined') lucide.createIcons();
}

function openSystemGuideModal() {
    window._systemGuideTab = 'page';
    const pageKey = getCurrentGuidePageKey();
    const isLogin = pageKey === 'login';

    openModal({
        title: 'System User Guide',
        body: `
            <div class="space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                    <div class="flex items-center gap-2">
                        <button type="button" data-guide-tab="page" onclick="setSystemGuideTab('page')" class="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#7f0000] text-white shadow-sm transition">
                            This Page Guide
                        </button>
                        ${!isLogin ? `
                        <button type="button" data-guide-tab="workflow" onclick="setSystemGuideTab('workflow')" class="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition">
                            Full System Workflow
                        </button>
                        ` : ''}
                    </div>
                    <span class="text-[11px] text-slate-400 font-medium">PUP PQ-Scheduler Help</span>
                </div>
                <div id="system-guide-body"></div>
            </div>
        `,
        submitLabel: null,
        cancelLabel: 'Close'
    });

    renderSystemGuideBody();
}
window.openSystemGuideModal = openSystemGuideModal;

function injectSystemGuideButton() {
    if (document.getElementById('system-guide-fab')) return;
    const btn = document.createElement('button');
    btn.id = 'system-guide-fab';
    btn.type = 'button';
    btn.title = 'Open Step-by-Step User Guide';
    btn.setAttribute('aria-label', 'Open System User Guide');
    btn.className = 'fixed bottom-5 right-5 z-[900] print:hidden inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#7f0000] hover:bg-[#660000] text-white text-xs font-bold shadow-lg shadow-red-950/30 border border-amber-300/60 transition-all hover:scale-105 active:scale-95 cursor-pointer';
    btn.innerHTML = `<i data-lucide="help-circle" class="w-4 h-4 text-amber-300"></i><span>Guide</span>`;
    btn.onclick = openSystemGuideModal;
    document.body.appendChild(btn);
    if (typeof lucide !== 'undefined') lucide.createIcons();
}
window.injectSystemGuideButton = injectSystemGuideButton;

// ============================================================
// INACTIVITY AUTO-LOGOUT MONITOR (RA 10173 TECHNICAL SECURITY)
// ============================================================
function startInactivitySessionMonitor() {
    if (window._inactivityMonitorStarted || isLoginPagePath()) return;
    window._inactivityMonitorStarted = true;

    const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
    const WARN_BEFORE_MS = 60 * 1000;       // warn 60 seconds prior
    let lastActivityAt = Date.now();
    let warned = false;

    const markActive = () => {
        lastActivityAt = Date.now();
        warned = false;
    };

    ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'].forEach(evt => {
        window.addEventListener(evt, markActive, { passive: true });
    });

    setInterval(() => {
        const user = getCurrentUserFromSession();
        if (!user || !user.token) return;
        const idleMs = Date.now() - lastActivityAt;
        if (idleMs >= IDLE_TIMEOUT_MS) {
            logout('idle_timeout');
        } else if (!warned && idleMs >= (IDLE_TIMEOUT_MS - WARN_BEFORE_MS)) {
            warned = true;
            showBanner('For RA 10173 data security, you will be automatically signed out in 1 minute due to inactivity. Move your mouse or click to stay signed in.', 'info', 12000);
        }
    }, 10000);
}
window.startInactivitySessionMonitor = startInactivitySessionMonitor;

// ============================================================
// ADMINISTRATIVE AUDIT TRAIL VIEWER (ACADEMIC HEAD)
// ============================================================
window._auditTrailState = {
    logs: [],
    category: 'all',
    search: ''
};

function renderAuditTrailContent() {
    const tbody = document.getElementById('audit-trail-tbody');
    const countBadge = document.getElementById('audit-trail-count');
    const emptyEl = document.getElementById('audit-trail-empty');
    if (!tbody) return;

    const all = Array.isArray(window._auditTrailState.logs) ? window._auditTrailState.logs : [];
    const cat = (window._auditTrailState.category || 'all').toLowerCase();
    const q = (window._auditTrailState.search || '').toLowerCase().trim();

    const filtered = all.filter(item => {
        if (cat !== 'all' && String(item.category || '').toLowerCase() !== cat) return false;
        if (q) {
            const hay = `${item.actor_username || ''} ${item.actor_name || ''} ${item.actor_role || ''} ${item.action || ''} ${item.category || ''} ${item.target || ''} ${item.details || ''} ${item.ip_address || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    if (countBadge) countBadge.textContent = `${filtered.length} / ${all.length} events`;

    if (filtered.length === 0) {
        tbody.innerHTML = '';
        if (emptyEl) emptyEl.classList.remove('hidden');
        return;
    }
    if (emptyEl) emptyEl.classList.add('hidden');

    tbody.innerHTML = filtered.map(log => {
        const st = String(log.status || 'success').toLowerCase();
        const statusCls = st === 'denied'
            ? 'bg-amber-100 text-amber-800 border-amber-200'
            : st === 'failed'
                ? 'bg-rose-100 text-rose-800 border-rose-200'
                : 'bg-emerald-100 text-emerald-800 border-emerald-200';
        const roleCls = String(log.actor_role || '').toLowerCase().includes('head')
            ? 'bg-purple-100 text-purple-700'
            : String(log.actor_role || '').toLowerCase().includes('aide')
                ? 'bg-blue-100 text-blue-700'
                : 'bg-slate-100 text-slate-600';
        const ts = log.timestamp ? new Date(log.timestamp).toLocaleString() : '—';
        return `
            <tr class="hover:bg-slate-50 transition align-top">
                <td class="px-3 py-2.5 text-[11px] text-slate-500 whitespace-nowrap">${escapeHtml(ts)}</td>
                <td class="px-3 py-2.5">
                    <div class="text-xs font-bold text-slate-800">${escapeHtml(log.actor_username || 'system')}</div>
                    <span class="inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold mt-0.5 ${roleCls}">${escapeHtml(log.actor_role || 'System')}</span>
                </td>
                <td class="px-3 py-2.5">
                    <div class="text-[11px] font-bold text-slate-800 font-mono">${escapeHtml(log.action || '')}</div>
                    <div class="flex items-center gap-1 mt-0.5">
                        <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600">${escapeHtml(log.category || 'General')}</span>
                        <span class="px-1.5 py-0.5 rounded-full border text-[10px] font-bold uppercase ${statusCls}">${escapeHtml(st)}</span>
                    </div>
                </td>
                <td class="px-3 py-2.5 text-xs text-slate-700">
                    ${log.target ? `<div class="font-semibold text-slate-800">${escapeHtml(log.target)}</div>` : ''}
                    <div class="text-[11px] text-slate-500 leading-snug mt-0.5">${escapeHtml(log.details || '')}</div>
                </td>
                <td class="px-3 py-2.5 text-[11px] font-mono text-slate-400 whitespace-nowrap">${escapeHtml(log.ip_address || '—')}</td>
            </tr>
        `;
    }).join('');
}

async function refreshAuditTrail(silent = false) {
    const icon = document.getElementById('audit-refresh-icon');
    const statusEl = document.getElementById('audit-sync-status');
    if (!silent && icon) icon.classList.add('animate-spin');
    if (!silent && statusEl) statusEl.textContent = 'Syncing...';

    try {
        const data = await apiFetch('/api/audit-logs?limit=300');
        window._auditTrailState.logs = Array.isArray(data?.logs) ? data.logs : [];
        renderAuditTrailContent();
        if (statusEl) {
            const now = new Date();
            statusEl.textContent = `Live (${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })})`;
        }
    } catch (err) {
        console.warn('Audit trail fetch warning:', err);
        if (statusEl) statusEl.textContent = 'Unable to load';
    } finally {
        if (icon) icon.classList.remove('animate-spin');
    }
}
window.refreshAuditTrail = refreshAuditTrail;

function setAuditTrailCategory(cat) {
    window._auditTrailState.category = cat || 'all';
    document.querySelectorAll('[data-audit-cat]').forEach(btn => {
        const active = btn.dataset.auditCat === window._auditTrailState.category;
        btn.className = active
            ? 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#7f0000] text-white shadow-xs transition'
            : 'px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition';
    });
    renderAuditTrailContent();
}
window.setAuditTrailCategory = setAuditTrailCategory;

function filterAuditTrailSearch(val) {
    window._auditTrailState.search = val || '';
    renderAuditTrailContent();
}
window.filterAuditTrailSearch = filterAuditTrailSearch;

function exportAuditTrailCsv() {
    const rows = window._auditTrailState.logs || [];
    if (!rows.length) {
        return showBanner('No audit trail entries available to export.', 'error');
    }
    const headers = ['Timestamp', 'Actor Username', 'Actor Name', 'Role', 'Category', 'Action', 'Status', 'Target', 'Details', 'IP Address'];
    const escapeCsv = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csvLines = [
        headers.map(escapeCsv).join(','),
        ...rows.map(r => [
            r.timestamp, r.actor_username, r.actor_name, r.actor_role,
            r.category, r.action, r.status, r.target, r.details, r.ip_address
        ].map(escapeCsv).join(','))
    ];
    const blob = new Blob([csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PUP_PQ_Audit_Trail_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    logClientAuditEvent('AUDIT_LOG_EXPORTED', 'Data Export', a.download, `Exported ${rows.length} audit trail records to CSV.`);
    showBanner(`Exported ${rows.length} audit trail records to CSV.`, 'success');
}
window.exportAuditTrailCsv = exportAuditTrailCsv;

function openAuditTrailModal() {
    if (!isAcademicHeadUser()) {
        return showBanner('Only the Academic Head can view the Administrative Audit Trail.', 'error');
    }
    if (window._auditTrailPollInterval) {
        clearInterval(window._auditTrailPollInterval);
        window._auditTrailPollInterval = null;
    }
    window._auditTrailState.category = 'all';
    window._auditTrailState.search = '';

    const categories = [
        { key: 'all', label: 'All' },
        { key: 'Authentication', label: 'Auth' },
        { key: 'Faculty Management', label: 'Faculty' },
        { key: 'Scheduling', label: 'Scheduling' },
        { key: 'Program Resources', label: 'Programs' },
        { key: 'File Management', label: 'Files' },
        { key: 'User Management', label: 'Users' },
        { key: 'Account Recovery', label: 'Recovery' },
        { key: 'Approvals', label: 'Approvals' },
        { key: 'Data Export', label: 'Exports' },
        { key: 'Database Security', label: 'DB Backups' },
        { key: 'Security', label: 'Security' }
    ];

    openModal({
        title: 'Administrative Audit Trail',
        body: `
            <div class="space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <button type="button" onclick="closeModal(); setTimeout(openAccountSettingsMenuModal, 150)" class="flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-xl shadow-xs transition">
                        <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i> Return to Settings
                    </button>
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                            <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                            <span id="audit-sync-status">Live</span>
                        </span>
                        <span id="audit-trail-count" class="text-[11px] font-bold text-slate-500 bg-white border border-slate-200 px-2.5 py-1 rounded-full">0 events</span>
                        <button type="button" onclick="refreshAuditTrail(false)" class="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950 bg-white hover:bg-slate-100 border border-slate-200 px-2.5 py-1.5 rounded-xl transition">
                            <i id="audit-refresh-icon" data-lucide="refresh-cw" class="w-3.5 h-3.5"></i> Refresh
                        </button>
                        <button type="button" onclick="exportAuditTrailCsv()" class="inline-flex items-center gap-1 text-xs font-bold text-white bg-[#7f0000] hover:bg-[#660000] px-3 py-1.5 rounded-xl transition">
                            <i data-lucide="download" class="w-3.5 h-3.5"></i> Export CSV
                        </button>
                    </div>
                </div>

                <div class="space-y-2.5">
                    <input type="text" oninput="filterAuditTrailSearch(this.value)" placeholder="Search by username, action, target, IP, or details..." class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]/30" />
                    <div class="flex flex-wrap gap-1.5">
                        ${categories.map(c => `
                            <button type="button" data-audit-cat="${c.key}" onclick="setAuditTrailCategory('${c.key}')" class="${c.key === 'all' ? 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#7f0000] text-white shadow-xs transition' : 'px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white text-slate-600 hover:bg-slate-100 border border-slate-200 transition'}">${c.label}</button>
                        `).join('')}
                    </div>
                </div>

                <div class="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                    <div class="max-h-96 overflow-auto">
                        <table class="w-full text-left border-collapse">
                            <thead class="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-bold text-slate-500 sticky top-0">
                                <tr>
                                    <th class="px-3 py-2.5">Timestamp</th>
                                    <th class="px-3 py-2.5">Actor</th>
                                    <th class="px-3 py-2.5">Action / Category</th>
                                    <th class="px-3 py-2.5">Target &amp; Details</th>
                                    <th class="px-3 py-2.5">IP</th>
                                </tr>
                            </thead>
                            <tbody id="audit-trail-tbody" class="divide-y divide-slate-100"></tbody>
                        </table>
                        <div id="audit-trail-empty" class="hidden py-10 text-center text-xs text-slate-400">
                            No matching administrative audit events recorded yet.
                        </div>
                    </div>
                </div>
                <p class="text-[11px] text-slate-500">Audit records are append-only and retained to comply with institutional accountability and RA 10173 (Data Privacy Act of 2012) IRR Rule VI security standards.</p>
            </div>
        `,
        submitLabel: null,
        cancelLabel: 'Close'
    });

    refreshAuditTrail(false);
    window._auditTrailPollInterval = setInterval(() => {
        if (document.getElementById('audit-trail-tbody')) {
            refreshAuditTrail(true);
        } else {
            clearInterval(window._auditTrailPollInterval);
            window._auditTrailPollInterval = null;
        }
    }, 6000);
}
window.openAuditTrailModal = openAuditTrailModal;

// ============================================================
// DATA PRIVACY ACT OF 2012 (RA 10173) NOTICE & COMPLIANCE MODAL
// ============================================================
function openDataPrivacyNoticeModal() {
    openModal({
        title: 'Data Privacy Notice — Republic Act No. 10173',
        body: `
            <div class="space-y-4 text-xs text-slate-700 leading-relaxed">
                <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-emerald-950">
                    <p class="font-bold text-sm flex items-center gap-2">
                        <i data-lucide="shield-check" class="w-4 h-4 text-emerald-700"></i>
                        Polytechnic University of the Philippines — Parañaque City Campus
                    </p>
                    <p class="mt-1">This Workload &amp; Scheduling Management System complies with the <strong>Data Privacy Act of 2012 (Republic Act No. 10173)</strong> and its Implementing Rules and Regulations (IRR).</p>
                </div>

                <div class="space-y-2">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-900">1. Personal &amp; Sensitive Personal Information Collected</h4>
                    <p>To manage official academic workloads, timetables, and payroll verification, the system processes faculty names, institutional/personal email addresses, educational attainment, PRC license numbers, specializations, teaching preferences, compensation rates, and authorized administrator account credentials.</p>
                </div>

                <div class="space-y-2">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-900">2. Purpose &amp; Lawful Basis of Processing</h4>
                    <p>Information is processed strictly for legitimate educational administration: assigning teaching loads, verifying subject qualifications, generating official PUP workload/timetable reports, and dispatching schedule notifications to faculty and section officers.</p>
                </div>

                <div class="space-y-2">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-900">3. Technical &amp; Organizational Security Safeguards</h4>
                    <ul class="list-disc pl-5 space-y-1">
                        <li><strong>Authentication &amp; RBAC:</strong> Authenticated JWT sessions are strictly required before viewing confidential faculty or scheduling data. Administrative operations are restricted to the <strong>Academic Head</strong>.</li>
                        <li><strong>Data Minimization &amp; Masking:</strong> Sensitive compensation rates and PRC license numbers are automatically masked/restricted for non-Head accounts.</li>
                        <li><strong>Credential &amp; Session Security:</strong> Passwords are hashed using bcrypt, enforce strong complexity rules, are protected by server-side brute-force lockout, and sessions auto-expire after 15 minutes of inactivity.</li>
                        <li><strong>Zero Persistent Device PII:</strong> Confidential records are never stored permanently in browser localStorage and are purged immediately upon logout or tab closure.</li>
                        <li><strong>Immutable Audit Trail:</strong> Logins, record updates, file operations, and data exports are logged for accountability under RA 10173 IRR Rule VI.</li>
                    </ul>
                </div>

                <div class="space-y-2">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-900">4. Data Retention &amp; Your Rights as a Data Subject (Sec. 16)</h4>
                    <p>Academic records are retained only for the duration required by PUP academic and auditing policies, after which they are securely archived or disposed of. Data subjects hold the right to be informed, to access, to rectify inaccurate data, to object, and to request erasure or blocking of records through the <strong>Academic Head Office</strong> or the <strong>PUP Data Protection Officer (dpo@pup.edu.ph)</strong>.</p>
                </div>
            </div>
        `,
        submitLabel: null,
        cancelLabel: 'I Understand'
    });
}
window.openDataPrivacyNoticeModal = openDataPrivacyNoticeModal;

// ============================================================
// PHASE 5: DATABASE BACKUP, RESTORATION DRILL & RECOVERY MODAL
// ============================================================
window._loadedBackupSnapshot = null;

function openDatabaseBackupModal() {
    if (!isAcademicHeadUser()) {
        showBanner('Only the Academic Head can manage database backups and restoration.', 'error');
        return;
    }
    window._loadedBackupSnapshot = null;

    openModal({
        title: 'Database Backup & Recovery (Firestore)',
        body: `
            <div class="space-y-4 text-xs text-slate-700">
                <div class="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-3">
                    <button type="button" onclick="closeModal(); setTimeout(openAccountSettingsMenuModal, 150)" class="flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white border border-slate-200 px-3 py-1.5 rounded-xl shadow-xs transition">
                        <i data-lucide="arrow-left" class="w-3.5 h-3.5"></i> Return to Settings
                    </button>
                    <span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                        <i data-lucide="shield-check" class="w-3.5 h-3.5"></i> SHA-256 Verified
                    </span>
                </div>

                <!-- 1. Export Live Backup -->
                <div class="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
                    <div class="flex items-start justify-between gap-3">
                        <div>
                            <h4 class="text-sm font-bold text-slate-900">1. Download Cloud Firestore Backup</h4>
                            <p class="text-[11px] text-slate-500 mt-0.5">Exports faculty, rooms, programs, subjects, sections, workloads, settings, approvals, and audit records into a SHA-256 checksummed JSON snapshot (excludes user password hashes for least-privilege security).</p>
                        </div>
                    </div>
                    <button id="btn-download-db-backup" type="button" onclick="downloadVerifiedDatabaseBackup()" class="w-full py-2.5 px-4 rounded-xl bg-[#7f0000] hover:bg-[#660000] text-white text-xs font-bold flex items-center justify-center gap-2 transition">
                        <i data-lucide="download" class="w-4 h-4"></i> Download Verified Database Snapshot (.JSON)
                    </button>
                </div>

                <!-- 2. Test Restoration (Non-Destructive Drill) -->
                <div class="rounded-2xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                    <div>
                        <h4 class="text-sm font-bold text-slate-900">2. Verify Backup &amp; Run Restoration Drill</h4>
                        <p class="text-[11px] text-slate-600 mt-0.5">Load a saved backup file to validate its SHA-256 checksum, compare document counts against live Firestore, and execute a <strong>safe non-destructive round-trip restore test</strong> in an isolated verification namespace.</p>
                    </div>
                    <input id="db-backup-file-input" type="file" accept=".json,application/json" onchange="handleBackupFileSelectForDrill(this)" class="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-blue-700 file:text-white hover:file:bg-blue-800 cursor-pointer" />
                    <div id="db-backup-selected-info" class="hidden text-[11px] font-semibold text-blue-900 bg-white border border-blue-200 rounded-xl p-2.5"></div>
                    <button id="btn-run-restore-drill" type="button" onclick="runDatabaseRestoreDrill()" disabled class="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center justify-center gap-2 transition">
                        <i data-lucide="check-circle-2" class="w-4 h-4"></i> Test Backup Restoration (Safe Drill)
                    </button>
                    <div id="db-restore-drill-report" class="hidden rounded-xl border p-3 text-[11px] space-y-2"></div>
                </div>

                <!-- 3. Emergency Disaster Recovery -->
                <div class="rounded-2xl border border-red-200 bg-red-50/50 p-4 space-y-2.5">
                    <div>
                        <h4 class="text-sm font-bold text-red-950">3. Emergency Academic Data Recovery</h4>
                        <p class="text-[11px] text-red-900/80 mt-0.5">Restores core academic collections (faculty, rooms, programs, workloads, school years, settings, request history) from the verified backup loaded above. User accounts and immutable audit logs are preserved.</p>
                    </div>
                    <div class="flex flex-col sm:flex-row gap-2">
                        <input id="db-restore-confirm-input" type="text" placeholder='Type RESTORE to confirm' class="flex-1 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-red-400" />
                        <button id="btn-execute-db-restore" type="button" onclick="executeConfirmedDatabaseRestore()" disabled class="px-4 py-2 rounded-xl bg-red-700 hover:bg-red-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold transition whitespace-nowrap">
                            Restore Database
                        </button>
                    </div>
                </div>
            </div>
        `,
        submitLabel: null,
        cancelLabel: 'Close'
    });
}
window.openDatabaseBackupModal = openDatabaseBackupModal;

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

        const res = await fetch(`${API_BASE}/api/database/backup`, { headers, cache: 'no-store' });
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
    } catch (err) {
        console.error('Database backup download failed:', err);
        showBanner(err?.message || 'Failed to download database backup.', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i data-lucide="download" class="w-4 h-4"></i> Download Verified Database Snapshot (.JSON)';
            if (window.lucide) window.lucide.createIcons();
        }
    }
}
window.downloadVerifiedDatabaseBackup = downloadVerifiedDatabaseBackup;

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
    if (!confirm('Restore core academic collections (faculty, rooms, programs, workloads, school years, settings) from this verified backup?')) {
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
                confirmText: 'RESTORE'
            })
        });
        if (!result || !result.success) {
            throw new Error(result?.error || 'Database restore failed.');
        }
        if (typeof loadSavedState === 'function') {
            await loadSavedState();
        }
        showBanner(`Database restored successfully (${result.restoredDocs} documents). Reloading view...`, 'success');
        setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
        showBanner(err?.message || 'Failed to restore database.', 'error');
        if (restoreBtn) {
            restoreBtn.disabled = false;
            restoreBtn.textContent = 'Restore Database';
        }
    }
}
window.executeConfirmedDatabaseRestore = executeConfirmedDatabaseRestore;

document.addEventListener('DOMContentLoaded', initApp);
// ✅ End of file. No extra brackets here.
