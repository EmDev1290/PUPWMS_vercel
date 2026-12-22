const knex = require('../config/database');
const {
    isAcademicHeadRole,
    validateStrongPassword,
    generateRecoveryId,
    applyPrivacyMinimizationToFaculty,
    ensureMySqlAuditTable,
    logAuditEvent,
    invalidateUserSessionCache,
    ALLOWED_REQUEST_TYPES
} = require('../utils/security');

const isText = (value, maxLength) => typeof value === 'string'
    && value.trim().length > 0
    && value.length <= maxLength;
const isOptionalText = (value, maxLength) => value === undefined || value === null || (typeof value === 'string' && value.length <= maxLength);
const isPositiveInteger = value => Number.isInteger(Number(value)) && Number(value) > 0;
const isPositiveNumber = value => !isNaN(Number(value)) && Number(value) > 0;
const isNonNegativeInteger = value => Number.isInteger(Number(value)) && Number(value) >= 0;
const isNonNegativeNumber = value => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value)) && Number(value) >= 0;
const getSubjectHours = body => {
    const hasComponents = body.lec_units !== undefined || body.lab_units !== undefined || body.lec !== undefined || body.lab !== undefined;
    const lec = hasComponents ? Number(body.lec_units ?? body.lec ?? 0) : Number(body.units);
    const lab = hasComponents ? Number(body.lab_units ?? body.lab ?? 0) : 0;
    return { lec, lab, units: lec + lab };
};
const getYearLevelForSection = section => {
    if (String(section || '').includes('1-')) return '1st Year';
    if (String(section || '').includes('2-')) return '2nd Year';
    if (String(section || '').includes('3-')) return '3rd Year';
    if (String(section || '').includes('4-')) return '4th Year';
    return '1st Year';
};
const isValidSemester = value => ['1', '2', '3', '1st Semester', '2nd Semester', 'Summer Term', 'Summer Semester', 'Summer', 'Bridging'].includes(String(value || '').trim());
const isValidId = value => /^[a-zA-Z0-9_\-]+$/.test(String(value));
const ALLOWED_ROLES = new Set(['Academic Head', 'Academic Aide']);
const ALLOWED_SETTINGS_KEYS = new Set([
    'signatory_prepared_by',
    'signatory_noted_by',
    'forgot_password_enabled',
    'forgot_password_require_approval',
    'schedule_locked'
]);
const VALID_DAYS = new Set(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
const ALLOWED_LOAD_TYPES = new Set([
    'Regular Load',
    'Part-Time Load',
    'Temporary Substitute Load',
    'Overload',
    'Regular',
    'Part-Time',
    'Substitute',
    'Temporary Substitute'
]);
const VALID_YEAR_LEVELS = new Set([
    '1st Year',
    '2nd Year',
    '3rd Year',
    '4th Year',
    '5th Year',
    'Bridging',
    'Graduate',
    'All'
]);
const isValidUsername = value => typeof value === 'string' && /^[a-zA-Z0-9._@-]{3,64}$/.test(value.trim());
const isValidEmail = value => typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) && value.trim().length <= 255;

function parseTimeToMinutesServer(t) {
    const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!m) return null;
    let h = Number(m[1]);
    const min = Number(m[2]);
    const period = m[3].toUpperCase();
    if (h < 1 || h > 12 || min < 0 || min > 59) return null;
    if (period === 'PM' && h !== 12) h += 12;
    if (period === 'AM' && h === 12) h = 0;
    return h * 60 + min;
}

function parseTimeRangeServer(rangeStr) {
    const parts = String(rangeStr || '').split(' - ');
    if (parts.length !== 2) return null;
    const start = parseTimeToMinutesServer(parts[0]);
    let end = parseTimeToMinutesServer(parts[1]);
    if (start === null || end === null) return null;
    if (end === 0 && start > 0) end = 1440;
    if (end <= start) return null;
    return { start, end };
}

function normalizeSemesterKeyServer(sem) {
    const s = String(sem || '1').trim().toLowerCase();
    if (s === '1' || s.includes('1st') || s.includes('first')) return '1';
    if (s === '2' || s.includes('2nd') || s.includes('second')) return '2';
    if (s === '3' || s.includes('summer')) return '3';
    return s;
}

async function isScheduleLockedServer() {
    let locked = false;
    if (knex.isMySqlAvailable() !== false) {
        try {
            const hasTable = await knex.schema.hasTable('settings');
            if (hasTable) {
                const row = await knex('settings').where({ key: 'schedule_locked' }).first();
                if (row) locked = String(row.value) === 'true';
            }
        } catch (_) {
            knex.setMySqlUnavailable();
        }
    }
    if (!locked) {
        try {
            const { db } = require('../config/firestore');
            const doc = await db.collection('settings').doc('general').get();
            if (doc.exists) {
                locked = String(doc.data()?.schedule_locked) === 'true';
            }
        } catch (_) { }
    }
    return locked;
}

const resolveProgramDoc = async (db, sanitizeDocId, programName) => {
    const trimmed = String(programName || '').trim();
    const sanitizedId = sanitizeDocId(trimmed);
    const canonicalRef = db.collection('programs').doc(sanitizedId);
    const canonicalSnap = await canonicalRef.get();

    const legacyRef = (trimmed && trimmed !== sanitizedId && !trimmed.includes('/'))
        ? db.collection('programs').doc(trimmed)
        : null;
    const legacySnap = legacyRef ? await legacyRef.get().catch(() => null) : null;

    if (!canonicalSnap.exists && (!legacySnap || !legacySnap.exists)) {
        const byNameSnap = await db.collection('programs').where('name', '==', trimmed).limit(1).get().catch(() => null);
        if (byNameSnap && !byNameSnap.empty) {
            const foundDoc = byNameSnap.docs[0];
            const foundData = foundDoc.data() || {};
            return {
                ref: foundDoc.ref,
                data: {
                    ...foundData,
                    name: foundData.name || trimmed,
                    sections: Array.isArray(foundData.sections) ? foundData.sections : [],
                    subjects: Array.isArray(foundData.subjects) ? foundData.subjects : []
                },
                exists: true,
                legacyRef: null
            };
        }
    }

    const baseData = canonicalSnap.exists ? (canonicalSnap.data() || {}) : {};
    const legacyData = (legacySnap && legacySnap.exists) ? (legacySnap.data() || {}) : null;

    const sectionsSet = new Set([
        ...(Array.isArray(baseData.sections) ? baseData.sections : []),
        ...(Array.isArray(legacyData?.sections) ? legacyData.sections : [])
    ].map(s => String(s || '').trim()).filter(Boolean));

    const combinedSubjects = [];
    const seenSubjects = new Set();
    const pushSub = (sub) => {
        if (!sub || !sub.subject_name) return;
        const key = `${String(sub.year_level || '').trim().toLowerCase()}::${String(sub.semester || '').trim().toLowerCase()}::${String(sub.subject_name || '').trim().toLowerCase()}`;
        if (!seenSubjects.has(key)) {
            seenSubjects.add(key);
            combinedSubjects.push(sub);
        }
    };
    (Array.isArray(baseData.subjects) ? baseData.subjects : []).forEach(pushSub);
    (Array.isArray(legacyData?.subjects) ? legacyData.subjects : []).forEach(pushSub);

    return {
        ref: canonicalRef,
        data: {
            ...(legacyData || {}),
            ...baseData,
            name: baseData.name || legacyData?.name || trimmed,
            sections: Array.from(sectionsSet),
            subjects: combinedSubjects
        },
        exists: canonicalSnap.exists || Boolean(legacySnap && legacySnap.exists),
        legacyRef: (legacySnap && legacySnap.exists) ? legacyRef : null
    };
};

const normalizeProgramCode = name => {
    if (!name) return '';
    const s = String(name).toUpperCase().trim();
    if (s.includes('INFORMATION TECHNOLOGY') || s === 'BSIT' || s === 'IT') return 'BSIT';
    if (s.includes('COMPUTER ENGINEERING') || s === 'BSCPE' || s === 'BSCP' || s === 'COE' || s === 'CPE') return 'BSCPE';
    if (s.includes('HOSPITALITY') || s === 'BSHM' || s === 'HM') return 'BSHM';
    if (s.includes('OFFICE ADMINISTRATION') || s === 'BSOA' || s === 'OA') return 'BSOA';
    if (s.includes('GENERAL EDUCATION') || s.includes('GEN-ED') || s.includes('GEN ED') || s === 'GENED') return 'GEN-ED';
    return s;
};

const matchesProgram = (assignedProgStr, targetProg) => {
    if (!assignedProgStr || !targetProg) return false;
    const targetCode = normalizeProgramCode(targetProg);
    const assignedCodes = String(assignedProgStr).split(',').map(p => normalizeProgramCode(p.trim()));
    return assignedCodes.includes(targetCode);
};

// 1. Initial State
exports.getInitialState = async (req, res) => {
    try {
        let roomRows = [];
        let facultyRows = [];
        let syRows = [];
        let progRows = [];
        let sectionRows = [];
        let subjectRows = [];
        let loadRows = [];
        let useFirestoreFallback = false;

        if (knex.isMySqlAvailable() === false) {
            useFirestoreFallback = true;
        } else {
            try {
                try {
                    const hasRateDay = await knex.schema.hasColumn('faculty', 'rate_per_day');
                    if (!hasRateDay) {
                        await knex.schema.alterTable('faculty', t => t.decimal('rate_per_day', 12, 2).defaultTo(0.00));
                    }
                    const hasRateMonth = await knex.schema.hasColumn('faculty', 'rate_per_month');
                    if (!hasRateMonth) {
                        await knex.schema.alterTable('faculty', t => t.decimal('rate_per_month', 12, 2).defaultTo(0.00));
                    }
                    const hasRateHour = await knex.schema.hasColumn('faculty', 'rate_per_hour');
                    if (!hasRateHour) {
                        await knex.schema.alterTable('faculty', t => t.decimal('rate_per_hour', 12, 2).defaultTo(0.00));
                    }
                } catch (schemaErr) { }

                roomRows = await knex('rooms').select('*');
                facultyRows = await knex('faculty').select('*');
                syRows = await knex('school_years').select('*');
                progRows = await knex('programs').select('*');
                sectionRows = await knex('program_sections').select('*');
                subjectRows = await knex('program_subjects').select('*');
                loadRows = await knex('loads').select('*');
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex database query failed, attempting Firestore fallback:', dbErr.message);
                useFirestoreFallback = true;
            }
        }

        if (useFirestoreFallback) {
            try {
                const { db } = require('../config/firestore');

                const [roomsSnap, facultySnap, loadsSnap, programsSnap, sySnap] = await Promise.all([
                    db.collection('rooms').get(),
                    db.collection('faculty').get(),
                    db.collection('loads').get(),
                    db.collection('programs').get(),
                    db.collection('school_years').get().catch(() => ({ docs: [] }))
                ]);

                roomRows = roomsSnap.docs.map(d => d.data());
                facultyRows = facultySnap.docs.map(d => d.data());
                loadRows = loadsSnap.docs.map(d => d.data());

                const seenProgramNames = new Set();
                const seenSections = new Set();
                const seenSubjects = new Set();

                const programMetaMap = {};
                programsSnap.docs.forEach(d => {
                    const data = d.data() || {};
                    const progName = String(data.name || d.id || '').trim();
                    if (!progName) return;
                    if (!seenProgramNames.has(progName)) {
                        seenProgramNames.add(progName);
                        progRows.push({ name: progName });
                    }
                    if (!programMetaMap[progName]) {
                        programMetaMap[progName] = {
                            activeCurriculum: String(data.activeCurriculum || '').trim() || 'Default Curriculum',
                            curriculums: {}
                        };
                    }
                    if (data.activeCurriculum) {
                        programMetaMap[progName].activeCurriculum = String(data.activeCurriculum).trim();
                    }
                    if (data.curriculums && typeof data.curriculums === 'object' && !Array.isArray(data.curriculums)) {
                        for (const [cName, cSubs] of Object.entries(data.curriculums)) {
                            if (Array.isArray(cSubs)) {
                                programMetaMap[progName].curriculums[cName] = cSubs;
                            }
                        }
                    }
                    (Array.isArray(data.sections) ? data.sections : []).forEach(sec => {
                        const trimmedSec = String(sec || '').trim();
                        const secKey = `${progName}::${trimmedSec}`;
                        if (trimmedSec && !seenSections.has(secKey)) {
                            seenSections.add(secKey);
                            sectionRows.push({ program_name: progName, section_name: trimmedSec });
                        }
                    });
                    (Array.isArray(data.subjects) ? data.subjects : []).forEach(sub => {
                        if (!sub || !sub.subject_name) return;
                        const subKey = `${progName}::${String(sub.year_level || '').trim()}::${String(sub.semester || '').trim()}::${String(sub.subject_name || '').trim()}`.toLowerCase();
                        if (!seenSubjects.has(subKey)) {
                            seenSubjects.add(subKey);
                            subjectRows.push({ ...sub, program_name: progName });
                        }
                    });
                });
                req._firestoreProgramMetaMap = programMetaMap;
                const sySet = new Set();
                sySnap.docs.forEach(d => {
                    const syName = String(d.data()?.name || d.id || '').trim();
                    if (syName) sySet.add(syName);
                });
                loadRows.forEach(l => {
                    if (l.sy) sySet.add(String(l.sy).trim());
                });
                if (sySet.size === 0) sySet.add('AY 2025-2026');
                syRows = Array.from(sySet).map(name => ({ name }));
            } catch (fsErr) {
                console.error('Firestore fallback failed:', fsErr.message);
            }
        }

        const isHeadCaller = isAcademicHeadRole(req.user);
        const facultyRegistry = facultyRows.map(row => applyPrivacyMinimizationToFaculty({
            id: row.id,
            name: row.name,
            email: row.email || '',
            baseDesignation: row.base_designation || '',
            program: row.program || '',
            employmentType: row.employment_type || '',
            classification: row.classification || '',
            classificationRank: row.classification_rank || '',
            active: row.active === 0 || row.active === false || row.active === '0' || row.active === 'false' ? false : true,
            educationalAttainment: {
                baccalaureate: row.baccalaureate || '',
                masters: row.masters || '',
                doctorate: row.doctorate || '',
                postBaccalaureate: row.post_baccalaureate || ''
            },
            licenseNumber: row.license_number || '',
            specialization: row.specialization || '',
            nationalCertificate: row.national_certificate || '',
            courseHandle: {
                genEd: row.gen_ed || '',
                coreSubject: row.core_subject || '',
                professionalSubject: row.professional_subject || '',
                technicalSubject: row.technical_subject || ''
            },
            research: {
                production: row.research_production || '0',
                presentation: row.research_presentation || '0',
                publication: row.research_publication || '0',
                citation: row.research_citation || '0'
            },
            extension: row.extension || '',
            natureOfAppointment: row.nature_of_appointment || '',
            preferredSubjects: row.preferred_subjects || '',
            preferredTimes: row.preferred_times || '',
            remarks: row.remarks || '',
            ratePerDay: row.rate_per_day !== undefined && row.rate_per_day !== null ? Number(row.rate_per_day) : 0,
            ratePerMonth: row.rate_per_month !== undefined && row.rate_per_month !== null ? Number(row.rate_per_month) : 0,
            ratePerHour: row.rate_per_hour !== undefined && row.rate_per_hour !== null ? Number(row.rate_per_hour) : 0
        }, isHeadCaller));

        const schoolYears = syRows.map(r => r.name);
        const rooms = roomRows.map(r => ({ name: r.name, building: r.building }));
        const buildings = [...new Set(roomRows.map(r => r.building))];

        const groupRawSubjects = (rawList) => {
            const grouped = {};
            const bridging = [];
            (Array.isArray(rawList) ? rawList : []).forEach(s => {
                if (!s || !s.subject_name) return;
                const hasComponentHours = (s.lec_units !== undefined && s.lec_units !== null)
                    || (s.lab_units !== undefined && s.lab_units !== null)
                    || (s.lec !== undefined && s.lec !== null)
                    || (s.lab !== undefined && s.lab !== null);
                const lecUnits = hasComponentHours ? (Number(s.lec_units ?? s.lec ?? 0) || 0) : (Number(s.units) || 0);
                const labUnits = hasComponentHours ? (Number(s.lab_units ?? s.lab ?? 0) || 0) : 0;
                const totalUnits = (lecUnits + labUnits) > 0 ? (lecUnits + labUnits) : (Number(s.units) || 0);
                const subject = {
                    name: s.subject_name,
                    lec_units: lecUnits,
                    lab_units: labUnits,
                    units: totalUnits,
                    is_bridging: !!s.is_bridging
                };
                const semKey = s.semester || (subject.is_bridging ? 'Bridging' : '1st Semester');
                const yearKey = s.year_level || '1st Year';
                if (!grouped[yearKey]) grouped[yearKey] = {};
                if (!grouped[yearKey][semKey]) grouped[yearKey][semKey] = [];
                grouped[yearKey][semKey].push(subject);
                if (subject.is_bridging) bridging.push(subject);
            });
            return { subjects: grouped, bridgingSubjects: bridging };
        };

        const fsProgMeta = req._firestoreProgramMetaMap || {};
        const programs = {};
        progRows.forEach(p => {
            const progName = p.name;
            const sections = [...new Set(sectionRows.filter(s => s.program_name === progName).map(s => s.section_name))];
            const profs = facultyRows.filter(f => matchesProgram(f.program, progName)).map(f => f.name);

            const progSubs = subjectRows.filter(s => s.program_name === progName);
            const activeGrouped = groupRawSubjects(progSubs);

            const meta = fsProgMeta[progName] || {};
            const activeCurriculum = meta.activeCurriculum || 'Default Curriculum';
            const curriculums = {};
            if (meta.curriculums && Object.keys(meta.curriculums).length > 0) {
                for (const [cName, rawSubs] of Object.entries(meta.curriculums)) {
                    curriculums[cName] = groupRawSubjects(rawSubs).subjects;
                }
            }
            if (!curriculums[activeCurriculum]) {
                curriculums[activeCurriculum] = activeGrouped.subjects;
            }

            programs[progName] = {
                profs,
                sections,
                subjects: activeGrouped.subjects,
                bridgingSubjects: activeGrouped.bridgingSubjects,
                activeCurriculum,
                curriculums
            };
        });

        const loads = loadRows.map(l => ({
            id: Number(l.id),
            prof: l.prof,
            sub: l.sub,
            units: Number(l.units),
            component_type: l.component_type || 'Lec',
            loadType: l.load_type,
            sec: l.sec,
            room: l.room,
            building: l.building,
            day: l.day,
            time: l.time,
            sy: l.sy,
            program: l.program,
            semester: l.semester || '1'
        }));

        res.json({
            facultyRegistry,
            db: {
                schoolYears,
                rooms,
                buildings,
                programs,
                loads,
                noClassDays: {}
            }
        });
    } catch (err) {
        console.error('Error fetching initial state:', err);
        res.status(500).json({ error: 'Failed to fetch database state' });
    }
};

// 2. Rooms
exports.createRoom = async (req, res) => {
    try {
        const { name, building } = req.body;
        if (!isText(name, 100) || !isText(building, 100)) {
            return res.status(400).json({ error: 'Room name and building must be valid text values' });
        }
        const roomData = { name: name.trim(), building: building.trim() };
        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('rooms').insert(roomData).onConflict('name').merge();
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex create room failed:', dbErr.message);
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            await db.collection('rooms').doc(sanitizeDocId(roomData.name)).set(roomData, { merge: true });
        } catch (fsErr) { }

        await logAuditEvent(req, {
            action: 'ROOM_SAVED',
            category: 'Room Management',
            target: `${roomData.building} - ${roomData.name}`,
            details: `Added/updated room "${roomData.name}" in building "${roomData.building}".`
        });

        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.deleteRoom = async (req, res) => {
    try {
        const { name } = req.body;
        if (!isText(name, 100)) return res.status(400).json({ error: 'Room name is invalid' });
        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('rooms').where({ name }).del();
            } catch (dbErr) {
                knex.setMySqlUnavailable();
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const trimmedName = name.trim();
            const safeRoomId = sanitizeDocId(trimmedName);
            await db.collection('rooms').doc(safeRoomId).delete().catch(() => { });
            if (trimmedName !== safeRoomId && !trimmedName.includes('/')) {
                await db.collection('rooms').doc(trimmedName).delete().catch(() => { });
            }
            const byNameSnap = await db.collection('rooms').where('name', '==', trimmedName).get().catch(() => null);
            if (byNameSnap && !byNameSnap.empty) {
                await Promise.all(byNameSnap.docs.map(d => d.ref.delete()));
            }
        } catch (fsErr) { }

        await logAuditEvent(req, {
            action: 'ROOM_DELETED',
            category: 'Room Management',
            target: name,
            details: `Deleted room "${name}".`
        });

        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

// 2.5. School Years API
exports.getSchoolYears = async (req, res) => {
    try {
        let syNames = [];
        if (knex.isMySqlAvailable() !== false) {
            try {
                const rows = await knex('school_years').select('*');
                syNames = rows.map(r => r.name);
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        if (syNames.length === 0) {
            try {
                const { db } = require('../config/firestore');
                const [sySnap, loadsSnap] = await Promise.all([
                    db.collection('school_years').get().catch(() => ({ docs: [] })),
                    db.collection('loads').get().catch(() => ({ docs: [] }))
                ]);
                const set = new Set();
                sySnap.docs.forEach(d => {
                    const name = String(d.data()?.name || d.id || '').trim();
                    if (name) set.add(name);
                });
                loadsSnap.docs.forEach(d => {
                    if (d.data().sy) set.add(String(d.data().sy).trim());
                });
                if (set.size === 0) set.add('AY 2025-2026');
                syNames = Array.from(set);
            } catch (fsErr) {
                syNames = ['AY 2025-2026'];
            }
        }
        res.json(syNames);
    } catch (err) {
        console.error('Error fetching school years:', err);
        res.json(['AY 2025-2026']);
    }
};

exports.createSchoolYear = async (req, res) => {
    try {
        const { name } = req.body;
        if (!name || typeof name !== 'string' || !name.trim()) {
            return res.status(400).json({ error: 'Valid academic year name is required' });
        }
        const trimmedName = name.trim();
        let mysqlSaved = false;
        let firestoreSaved = false;
        let lastErr = null;
        if (knex.isMySqlAvailable() !== false) {
            try {
                const hasTable = await knex.schema.hasTable('school_years');
                if (!hasTable) {
                    await knex.schema.createTable('school_years', table => {
                        table.string('name', 100).primary();
                    });
                }
                await knex('school_years').insert({ name: trimmedName }).onConflict('name').ignore();
                mysqlSaved = true;
            } catch (err) {
                knex.setMySqlUnavailable();
                lastErr = err;
            }
        }
        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            await db.collection('school_years').doc(sanitizeDocId(trimmedName)).set({ name: trimmedName }, { merge: true });
            firestoreSaved = true;
        } catch (fsErr) {
            lastErr = fsErr;
            console.error('Firestore create school year failed:', fsErr.message);
        }
        if (!mysqlSaved && !firestoreSaved) {
            return res.status(500).json({ error: lastErr?.message || 'Failed to save academic year' });
        }
        await logAuditEvent(req, {
            action: 'SCHOOL_YEAR_ADDED',
            category: 'Program Resources',
            target: trimmedName,
            details: `Created Academic Year "${trimmedName}".`
        });
        res.json({ success: true, name: trimmedName });
    } catch (err) {
        console.error('Error creating school year:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.deleteSchoolYear = async (req, res) => {
    try {
        const name = req.params?.name || req.body?.name;
        if (!name || typeof name !== 'string' || !name.trim()) {
            return res.status(400).json({ error: 'Valid academic year name is required' });
        }
        const trimmedName = decodeURIComponent(name).trim();
        let mysqlSaved = false;
        let firestoreSaved = false;
        let lastErr = null;
        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('school_years').where({ name: trimmedName }).del();
                mysqlSaved = true;
            } catch (err) {
                knex.setMySqlUnavailable();
                lastErr = err;
            }
        }
        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const sanitizedId = sanitizeDocId(trimmedName);
            await db.collection('school_years').doc(sanitizedId).delete().catch(() => { });
            if (trimmedName !== sanitizedId && !trimmedName.includes('/')) {
                await db.collection('school_years').doc(trimmedName).delete().catch(() => { });
            }
            const byNameSnap = await db.collection('school_years').where('name', '==', trimmedName).get().catch(() => null);
            if (byNameSnap && !byNameSnap.empty) {
                await Promise.all(byNameSnap.docs.map(doc => doc.ref.delete()));
            }
            firestoreSaved = true;
        } catch (fsErr) {
            lastErr = fsErr;
            console.error('Firestore delete school year failed:', fsErr.message);
        }
        if (!mysqlSaved && !firestoreSaved) {
            return res.status(500).json({ error: lastErr?.message || 'Failed to delete academic year' });
        }
        await logAuditEvent(req, {
            action: 'SCHOOL_YEAR_DELETED',
            category: 'Program Resources',
            target: trimmedName,
            details: `Deleted Academic Year "${trimmedName}".`
        });
        res.json({ success: true });
    } catch (err) {
        console.error('Error deleting school year:', err);
        res.status(500).json({ error: err.message });
    }
};

// 3. Faculty
exports.createFaculty = async (req, res) => {
    try {
        const f = req.body;
        if (!f || !isText(f.id, 100) || !isText(f.name, 255)) {
            return res.status(400).json({ error: 'Faculty ID and name must be valid text values' });
        }
        if (!isOptionalText(f.program, 100) || !isOptionalText(f.employmentType, 100)
            || !isOptionalText(f.classification, 100) || !isOptionalText(f.specialization, 255)) {
            return res.status(400).json({ error: 'Faculty fields exceed their allowed lengths' });
        }
        if (f.email && String(f.email).trim() !== '' && !isValidEmail(String(f.email))) {
            return res.status(400).json({ error: 'Faculty email address is invalid' });
        }
        if ((f.ratePerDay !== undefined && f.ratePerDay !== '' && !isNonNegativeNumber(f.ratePerDay))
            || (f.ratePerMonth !== undefined && f.ratePerMonth !== '' && !isNonNegativeNumber(f.ratePerMonth))
            || (f.ratePerHour !== undefined && f.ratePerHour !== '' && !isNonNegativeNumber(f.ratePerHour))) {
            return res.status(400).json({ error: 'Faculty compensation rates must be valid non-negative numbers' });
        }
        const mapped = {
            id: f.id.trim(),
            name: f.name.trim(),
            base_designation: f.baseDesignation || '',
            program: f.program || '',
            employment_type: f.employmentType || '',
            classification: f.classification || '',
            classification_rank: f.classificationRank || '',
            active: f.active === undefined ? true : !!f.active,
            baccalaureate: f.educationalAttainment?.baccalaureate || '',
            masters: f.educationalAttainment?.masters || '',
            doctorate: f.educationalAttainment?.doctorate || '',
            post_baccalaureate: f.educationalAttainment?.postBaccalaureate || '',
            license_number: f.licenseNumber || '',
            specialization: f.specialization || '',
            national_certificate: f.nationalCertificate || '',
            gen_ed: f.courseHandle?.genEd || '',
            core_subject: f.courseHandle?.coreSubject || '',
            professional_subject: f.courseHandle?.professionalSubject || '',
            technical_subject: f.courseHandle?.technicalSubject || '',
            research_production: f.research?.production || '0',
            research_presentation: f.research?.presentation || '0',
            research_publication: f.research?.publication || '0',
            research_citation: f.research?.citation || '0',
            extension: f.extension || '',
            nature_of_appointment: f.natureOfAppointment || '',
            preferred_subjects: f.preferredSubjects || '',
            preferred_times: f.preferredTimes || '',
            remarks: f.remarks || ''
        };
        mapped.email = f.email ? String(f.email).trim() : '';
        mapped.rate_per_day = f.ratePerDay !== undefined && f.ratePerDay !== '' ? parseFloat(f.ratePerDay) || 0 : 0;
        mapped.rate_per_month = f.ratePerMonth !== undefined && f.ratePerMonth !== '' ? parseFloat(f.ratePerMonth) || 0 : 0;
        mapped.rate_per_hour = f.ratePerHour !== undefined && f.ratePerHour !== '' ? parseFloat(f.ratePerHour) || 0 : 0;

        if (knex.isMySqlAvailable() !== false) {
            try {
                const hasEmailCol = await knex.schema.hasColumn('faculty', 'email');
                if (!hasEmailCol) {
                    try {
                        await knex.schema.alterTable('faculty', t => t.string('email', 255).defaultTo(''));
                    } catch (colErr) { }
                }
                const hasRateDayCol = await knex.schema.hasColumn('faculty', 'rate_per_day');
                if (!hasRateDayCol) {
                    try {
                        await knex.schema.alterTable('faculty', t => t.decimal('rate_per_day', 12, 2).defaultTo(0.00));
                    } catch (colErr) { }
                }
                const hasRateMonthCol = await knex.schema.hasColumn('faculty', 'rate_per_month');
                if (!hasRateMonthCol) {
                    try {
                        await knex.schema.alterTable('faculty', t => t.decimal('rate_per_month', 12, 2).defaultTo(0.00));
                    } catch (colErr) { }
                }
                const hasRateHourCol = await knex.schema.hasColumn('faculty', 'rate_per_hour');
                if (!hasRateHourCol) {
                    try {
                        await knex.schema.alterTable('faculty', t => t.decimal('rate_per_hour', 12, 2).defaultTo(0.00));
                    } catch (colErr) { }
                }
                await knex('faculty').insert(mapped).onConflict('id').merge();
            } catch (knexErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex save faculty failed, saving to Firestore:', knexErr.message);
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            await db.collection('faculty').doc(sanitizeDocId(mapped.id)).set(mapped, { merge: true });
            await logAuditEvent(req, {
                action: 'FACULTY_SAVED',
                category: 'Faculty Management',
                target: mapped.name,
                details: `Saved faculty profile "${mapped.name}" (${mapped.program || 'No program'}, ${mapped.classification || mapped.employment_type || 'N/A'}).`
            });
            return res.json({ success: true });
        } catch (fsErr) {
            console.warn('Firestore save faculty warning:', fsErr.message);
            return res.json({ success: true });
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.deleteFaculty = async (req, res) => {
    try {
        const { id } = req.params;
        if (!isText(id, 100)) return res.status(400).json({ error: 'Invalid faculty ID' });
        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('faculty').where({ id }).del();
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex delete faculty failed:', dbErr.message);
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const safeFacultyId = sanitizeDocId(id);
            await db.collection('faculty').doc(safeFacultyId).delete().catch(() => { });
            if (String(id) !== safeFacultyId && !String(id).includes('/')) {
                await db.collection('faculty').doc(String(id)).delete().catch(() => { });
            }
        } catch (fsErr) {
            console.warn('Firestore delete faculty warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: 'FACULTY_DELETED',
            category: 'Faculty Management',
            target: id,
            details: `Permanently deleted faculty record ID "${id}".`
        });

        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.updateFacultyStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { active } = req.body;
        if (!isText(id, 100) || typeof active !== 'boolean') {
            return res.status(400).json({ error: 'Faculty ID and active status are invalid' });
        }

        const nextActive = Boolean(active);
        let deletedLoads = 0;

        if (knex.isMySqlAvailable() !== false) {
            try {
                const faculty = await knex('faculty').where({ id }).first();
                if (faculty) {
                    await knex.transaction(async trx => {
                        await trx('faculty').where({ id }).update({ active: nextActive });
                        if (!nextActive) {
                            deletedLoads = await trx('loads').where({ prof: faculty.name }).del();
                        }
                    });
                }
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex update faculty status failed:', dbErr.message);
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const safeFacultyId = sanitizeDocId(id);
            const facRef = db.collection('faculty').doc(safeFacultyId);
            const facDoc = await facRef.get().catch(() => null);
            const facultyName = facDoc && facDoc.exists ? String(facDoc.data()?.name || '').trim() : '';
            await facRef.set({ active: nextActive }, { merge: true });

            // Phase 5 Database Consistency: when deactivating a faculty member in Firestore,
            // remove their assigned loads so inactive faculty never remain on active timetables.
            if (!nextActive && facultyName) {
                const profLoadsSnap = await db.collection('loads').where('prof', '==', facultyName).get().catch(() => null);
                if (profLoadsSnap && !profLoadsSnap.empty) {
                    const batch = db.batch();
                    profLoadsSnap.docs.forEach(d => batch.delete(d.ref));
                    await batch.commit();
                    deletedLoads = Math.max(deletedLoads, profLoadsSnap.size);
                }
            }
        } catch (fsErr) {
            console.warn('Firestore update faculty status warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: 'FACULTY_STATUS_UPDATED',
            category: 'Faculty Management',
            target: id,
            details: `Changed faculty status to ${nextActive ? 'Active' : 'Inactive'}${deletedLoads ? ` (${deletedLoads} loads removed)` : ''}.`
        });

        res.json({ success: true, id, active: nextActive, deletedLoads });
    } catch (err) {
        console.error('Error updating faculty status:', err);
        res.status(500).json({ error: err.message });
    }
};

const parseJsonField = value => {
    if (!value) return {};
    try {
        return typeof value === 'string' ? JSON.parse(value) : value;
    } catch (error) {
        return {};
    }
};

const toIsoTimestamp = value => {
    if (!value) return new Date().toISOString();
    if (typeof value === 'string') {
        const d = new Date(value);
        return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
    }
    if (typeof value.toDate === 'function') {
        return value.toDate().toISOString();
    }
    if (typeof value._seconds === 'number') {
        return new Date(value._seconds * 1000).toISOString();
    }
    const d = new Date(value);
    return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

exports.createRequestHistory = async (req, res) => {
    try {
        const request = req.body || {};
        const isHead = isAcademicHeadRole(req.user);

        // Enforce Schedule Lock if Academic Aide tries to submit a schedule/load change while schedules are locked
        const rawType = String(request.type || '').trim();
        if (!ALLOWED_REQUEST_TYPES.has(rawType)) {
            return res.status(400).json({ error: `Invalid change request type "${rawType || 'unknown'}".` });
        }
        if (!isHead && (rawType === 'load_add' || rawType === 'load_edit' || rawType === 'load_delete') && await isScheduleLockedServer()) {
            await logAuditEvent(req, {
                action: 'SCHEDULE_TAMPER_BLOCKED',
                category: 'Security',
                target: rawType,
                details: 'Blocked Academic Aide schedule change request while Schedule Lock is enabled.',
                status: 'denied'
            });
            return res.status(403).json({ error: 'Schedules are currently locked by the Academic Head.' });
        }

        const remarks = String(request.remarks || '').trim().slice(0, 2000);
        if (!isHead && !remarks) {
            return res.status(400).json({ error: 'Aide remarks are required when submitting a change request for approval.' });
        }

        const payload = request.payload && typeof request.payload === 'object' ? request.payload : {};

        // Validate workload request payloads before saving to Firestore
        if (rawType === 'load_add' || rawType === 'load_edit') {
            const ld = payload.load || {};
            if (!isText(ld.prof, 255) || !isText(ld.sub, 255) || !isText(ld.sec, 100)
                || !isText(ld.room, 100) || !isText(ld.building, 100)
                || !VALID_DAYS.has(String(ld.day || '').trim())
                || !parseTimeRangeServer(ld.time)
                || !isPositiveNumber(ld.units) || Number(ld.units) > 30) {
                return res.status(400).json({ error: 'Proposed schedule load contains invalid or incomplete fields.' });
            }
        } else if (rawType === 'load_delete') {
            if (!isValidId(payload.loadId || payload.load?.id)) {
                return res.status(400).json({ error: 'Valid target load ID is required for load deletion request.' });
            }
        }

        const { sanitizeDocId } = require('../config/firestore');
        const id = sanitizeDocId(request.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`);
        const type = rawType;
        // Always derive actor identity from verified JWT (prevents actor spoofing)
        const requestedBy = String(req.user?.displayName || req.user?.username || 'Academic Aide').slice(0, 255);
        const requestedByUsername = String(req.user?.username || '').slice(0, 100);
        const summary = String(request.summary || '').trim().slice(0, 255);
        // Never allow non-Head clients to forge an Approved/Rejected status
        const status = 'Pending';
        const nowDate = new Date();
        const nowIso = nowDate.toISOString();

        const sqlRow = {
            id,
            type,
            requested_by: requestedBy,
            requested_by_username: requestedByUsername,
            remarks,
            summary,
            status,
            payload: JSON.stringify(payload),
            created_at: nowDate,
            updated_at: nowDate
        };

        const fsRow = {
            id,
            type,
            requested_by: requestedBy,
            requested_by_username: requestedByUsername,
            remarks,
            summary,
            status,
            payload: JSON.stringify(payload),
            created_at: nowIso,
            updated_at: nowIso
        };

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('request_history').insert(sqlRow).onConflict('id').merge();
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex save request history failed:', dbErr.message);
            }
        }

        try {
            const { db } = require('../config/firestore');
            await db.collection('request_history').doc(id).set(fsRow, { merge: true });
        } catch (fsErr) {
            console.warn('Firestore save request history warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: 'CHANGE_REQUEST_SUBMITTED',
            category: 'Approvals',
            target: `${type} (${id})`,
            details: `${requestedBy} submitted "${summary || type}" for Academic Head approval. Remarks: ${remarks || 'None'}`
        });

        res.json({
            success: true,
            id,
            status,
            record: {
                id,
                type,
                requestedBy,
                requestedByUsername,
                remarks,
                summary,
                status,
                payload,
                createdAt: nowIso,
                updatedAt: nowIso
            }
        });
    } catch (err) {
        console.error('Error creating request history:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.getRequestHistory = async (req, res) => {
    try {
        let rows = [];
        if (knex.isMySqlAvailable() !== false) {
            try {
                rows = await knex('request_history').select('*').orderBy('created_at', 'desc');
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex getRequestHistory failed, trying Firestore:', dbErr.message);
            }
        }

        if (rows.length === 0) {
            try {
                const { db } = require('../config/firestore');
                const snap = await db.collection('request_history').get();
                rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            } catch (fsErr) {
                console.warn('Firestore getRequestHistory warning:', fsErr.message);
            }
        }

        const records = rows.map(row => ({
            id: String(row.id),
            type: row.type,
            requestedBy: row.requested_by || row.requestedBy || 'Academic Aide',
            requestedByUsername: row.requested_by_username || row.requestedByUsername || '',
            remarks: row.remarks || '',
            summary: row.summary || '',
            status: row.status || 'Pending',
            payload: parseJsonField(row.payload),
            createdAt: toIsoTimestamp(row.created_at || row.createdAt),
            updatedAt: toIsoTimestamp(row.updated_at || row.updatedAt || row.created_at || row.createdAt)
        }));

        // Enforce least-privilege visibility: Academic Head sees all requests; Academic Aide sees only own requests
        const isHead = isAcademicHeadRole(req.user);
        const callerUsername = String(req.user?.username || '').trim().toLowerCase();
        const visibleRecords = isHead
            ? records
            : records.filter(r => !r.requestedByUsername || String(r.requestedByUsername).trim().toLowerCase() === callerUsername);

        // Sort newest first deterministically
        visibleRecords.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        res.json({ success: true, records: visibleRecords });
    } catch (err) {
        console.error('Error fetching request history:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.updateRequestHistoryStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, remarks, summary } = req.body || {};
        if (!id) return res.status(400).json({ error: 'Request ID is required' });

        const nextStatus = ['Pending', 'Approved', 'Rejected', 'Cancelled'].includes(status) ? status : null;
        const isHead = isAcademicHeadRole(req.user);

        // Enforce RBAC & ownership:
        // - Only Academic Head can Approve or Reject requests
        // - Academic Aide can ONLY Cancel their own Pending request
        if (!isHead) {
            if (nextStatus !== 'Cancelled') {
                await logAuditEvent(req, {
                    action: 'ACCESS_DENIED_RBAC',
                    category: 'Security',
                    target: `request_history/${id}`,
                    details: `Non-Head user attempted to set change request status to ${nextStatus || 'modified'}.`,
                    status: 'denied'
                });
                return res.status(403).json({ error: 'Only an Academic Head can approve or reject change requests.' });
            }

            let existingRecord = null;
            try {
                const { db } = require('../config/firestore');
                const doc = await db.collection('request_history').doc(String(id)).get();
                if (doc.exists) existingRecord = doc.data();
            } catch (_) { }
            if (!existingRecord && knex.isMySqlAvailable() !== false) {
                try {
                    existingRecord = await knex('request_history').where({ id }).first();
                } catch (_) { knex.setMySqlUnavailable(); }
            }
            const ownerUsername = String(existingRecord?.requested_by_username || existingRecord?.requestedByUsername || '').trim().toLowerCase();
            const callerUsername = String(req.user?.username || '').trim().toLowerCase();
            if (existingRecord && ownerUsername && ownerUsername !== callerUsername) {
                await logAuditEvent(req, {
                    action: 'ACCESS_DENIED_RBAC',
                    category: 'Security',
                    target: `request_history/${id}`,
                    details: `Academic Aide "${callerUsername}" attempted to cancel another user's request (${ownerUsername}).`,
                    status: 'denied'
                });
                return res.status(403).json({ error: 'You can only cancel your own pending change requests.' });
            }
        }

        const updates = {};
        if (nextStatus) updates.status = nextStatus;
        if (remarks !== undefined) updates.remarks = String(remarks).slice(0, 2000);
        if (summary !== undefined) updates.summary = String(summary).slice(0, 255);
        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ error: 'No valid status updates provided' });
        }

        const nowDate = new Date();
        const nowIso = nowDate.toISOString();

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('request_history').where({ id }).update({ ...updates, updated_at: nowDate });
            } catch (dbErr) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            await db.collection('request_history').doc(String(id)).set({ ...updates, updated_at: nowIso }, { merge: true });
        } catch (fsErr) {
            console.warn('Firestore updateRequestHistoryStatus warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: `CHANGE_REQUEST_${String(nextStatus || 'UPDATED').toUpperCase()}`,
            category: 'Approvals',
            target: String(id),
            details: `Change request status set to "${nextStatus || 'updated'}".`
        });

        res.json({ success: true, id, status: nextStatus || 'updated', updatedAt: nowIso });
    } catch (err) {
        console.error('Error updating request history status:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.approveRequestHistory = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ error: 'Request ID is required' });
        const reviewer = req.user?.displayName || req.user?.username || 'Academic Head';
        const nowDate = new Date();
        const nowIso = nowDate.toISOString();

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('request_history').where({ id }).update({ status: 'Approved', updated_at: nowDate });
            } catch (_) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            await db.collection('request_history').doc(String(id)).set({
                status: 'Approved',
                reviewed_by: reviewer,
                reviewed_at: nowIso,
                updated_at: nowIso
            }, { merge: true });
        } catch (fsErr) {
            console.warn('Firestore approveRequestHistory warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: 'CHANGE_REQUEST_APPROVED',
            category: 'Approvals',
            target: String(id),
            details: `Academic Head (${reviewer}) approved change request ${id}.`
        });
        res.json({ success: true, id, status: 'Approved', reviewedBy: reviewer, updatedAt: nowIso });
    } catch (err) {
        console.error('Error approving request history:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.rejectRequestHistory = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ error: 'Request ID is required' });
        const reviewer = req.user?.displayName || req.user?.username || 'Academic Head';
        const nowDate = new Date();
        const nowIso = nowDate.toISOString();

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('request_history').where({ id }).update({ status: 'Rejected', updated_at: nowDate });
            } catch (_) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            await db.collection('request_history').doc(String(id)).set({
                status: 'Rejected',
                reviewed_by: reviewer,
                reviewed_at: nowIso,
                updated_at: nowIso
            }, { merge: true });
        } catch (fsErr) {
            console.warn('Firestore rejectRequestHistory warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: 'CHANGE_REQUEST_REJECTED',
            category: 'Approvals',
            target: String(id),
            details: `Academic Head (${reviewer}) rejected change request ${id}.`
        });
        res.json({ success: true, id, status: 'Rejected', reviewedBy: reviewer, updatedAt: nowIso });
    } catch (err) {
        console.error('Error rejecting request history:', err);
        res.status(500).json({ error: err.message });
    }
};

// 4. Loads (Protected against Unauthorized Schedule Changes & Server-Side Conflicts)
exports.createLoad = async (req, res) => {
    try {
        // 4a. Block unauthorized schedule modification when Schedule Lock is active
        if (!isAcademicHeadRole(req.user) && await isScheduleLockedServer()) {
            await logAuditEvent(req, {
                action: 'SCHEDULE_TAMPER_BLOCKED',
                category: 'Security',
                target: `${req.body?.prof || 'Unknown'} — ${req.body?.sub || 'Unknown'}`,
                details: 'Blocked schedule modification by non-Head account while Schedule Lock is enabled.',
                status: 'denied'
            });
            return res.status(403).json({
                error: 'Schedules are currently locked by the Academic Head. Schedule modifications are disabled for Academic Aides.'
            });
        }

        const l = req.body;
        const componentType = l?.component_type || 'Lec';
        if (!l || !isValidId(l.id) || !isText(l.prof, 255) || !isText(l.sub, 255)
            || !isPositiveNumber(l.units) || Number(l.units) < 0.5 || Number(l.units) > 12
            || !['Lec', 'Lab', 'Lec/Lab'].includes(componentType)
            || !isText(l.loadType, 100) || !ALLOWED_LOAD_TYPES.has(l.loadType.trim())
            || !isText(l.sec, 100)
            || !isText(l.room, 100) || !isText(l.building, 100)
            || !isText(l.day, 50) || !VALID_DAYS.has(l.day.trim())
            || !isText(l.time, 100)
            || !isText(l.sy, 100) || !isText(l.program, 100)
            || !isValidSemester(l.semester || '1')) {
            return res.status(400).json({ error: 'Load fields are invalid or exceed their allowed limits' });
        }

        const targetRange = parseTimeRangeServer(l.time);
        if (!targetRange) {
            return res.status(400).json({ error: 'Schedule time range format is invalid (expected "HH:MM AM - HH:MM PM").' });
        }
        // Phase 5 Database Input Validation: enforce valid campus operating window (6:00 AM - 11:00 PM)
        // and verify scheduled time duration matches assigned hours/units.
        if (targetRange.start < 360 || targetRange.end > 1380) {
            return res.status(400).json({ error: 'Schedule time must be within valid campus operating hours (06:00 AM - 11:00 PM).' });
        }
        const durationMinutes = targetRange.end - targetRange.start;
        const expectedMinutes = Math.round(Number(l.units) * 60);
        if (Math.abs(durationMinutes - expectedMinutes) > 5) {
            return res.status(400).json({ error: `Inconsistent schedule record: time slot duration (${(durationMinutes / 60).toFixed(1)}h) does not match assigned hours (${Number(l.units)}h).` });
        }

        const mapped = {
            id: Number(l.id),
            prof: l.prof.trim(),
            sub: l.sub.trim(),
            units: Number(l.units),
            component_type: componentType,
            load_type: l.loadType.trim(),
            sec: l.sec.trim(),
            room: l.room.trim(),
            building: l.building.trim(),
            day: l.day.trim(),
            time: l.time.trim(),
            sy: l.sy.trim(),
            program: l.program.trim(),
            semester: l.semester || '1'
        };

        // 4b. Server-side Schedule Integrity: verify active faculty, valid room reference,
        // professor/room/section time overlaps, and Firestore Lec/Lab subject hour limits
        try {
            let existingTermLoads = [];
            let facultyDocData = null;
            let roomDocs = [];
            let programDocData = null;

            if (knex.isMySqlAvailable() !== false) {
                try {
                    existingTermLoads = await knex('loads').where({ sy: mapped.sy, day: mapped.day });
                    facultyDocData = await knex('faculty').where({ name: mapped.prof }).first();
                } catch (_) {
                    knex.setMySqlUnavailable();
                }
            }
            if (existingTermLoads.length === 0 || !facultyDocData) {
                const { db, sanitizeDocId } = require('../config/firestore');
                const [loadsSnap, profSnap, roomsSnap, resolvedProg] = await Promise.all([
                    db.collection('loads').where('sy', '==', mapped.sy).get().catch(() => ({ docs: [] })),
                    db.collection('faculty').where('name', '==', mapped.prof).limit(1).get().catch(() => ({ docs: [] })),
                    db.collection('rooms').get().catch(() => ({ docs: [] })),
                    resolveProgramDoc(db, sanitizeDocId, mapped.program).catch(() => null)
                ]);
                if (existingTermLoads.length === 0) {
                    existingTermLoads = loadsSnap.docs.map(d => d.data());
                }
                if (!facultyDocData && !profSnap.empty) facultyDocData = profSnap.docs[0].data();
                roomDocs = roomsSnap.docs.map(d => d.data() || {});
                programDocData = resolvedProg?.data || null;
            }

            if (facultyDocData && (facultyDocData.active === false || facultyDocData.active === 0 || facultyDocData.active === '0' || facultyDocData.active === 'false')) {
                return res.status(400).json({ error: `Cannot assign load: ${mapped.prof} is currently Inactive.` });
            }

            // Referential check: if rooms registry is populated in Firestore, verify building+room exists
            if (roomDocs.length > 0) {
                const roomExists = roomDocs.some(r =>
                    String(r.name || '').trim().toLowerCase() === mapped.room.toLowerCase()
                    && String(r.building || '').trim().toLowerCase() === mapped.building.toLowerCase()
                );
                if (!roomExists) {
                    return res.status(400).json({
                        error: `Invalid room reference: "${mapped.building} - ${mapped.room}" does not exist in Room Management.`
                    });
                }
            }

            const targetSemNorm = normalizeSemesterKeyServer(mapped.semester);
            for (const other of existingTermLoads) {
                if (!other || Number(other.id) === mapped.id) continue;
                if (String(other.day || '').trim() !== mapped.day) continue;
                if (normalizeSemesterKeyServer(other.semester) !== targetSemNorm) continue;
                const otherRange = parseTimeRangeServer(other.time);
                if (!otherRange) continue;
                const overlaps = targetRange.start < otherRange.end && otherRange.start < targetRange.end;
                if (!overlaps) continue;

                if (String(other.prof || '').trim().toLowerCase() === mapped.prof.toLowerCase()) {
                    return res.status(409).json({
                        error: `Schedule conflict: Professor ${mapped.prof} is already teaching ${other.sub} (${other.sec}) on ${mapped.day} ${other.time}.`
                    });
                }
                if (String(other.room || '').trim().toLowerCase() === mapped.room.toLowerCase()
                    && String(other.building || '').trim().toLowerCase() === mapped.building.toLowerCase()) {
                    return res.status(409).json({
                        error: `Schedule conflict: Room ${mapped.building} - ${mapped.room} is already occupied by ${other.sec} (${other.prof}) on ${mapped.day} ${other.time}.`
                    });
                }
                if (String(other.sec || '').trim().toLowerCase() === mapped.sec.toLowerCase()) {
                    return res.status(409).json({
                        error: `Schedule conflict: Section ${mapped.sec} already has ${other.sub} (${other.prof}) on ${mapped.day} ${other.time}.`
                    });
                }
            }

            // Phase 5 Firestore Lec/Lab Subject Hours Cap Validation
            if (programDocData && Array.isArray(programDocData.subjects) && programDocData.subjects.length > 0) {
                const targetYear = getYearLevelForSection(mapped.sec).toLowerCase();
                const matchedSub = programDocData.subjects.find(s =>
                    String(s.subject_name || '').trim().toLowerCase() === mapped.sub.toLowerCase()
                    && (!s.year_level || String(s.year_level).trim().toLowerCase() === targetYear)
                    && (s.is_bridging || normalizeSemesterKeyServer(s.semester) === targetSemNorm)
                );
                if (matchedSub) {
                    const subjectHours = getSubjectHours(matchedSub);
                    const sameSubLoads = existingTermLoads.filter(other =>
                        other
                        && Number(other.id) !== mapped.id
                        && String(other.sub || '').trim().toLowerCase() === mapped.sub.toLowerCase()
                        && String(other.sec || '').trim().toLowerCase() === mapped.sec.toLowerCase()
                        && String(other.program || '').trim().toLowerCase() === mapped.program.toLowerCase()
                        && normalizeSemesterKeyServer(other.semester) === targetSemNorm
                    );
                    const scheduled = { lec: 0, lab: 0 };
                    sameSubLoads.forEach(existing => {
                        const hours = Number(existing.units) || 0;
                        const existingType = existing.component_type || 'Lec';
                        if (existingType === 'Lec') scheduled.lec += hours;
                        else if (existingType === 'Lab') scheduled.lab += hours;
                        else {
                            const lecUsed = Math.min(Math.max(0, subjectHours.lec - scheduled.lec), hours);
                            scheduled.lec += lecUsed;
                            scheduled.lab += Math.min(Math.max(0, subjectHours.lab - scheduled.lab), hours - lecUsed);
                        }
                    });
                    const remaining = {
                        lec: Math.max(0, subjectHours.lec - scheduled.lec),
                        lab: Math.max(0, subjectHours.lab - scheduled.lab)
                    };
                    if (componentType === 'Lec' && mapped.units > remaining.lec + 0.01) {
                        return res.status(400).json({ error: `Lecture hours limit reached (${scheduled.lec}/${subjectHours.lec} hrs completed).` });
                    }
                    if (componentType === 'Lab' && mapped.units > remaining.lab + 0.01) {
                        return res.status(400).json({ error: `Laboratory hours limit reached (${scheduled.lab}/${subjectHours.lab} hrs completed).` });
                    }
                    if (componentType === 'Lec/Lab' && mapped.units > (remaining.lec + remaining.lab) + 0.01) {
                        return res.status(400).json({ error: `Combined Lec/Lab hours exceed remaining curriculum hours (${remaining.lec} Lec + ${remaining.lab} Lab remaining).` });
                    }
                }
            }
        } catch (integrityErr) {
            console.warn('Server-side schedule conflict pre-check warning:', integrityErr.message);
        }

        // 1. Try Knex (MySQL) if available
        if (knex.isMySqlAvailable() !== false) {
            try {
                const semesterKey = { '1': '1st Semester', '2': '2nd Semester', '3': 'Summer Term' }[String(l.semester || '1')] || String(l.semester || '1st Semester');
                const subject = await knex('program_subjects').where({
                    program_name: l.program.trim(),
                    year_level: getYearLevelForSection(l.sec),
                    semester: semesterKey,
                    subject_name: l.sub.trim()
                }).first();

                if (subject) {
                    const subjectHours = getSubjectHours(subject);
                    const existingLoads = await knex('loads')
                        .where({ sub: l.sub.trim(), sec: l.sec.trim(), sy: l.sy.trim(), program: l.program.trim(), semester: l.semester || '1' })
                        .whereNot('id', Number(l.id))
                        .orderBy('id');
                    const scheduled = { lec: 0, lab: 0 };
                    existingLoads.forEach(existing => {
                        const hours = Number(existing.units) || 0;
                        const existingType = existing.component_type || 'Lec';
                        if (existingType === 'Lec') scheduled.lec += hours;
                        else if (existingType === 'Lab') scheduled.lab += hours;
                        else {
                            const lecUsed = Math.min(Math.max(0, subjectHours.lec - scheduled.lec), hours);
                            scheduled.lec += lecUsed;
                            scheduled.lab += Math.min(Math.max(0, subjectHours.lab - scheduled.lab), hours - lecUsed);
                        }
                    });
                    const remaining = {
                        lec: Math.max(0, subjectHours.lec - scheduled.lec),
                        lab: Math.max(0, subjectHours.lab - scheduled.lab)
                    };
                    const requestedHours = Number(l.units);
                    if (componentType === 'Lec' && requestedHours > remaining.lec) {
                        return res.status(400).json({ error: `Lecture hours limit reached (${scheduled.lec}/${subjectHours.lec} hrs completed).` });
                    }
                    if (componentType === 'Lab' && requestedHours > remaining.lab) {
                        return res.status(400).json({ error: `Laboratory hours limit reached (${scheduled.lab}/${subjectHours.lab} hrs completed).` });
                    }
                }

                await knex('loads').insert(mapped).onConflict('id').merge();
                await logAuditEvent(req, {
                    action: 'LOAD_SAVED',
                    category: 'Scheduling',
                    target: `${mapped.prof} — ${mapped.sub} (${mapped.sec})`,
                    details: `Scheduled ${mapped.day} ${mapped.time} in ${mapped.building} ${mapped.room} (${mapped.units}h ${mapped.component_type}, ${mapped.sy} Sem ${mapped.semester}).`
                });
                return res.json({ success: true });
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex save load failed, using Firestore fallback:', dbErr.message);
            }
        }

        // 2. Firestore Fallback (Cloud persistence)
        try {
            const { db } = require('../config/firestore');
            await db.collection('loads').doc(String(mapped.id)).set(mapped, { merge: true });
            await logAuditEvent(req, {
                action: 'LOAD_SAVED',
                category: 'Scheduling',
                target: `${mapped.prof} — ${mapped.sub} (${mapped.sec})`,
                details: `Scheduled ${mapped.day} ${mapped.time} in ${mapped.building} ${mapped.room} (${mapped.units}h ${mapped.component_type}, ${mapped.sy} Sem ${mapped.semester}).`
            });
            return res.json({ success: true, firestore: true });
        } catch (fsErr) {
            console.warn('Firestore fallback warning:', fsErr.message);
            // Return success so frontend continues smoothly
            return res.json({ success: true });
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.deleteLoad = async (req, res) => {
    try {
        if (!isAcademicHeadRole(req.user) && await isScheduleLockedServer()) {
            await logAuditEvent(req, {
                action: 'SCHEDULE_TAMPER_BLOCKED',
                category: 'Security',
                target: `Load #${req.params?.id || 'unknown'}`,
                details: 'Blocked schedule deletion by non-Head account while Schedule Lock is enabled.',
                status: 'denied'
            });
            return res.status(403).json({
                error: 'Schedules are currently locked by the Academic Head. Schedule deletions are disabled for Academic Aides.'
            });
        }

        const { id } = req.params;
        if (!isValidId(id)) return res.status(400).json({ error: 'Invalid load ID' });

        // Capture snapshot for Audit Trail traceability before removal
        let deletedSnapshot = null;
        try {
            const { db } = require('../config/firestore');
            const doc = await db.collection('loads').doc(String(id)).get();
            if (doc.exists) deletedSnapshot = doc.data();
        } catch (_) { }

        if (knex.isMySqlAvailable() !== false) {
            try {
                if (!deletedSnapshot) {
                    deletedSnapshot = await knex('loads').where({ id }).first();
                }
                await knex('loads').where({ id }).del();
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex delete load failed:', dbErr.message);
            }
        }

        try {
            const { db } = require('../config/firestore');
            await db.collection('loads').doc(String(id)).delete();
        } catch (fsErr) {
            console.warn('Firestore delete load warning:', fsErr.message);
        }

        const targetLabel = deletedSnapshot
            ? `${deletedSnapshot.prof || 'Unknown'} — ${deletedSnapshot.sub || 'Unknown'} (${deletedSnapshot.sec || ''})`
            : `Load #${id}`;
        const detailText = deletedSnapshot
            ? `Removed scheduled class load ID ${id} (${deletedSnapshot.day} ${deletedSnapshot.time}, ${deletedSnapshot.building} ${deletedSnapshot.room}).`
            : `Removed scheduled class load ID ${id}.`;

        await logAuditEvent(req, {
            action: 'LOAD_DELETED',
            category: 'Scheduling',
            target: targetLabel,
            details: detailText
        });

        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

// 5. Admin Programs/Sections/Subjects
exports.createProgram = async (req, res) => {
    try {
        const { name } = req.body;
        if (!isText(name, 100)) return res.status(400).json({ error: 'Program name must be valid text' });
        const trimmedName = name.trim();
        let mysqlSaved = false;
        let firestoreSaved = false;
        let lastErr = null;

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('programs').insert({ name: trimmedName }).onConflict('name').merge();
                mysqlSaved = true;
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                lastErr = dbErr;
                console.warn('Knex create program failed:', dbErr.message);
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const resolved = await resolveProgramDoc(db, sanitizeDocId, trimmedName);
            await resolved.ref.set({
                name: trimmedName,
                sections: resolved.data.sections || [],
                subjects: resolved.data.subjects || []
            }, { merge: true });
            if (resolved.legacyRef) {
                await resolved.legacyRef.delete().catch(() => { });
            }
            firestoreSaved = true;
        } catch (fsErr) {
            lastErr = fsErr;
            console.error('Firestore create program failed:', fsErr.message);
        }

        if (!mysqlSaved && !firestoreSaved) {
            return res.status(500).json({ error: lastErr?.message || 'Unable to save program to database' });
        }
        await logAuditEvent(req, {
            action: 'PROGRAM_ADDED',
            category: 'Program Resources',
            target: trimmedName,
            details: `Added degree program "${trimmedName}".`
        });
        res.json({ success: true, name: trimmedName });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.renameProgram = async (req, res) => {
    try {
        const { old_name, new_name } = req.body;
        if (!isText(old_name, 100) || !isText(new_name, 100)) {
            return res.status(400).json({ error: 'Both current and new program names must be valid text' });
        }
        const trimmedOld = old_name.trim();
        const trimmedNew = new_name.trim();
        if (trimmedOld === trimmedNew) return res.json({ success: true, name: trimmedNew });

        let mysqlSaved = false;
        let firestoreSaved = false;
        let lastErr = null;

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('programs').insert({ name: trimmedNew }).onConflict('name').merge();
                await knex('program_sections').where({ program_name: trimmedOld }).update({ program_name: trimmedNew });
                await knex('program_subjects').where({ program_name: trimmedOld }).update({ program_name: trimmedNew });
                await knex('loads').where({ program: trimmedOld }).update({ program: trimmedNew });
                await knex('faculty').where({ program: trimmedOld }).update({ program: trimmedNew });
                await knex('programs').where({ name: trimmedOld }).del();
                mysqlSaved = true;
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                lastErr = dbErr;
                console.warn('Knex rename program failed:', dbErr.message);
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const oldDoc = await resolveProgramDoc(db, sanitizeDocId, trimmedOld);
            const newRef = db.collection('programs').doc(sanitizeDocId(trimmedNew));
            const updatedSubjects = (oldDoc.data.subjects || []).map(s => ({ ...s, program_name: trimmedNew }));
            await newRef.set({
                name: trimmedNew,
                sections: oldDoc.data.sections || [],
                subjects: updatedSubjects
            }, { merge: true });
            if (oldDoc.ref.id !== newRef.id) {
                await oldDoc.ref.delete().catch(() => { });
            }
            if (oldDoc.legacyRef && oldDoc.legacyRef.id !== newRef.id) {
                await oldDoc.legacyRef.delete().catch(() => { });
            }

            // Update loads and faculty referencing old program name
            const [loadsSnap, facultySnap] = await Promise.all([
                db.collection('loads').where('program', '==', trimmedOld).get().catch(() => ({ docs: [] })),
                db.collection('faculty').get().catch(() => ({ docs: [] }))
            ]);
            const updates = [];
            loadsSnap.docs.forEach(d => {
                updates.push(d.ref.set({ program: trimmedNew }, { merge: true }));
            });
            facultySnap.docs.forEach(d => {
                const progStr = String(d.data()?.program || '');
                if (!progStr) return;
                const parts = progStr.split(',').map(p => p.trim());
                if (parts.includes(trimmedOld)) {
                    const replaced = parts.map(p => (p === trimmedOld ? trimmedNew : p)).join(', ');
                    updates.push(d.ref.set({ program: replaced }, { merge: true }));
                }
            });
            if (updates.length > 0) await Promise.all(updates);
            firestoreSaved = true;
        } catch (fsErr) {
            lastErr = fsErr;
            console.error('Firestore rename program failed:', fsErr.message);
        }

        if (!mysqlSaved && !firestoreSaved) {
            return res.status(500).json({ error: lastErr?.message || 'Unable to rename program in database' });
        }
        await logAuditEvent(req, {
            action: 'PROGRAM_RENAMED',
            category: 'Program Resources',
            target: trimmedNew,
            details: `Renamed program "${trimmedOld}" to "${trimmedNew}".`
        });
        res.json({ success: true, name: trimmedNew });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.createSection = async (req, res) => {
    try {
        const { program_name, section_name } = req.body;
        if (!isText(program_name, 100) || !isText(section_name, 100)) {
            return res.status(400).json({ error: 'Program and section names must be valid text' });
        }
        const trimmedProgram = program_name.trim();
        const trimmedSection = section_name.trim();
        let mysqlSaved = false;
        let firestoreSaved = false;
        let lastErr = null;

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('program_sections').insert({ program_name: trimmedProgram, section_name: trimmedSection });
                mysqlSaved = true;
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                lastErr = dbErr;
                console.warn('Knex create section failed:', dbErr.message);
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const resolved = await resolveProgramDoc(db, sanitizeDocId, trimmedProgram);
            const sections = Array.isArray(resolved.data.sections) ? [...resolved.data.sections] : [];
            if (!sections.includes(trimmedSection)) {
                sections.push(trimmedSection);
            }
            await resolved.ref.set({
                name: trimmedProgram,
                sections,
                subjects: resolved.data.subjects || []
            }, { merge: true });
            if (resolved.legacyRef) {
                await resolved.legacyRef.delete().catch(() => { });
            }
            firestoreSaved = true;
        } catch (fsErr) {
            lastErr = fsErr;
            console.error('Firestore create section failed:', fsErr.message);
        }

        if (!mysqlSaved && !firestoreSaved) {
            return res.status(500).json({ error: lastErr?.message || 'Unable to save section to database' });
        }
        await logAuditEvent(req, {
            action: 'SECTION_ADDED',
            category: 'Program Resources',
            target: `${trimmedProgram} — ${trimmedSection}`,
            details: `Added section "${trimmedSection}" to "${trimmedProgram}".`
        });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.createSubject = async (req, res) => {
    try {
        const { program_name, year_level, semester, subject_name } = req.body;
        const isBridging = req.body.is_bridging === true || req.body.is_bridging === 1 || req.body.is_bridging === 'true';
        const { lec, lab, units } = getSubjectHours(req.body);
        if (!isText(program_name, 100) || !isText(year_level, 50)
            || !VALID_YEAR_LEVELS.has(year_level.trim())
            || (!isBridging && !isValidSemester(semester)) || !isText(subject_name, 255)
            || !isNonNegativeNumber(lec) || !isNonNegativeNumber(lab)
            || lec > 15 || lab > 15
            || units < 0.5 || units > 30) {
            return res.status(400).json({ error: 'Subject fields are invalid or exceed their allowed limits' });
        }
        const trimmedProgram = program_name.trim();
        const trimmedYear = year_level.trim();
        const resolvedSemester = String(semester || (isBridging ? 'Bridging' : '1st Semester')).trim();
        const trimmedSubject = subject_name.trim();
        const subjectObj = {
            program_name: trimmedProgram,
            year_level: trimmedYear,
            semester: resolvedSemester,
            subject_name: trimmedSubject,
            lec_units: lec,
            lab_units: lab,
            units,
            is_bridging: isBridging
        };

        let mysqlSaved = false;
        let firestoreSaved = false;
        let lastErr = null;

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('program_subjects').insert(subjectObj);
                mysqlSaved = true;
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                lastErr = dbErr;
                console.warn('Knex create subject failed:', dbErr.message);
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const resolved = await resolveProgramDoc(db, sanitizeDocId, trimmedProgram);
            const activeCurr = String(resolved.data.activeCurriculum || 'Default Curriculum').trim() || 'Default Curriculum';
            const targetCurr = String(req.body.curriculum_name || activeCurr).trim() || activeCurr;
            const curriculums = (resolved.data.curriculums && typeof resolved.data.curriculums === 'object' && !Array.isArray(resolved.data.curriculums))
                ? { ...resolved.data.curriculums }
                : {};
            if (!Array.isArray(curriculums[activeCurr])) {
                curriculums[activeCurr] = Array.isArray(resolved.data.subjects) ? [...resolved.data.subjects] : [];
            }
            const targetList = Array.isArray(curriculums[targetCurr]) ? [...curriculums[targetCurr]] : [];
            const existingIdx = targetList.findIndex(s =>
                String(s.subject_name || '').trim().toLowerCase() === trimmedSubject.toLowerCase()
                && String(s.year_level || '').trim().toLowerCase() === trimmedYear.toLowerCase()
                && String(s.semester || '').trim().toLowerCase() === resolvedSemester.toLowerCase()
            );
            if (existingIdx !== -1) {
                targetList[existingIdx] = subjectObj;
            } else {
                targetList.push(subjectObj);
            }
            curriculums[targetCurr] = targetList;
            const activeSubjects = targetCurr === activeCurr ? targetList : (curriculums[activeCurr] || []);
            await resolved.ref.set({
                name: trimmedProgram,
                sections: resolved.data.sections || [],
                activeCurriculum: activeCurr,
                curriculums,
                subjects: activeSubjects
            }, { merge: true });
            if (resolved.legacyRef) {
                await resolved.legacyRef.delete().catch(() => { });
            }
            firestoreSaved = true;
        } catch (fsErr) {
            lastErr = fsErr;
            console.error('Firestore create subject failed:', fsErr.message);
        }

        if (!mysqlSaved && !firestoreSaved) {
            return res.status(500).json({ error: lastErr?.message || 'Unable to save subject to database' });
        }
        await logAuditEvent(req, {
            action: 'SUBJECT_ADDED',
            category: 'Program Resources',
            target: `${trimmedProgram} — ${trimmedSubject}`,
            details: `Added subject "${trimmedSubject}" (${trimmedYear}, ${resolvedSemester}, Lec:${lec}/Lab:${lab}).`
        });
        res.json({ success: true, subject: subjectObj });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.deleteSection = async (req, res) => {
    try {
        const { program_name, section_name } = req.body;
        if (!isText(program_name, 100) || !isText(section_name, 100)) {
            return res.status(400).json({ error: 'Program and section names must be valid text' });
        }
        const trimmedProgram = program_name.trim();
        const trimmedSection = section_name.trim();
        let mysqlSaved = false;
        let firestoreSaved = false;
        let lastErr = null;

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('program_sections')
                    .where({ program_name: trimmedProgram, section_name: trimmedSection })
                    .del();
                mysqlSaved = true;
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                lastErr = dbErr;
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const resolved = await resolveProgramDoc(db, sanitizeDocId, trimmedProgram);
            const sections = (Array.isArray(resolved.data.sections) ? resolved.data.sections : [])
                .filter(sec => String(sec || '').trim() !== trimmedSection);
            await resolved.ref.set({
                name: trimmedProgram,
                sections,
                subjects: resolved.data.subjects || []
            }, { merge: true });
            if (resolved.legacyRef) {
                await resolved.legacyRef.delete().catch(() => { });
            }
            firestoreSaved = true;
        } catch (fsErr) {
            lastErr = fsErr;
            console.error('Firestore delete section failed:', fsErr.message);
        }

        if (!mysqlSaved && !firestoreSaved) {
            return res.status(500).json({ error: lastErr?.message || 'Unable to delete section from database' });
        }
        await logAuditEvent(req, {
            action: 'SECTION_DELETED',
            category: 'Program Resources',
            target: `${trimmedProgram} — ${trimmedSection}`,
            details: `Deleted section "${trimmedSection}" from "${trimmedProgram}".`
        });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.updateSubject = async (req, res) => {
    try {
        const { program_name, old_year_level, old_semester, old_subject_name, year_level, semester, subject_name } = req.body;

        const isBridging = req.body.is_bridging === true || req.body.is_bridging === 1 || req.body.is_bridging === 'true';
        const { lec, lab, units } = getSubjectHours(req.body);
        const resolvedSemester = String(semester || (isBridging ? 'Bridging' : '1st Semester')).trim();
        const resolvedOldSemester = String(old_semester || (isBridging ? 'Bridging' : '1st Semester')).trim();
        if (!isText(program_name, 100) || !isText(old_year_level, 50)
            || (!isBridging && !isValidSemester(resolvedOldSemester)) || !isText(old_subject_name, 255)
            || !isText(year_level, 50) || (!isBridging && !isValidSemester(resolvedSemester))
            || !isText(subject_name, 255) || !isNonNegativeNumber(lec) || !isNonNegativeNumber(lab)
            || units < 0.5 || units > 30) {
            return res.status(400).json({ error: 'Subject fields are invalid or exceed their allowed limits' });
        }

        const trimmedProgram = program_name.trim();
        const trimmedOldYear = old_year_level.trim();
        const trimmedOldSubject = old_subject_name.trim();
        const trimmedYear = year_level.trim();
        const trimmedSubject = subject_name.trim();
        const updatedSubjectObj = {
            program_name: trimmedProgram,
            year_level: trimmedYear,
            semester: resolvedSemester,
            subject_name: trimmedSubject,
            lec_units: lec,
            lab_units: lab,
            units,
            is_bridging: isBridging
        };

        let mysqlSaved = false;
        let firestoreSaved = false;
        let lastErr = null;

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('program_subjects')
                    .where({
                        program_name: trimmedProgram,
                        year_level: trimmedOldYear,
                        semester: resolvedOldSemester,
                        subject_name: trimmedOldSubject
                    })
                    .update({
                        year_level: trimmedYear,
                        semester: resolvedSemester,
                        subject_name: trimmedSubject,
                        lec_units: lec,
                        lab_units: lab,
                        units,
                        is_bridging: isBridging
                    });
                mysqlSaved = true;
            } catch (err) {
                knex.setMySqlUnavailable();
                lastErr = err;
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const resolved = await resolveProgramDoc(db, sanitizeDocId, trimmedProgram);
            const activeCurr = String(resolved.data.activeCurriculum || 'Default Curriculum').trim() || 'Default Curriculum';
            const targetCurr = String(req.body.curriculum_name || activeCurr).trim() || activeCurr;
            const curriculums = (resolved.data.curriculums && typeof resolved.data.curriculums === 'object' && !Array.isArray(resolved.data.curriculums))
                ? { ...resolved.data.curriculums }
                : {};
            if (!Array.isArray(curriculums[activeCurr])) {
                curriculums[activeCurr] = Array.isArray(resolved.data.subjects) ? [...resolved.data.subjects] : [];
            }
            const subs = Array.isArray(curriculums[targetCurr]) ? [...curriculums[targetCurr]] : [];

            let matchIdx = subs.findIndex(s =>
                String(s.subject_name || '').trim() === trimmedOldSubject
                && String(s.year_level || '').trim() === trimmedOldYear
                && String(s.semester || '').trim() === resolvedOldSemester
            );
            if (matchIdx === -1) {
                matchIdx = subs.findIndex(s =>
                    String(s.subject_name || '').trim() === trimmedOldSubject
                    && String(s.semester || '').trim() === resolvedOldSemester
                );
            }
            if (matchIdx === -1) {
                matchIdx = subs.findIndex(s => String(s.subject_name || '').trim() === trimmedOldSubject);
            }

            if (matchIdx !== -1) {
                subs[matchIdx] = updatedSubjectObj;
            } else {
                subs.push(updatedSubjectObj);
            }

            curriculums[targetCurr] = subs;
            const activeSubjects = targetCurr === activeCurr ? subs : (curriculums[activeCurr] || []);

            await resolved.ref.set({
                name: trimmedProgram,
                sections: resolved.data.sections || [],
                activeCurriculum: activeCurr,
                curriculums,
                subjects: activeSubjects
            }, { merge: true });
            if (resolved.legacyRef) {
                await resolved.legacyRef.delete().catch(() => { });
            }
            firestoreSaved = true;
        } catch (fsErr) {
            lastErr = fsErr;
            console.error('Firestore update subject failed:', fsErr.message);
        }

        if (!mysqlSaved && !firestoreSaved) {
            return res.status(500).json({ error: lastErr?.message || 'Unable to update subject in database' });
        }
        await logAuditEvent(req, {
            action: 'SUBJECT_UPDATED',
            category: 'Program Resources',
            target: `${trimmedProgram} — ${trimmedSubject}`,
            details: `Updated subject "${trimmedOldSubject}" → "${trimmedSubject}" (Lec:${lec}/Lab:${lab}, ${trimmedYear} ${resolvedSemester}).`
        });
        res.json({ success: true, subject: updatedSubjectObj });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.deleteSubject = async (req, res) => {
    try {
        const { program_name, year_level, semester, subject_name } = req.body;
        const isBridging = req.body.is_bridging === true || req.body.is_bridging === 1 || req.body.is_bridging === 'true';
        const resolvedSemester = String(semester || (isBridging ? 'Bridging' : '')).trim();
        if (!isText(program_name, 100) || !isText(year_level, 50)
            || (!isBridging && !isValidSemester(resolvedSemester)) || !isText(subject_name, 255)) {
            return res.status(400).json({ error: 'Subject fields are invalid or exceed their allowed limits' });
        }

        const trimmedProgram = program_name.trim();
        const trimmedYear = year_level.trim();
        const trimmedSubject = subject_name.trim();

        let mysqlSaved = false;
        let firestoreSaved = false;
        let lastErr = null;

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('program_subjects').where({
                    program_name: trimmedProgram,
                    year_level: trimmedYear,
                    semester: resolvedSemester,
                    subject_name: trimmedSubject
                }).del();
                mysqlSaved = true;
            } catch (err) {
                knex.setMySqlUnavailable();
                lastErr = err;
            }
        }

        try {
            const { db, sanitizeDocId } = require('../config/firestore');
            const resolved = await resolveProgramDoc(db, sanitizeDocId, trimmedProgram);
            const activeCurr = String(resolved.data.activeCurriculum || 'Default Curriculum').trim() || 'Default Curriculum';
            const targetCurr = String(req.body.curriculum_name || activeCurr).trim() || activeCurr;
            const curriculums = (resolved.data.curriculums && typeof resolved.data.curriculums === 'object' && !Array.isArray(resolved.data.curriculums))
                ? { ...resolved.data.curriculums }
                : {};
            if (!Array.isArray(curriculums[activeCurr])) {
                curriculums[activeCurr] = Array.isArray(resolved.data.subjects) ? [...resolved.data.subjects] : [];
            }
            const originalSubs = Array.isArray(curriculums[targetCurr]) ? [...curriculums[targetCurr]] : [];
            let removed = false;
            const subs = originalSubs.filter(s => {
                const exactMatch = String(s.subject_name || '').trim() === trimmedSubject
                    && String(s.year_level || '').trim() === trimmedYear
                    && (!resolvedSemester || String(s.semester || '').trim() === resolvedSemester);
                if (exactMatch && !removed) {
                    removed = true;
                    return false;
                }
                return true;
            });
            const finalSubs = removed
                ? subs
                : originalSubs.filter(s => String(s.subject_name || '').trim() !== trimmedSubject);

            curriculums[targetCurr] = finalSubs;
            const activeSubjects = targetCurr === activeCurr ? finalSubs : (curriculums[activeCurr] || []);

            await resolved.ref.set({
                name: trimmedProgram,
                sections: resolved.data.sections || [],
                activeCurriculum: activeCurr,
                curriculums,
                subjects: activeSubjects
            }, { merge: true });
            if (resolved.legacyRef) {
                await resolved.legacyRef.delete().catch(() => { });
            }
            firestoreSaved = true;
        } catch (fsErr) {
            lastErr = fsErr;
            console.error('Firestore delete subject failed:', fsErr.message);
        }

        if (!mysqlSaved && !firestoreSaved) {
            return res.status(500).json({ error: lastErr?.message || 'Unable to delete subject from database' });
        }
        await logAuditEvent(req, {
            action: 'SUBJECT_DELETED',
            category: 'Program Resources',
            target: `${trimmedProgram} — ${trimmedSubject}`,
            details: `Deleted subject "${trimmedSubject}" (${trimmedYear}, ${resolvedSemester}).`
        });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

// 7. Emails API
exports.getEmails = async (req, res) => {
    try {
        let emails = [];
        if (knex.isMySqlAvailable() !== false) {
            try {
                emails = await knex('emails').select('*').orderBy('id', 'desc');
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex getEmails failed, trying Firestore:', dbErr.message);
            }
        }

        if (emails.length === 0) {
            try {
                const { db } = require('../config/firestore');
                const snap = await db.collection('emails').get();
                emails = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            } catch (fsErr) {
                console.warn('Firestore getEmails warning:', fsErr.message);
            }
        }

        // Sort descending by timestamp/id so newest emails always appear on top
        emails.sort((a, b) => {
            const getTime = item => {
                if (!item) return 0;
                if (item.created_at) {
                    if (typeof item.created_at.toDate === 'function') return item.created_at.toDate().getTime();
                    if (item.created_at._seconds) return item.created_at._seconds * 1000;
                    const p = new Date(item.created_at).getTime();
                    if (!isNaN(p)) return p;
                }
                if (item.id && !isNaN(Number(item.id))) return Number(item.id);
                return 0;
            };
            return getTime(b) - getTime(a);
        });

        res.json(emails.map(e => {
            let isoCreatedAt = new Date().toISOString();
            if (e.created_at) {
                if (typeof e.created_at.toDate === 'function') isoCreatedAt = e.created_at.toDate().toISOString();
                else if (e.created_at._seconds) isoCreatedAt = new Date(e.created_at._seconds * 1000).toISOString();
                else {
                    const d = new Date(e.created_at);
                    if (!isNaN(d.getTime())) isoCreatedAt = d.toISOString();
                }
            } else if (e.id && !isNaN(Number(e.id))) {
                const d = new Date(Number(e.id));
                if (!isNaN(d.getTime())) isoCreatedAt = d.toISOString();
            }

            return {
                ...e,
                id: e.id,
                recipient_email: e.recipient_email || e.recipient || '',
                recipient_name: e.recipient_name || '',
                sent_by: e.sent_by || 'Academic Head',
                status: e.status || 'sent',
                created_at: isoCreatedAt
            };
        }));
    } catch (err) {
        console.error('Error fetching emails:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.getEmailConfigStatus = async (req, res) => {
    const brevoApiKey = String(process.env.BREVO_API_KEY || '').trim();
    const resendApiKey = String(process.env.RESEND_API_KEY || '').trim();
    const sendgridApiKey = String(process.env.SENDGRID_API_KEY || '').trim();
    const smtpUser = String(process.env.SMTP_USER || '').trim();
    const smtpPass = String(process.env.SMTP_PASS || '').trim();
    const isRender = Boolean(process.env.RENDER || process.env.RENDER_EXTERNAL_URL);

    let provider = 'none';
    let configured = false;
    let senderEmail = '';
    let warning = '';

    if (brevoApiKey) {
        provider = 'brevo';
        senderEmail = String(process.env.BREVO_FROM || smtpUser || '').trim();
        configured = Boolean(senderEmail);
        if (!senderEmail) {
            warning = 'BREVO_API_KEY is set, but BREVO_FROM (verified sender email) is missing in Render environment variables.';
        }
    } else if (resendApiKey) {
        provider = 'resend';
        senderEmail = String(process.env.RESEND_FROM || 'onboarding@resend.dev').trim();
        configured = true;
    } else if (sendgridApiKey) {
        provider = 'sendgrid';
        senderEmail = String(process.env.SENDGRID_FROM || smtpUser || '').trim();
        configured = Boolean(senderEmail);
        if (!senderEmail) {
            warning = 'SENDGRID_API_KEY is set, but SENDGRID_FROM (verified sender email) is missing in Render environment variables.';
        }
    } else if (smtpUser && smtpPass) {
        provider = 'smtp';
        senderEmail = smtpUser;
        configured = true;
        if (isRender) {
            warning = 'SMTP is configured, but Render Free Tier blocks outbound SMTP ports (465/587). Use BREVO_API_KEY or RESEND_API_KEY for direct server delivery on Render, or use 1-Click Outlook/Gmail.';
        }
    } else {
        warning = isRender
            ? 'Direct server email is not configured on Render yet. Add BREVO_API_KEY + BREVO_FROM (or RESEND_API_KEY) in Render Environment Variables, or use the 1-Click PUP Outlook / Gmail buttons below.'
            : 'No email provider configured in .env (set BREVO_API_KEY, RESEND_API_KEY, or SMTP_USER/SMTP_PASS). You can still use the 1-Click PUP Outlook / Gmail buttons below.';
    }

    res.json({
        configured,
        provider,
        senderEmail,
        isRender,
        warning
    });
};

exports.createEmail = async (req, res) => {
    try {
        const { recipient, recipient_email, recipient_name, subject, body, status, logOnly, channel } = req.body;
        const targetEmail = (recipient_email || recipient || '').trim();
        if (!targetEmail || !isValidEmail(targetEmail) || !subject || !isText(String(subject), 255)) {
            return res.status(400).json({ error: 'Valid recipient email and subject (max 255 chars) are required' });
        }
        const rawAttachments = Array.isArray(req.body.attachments) ? req.body.attachments : [];
        if (rawAttachments.length > 5) {
            return res.status(400).json({ error: 'Maximum of 5 attachments allowed per email dispatch' });
        }
        const validAttachments = rawAttachments.filter(att => att && att.filename && att.content);

        const insertData = {
            id: Date.now(),
            subject: String(subject).trim(),
            body: body ? String(body).trim() : '',
            status: status || 'sent',
            sent_by: req.user?.username || req.user?.displayName || 'Academic Head',
            recipient_email: targetEmail,
            recipient: targetEmail,
            recipient_name: (recipient_name || '').trim(),
            created_at: new Date()
        };

        // 1. Dispatch Email (skip server send when logOnly=true from 1-Click Outlook/Gmail/Mailto)
        let delivery = { delivered: false };

        if (logOnly === true) {
            delivery = { delivered: true, provider: String(channel || 'webmail'), logOnly: true };
            insertData.status = 'sent';
        } else {
            const brevoApiKey = String(process.env.BREVO_API_KEY || '').trim();
            const resendApiKey = String(process.env.RESEND_API_KEY || '').trim();
            const sendgridApiKey = String(process.env.SENDGRID_API_KEY || '').trim();

            if (brevoApiKey) {
                // Option A: Brevo HTTP API (Port 443 - Recommended for Render, 300 free emails/day)
                try {
                    const senderEmail = String(process.env.BREVO_FROM || process.env.SMTP_USER || '').trim();
                    if (!senderEmail) {
                        throw new Error('BREVO_FROM sender email is not configured on the server.');
                    }
                    const brevoBody = {
                        sender: {
                            name: 'PUP PQ Academic Head',
                            email: senderEmail
                        },
                        to: [{ email: targetEmail, name: (recipient_name || '').trim() || targetEmail }],
                        subject: String(subject).trim(),
                        htmlContent: body || ''
                    };
                    if (validAttachments.length > 0) {
                        brevoBody.attachment = validAttachments.map(att => ({
                            name: att.filename,
                            content: typeof att.content === 'string' ? att.content : Buffer.from(att.content).toString('base64')
                        }));
                    }

                    const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
                        method: 'POST',
                        headers: {
                            'api-key': brevoApiKey,
                            'Content-Type': 'application/json',
                            'Accept': 'application/json'
                        },
                        body: JSON.stringify(brevoBody)
                    });
                    const brevoData = await brevoRes.json().catch(() => ({}));
                    if (brevoRes.ok) {
                        delivery = { delivered: true, provider: 'brevo', messageId: brevoData.messageId };
                        insertData.status = 'sent';
                    } else {
                        throw new Error(brevoData.message || `Brevo HTTP ${brevoRes.status} delivery failed`);
                    }
                } catch (brevoErr) {
                    console.warn('Brevo delivery error:', brevoErr.message);
                    delivery = { delivered: false, provider: 'brevo', error: brevoErr.message };
                    insertData.status = 'failed';
                }
            } else if (resendApiKey) {
                // Option B: Resend HTTP API (Port 443 - 3,000 free emails/month)
                try {
                    const resendBody = {
                        from: process.env.RESEND_FROM || 'PUP PQ Academic Head <onboarding@resend.dev>',
                        to: [targetEmail],
                        subject: String(subject).trim(),
                        html: body || ''
                    };
                    if (validAttachments.length > 0) {
                        resendBody.attachments = validAttachments.map(att => ({
                            filename: att.filename,
                            content: typeof att.content === 'string' ? att.content : Buffer.from(att.content).toString('base64')
                        }));
                    }

                    const resendRes = await fetch('https://api.resend.com/emails', {
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${resendApiKey}`,
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify(resendBody)
                    });
                    const resendData = await resendRes.json().catch(() => ({}));
                    if (resendRes.ok) {
                        delivery = { delivered: true, provider: 'resend', id: resendData.id };
                        insertData.status = 'sent';
                    } else {
                        throw new Error(resendData.message || `Resend HTTP ${resendRes.status} delivery failed`);
                    }
                } catch (resendErr) {
                    console.warn('Resend delivery error:', resendErr.message);
                    delivery = { delivered: false, provider: 'resend', error: resendErr.message };
                    insertData.status = 'failed';
                }
            } else if (sendgridApiKey) {
                // Option C: SendGrid HTTP API (Port 443)
                try {
                    const fromEmail = String(process.env.SENDGRID_FROM || process.env.SMTP_USER || '').trim();
                    if (!fromEmail) {
                        throw new Error('SENDGRID_FROM sender email is not configured on the server.');
                    }
                    const sendgridBody = {
                        personalizations: [{ to: [{ email: targetEmail }] }],
                        from: { email: fromEmail, name: 'PUP PQ Academic Head' },
                        subject: String(subject).trim(),
                        content: [{ type: 'text/html', value: body || '' }]
                    };
                    if (validAttachments.length > 0) {
                        sendgridBody.attachments = validAttachments.map(att => ({
                            filename: att.filename,
                            content: typeof att.content === 'string' ? att.content : Buffer.from(att.content).toString('base64'),
                            type: att.contentType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                        }));
                    }

                    const sgRes = await fetch('https://api.sendgrid.com/v3/mail/send', {
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${sendgridApiKey}`,
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify(sendgridBody)
                    });
                    if (sgRes.ok) {
                        delivery = { delivered: true, provider: 'sendgrid' };
                        insertData.status = 'sent';
                    } else {
                        const sgErr = await sgRes.json().catch(() => ({}));
                        throw new Error(sgErr.errors?.[0]?.message || `SendGrid HTTP ${sgRes.status} delivery failed`);
                    }
                } catch (sgErr) {
                    console.warn('SendGrid delivery error:', sgErr.message);
                    delivery = { delivered: false, provider: 'sendgrid', error: sgErr.message };
                    insertData.status = 'failed';
                }
            } else {
                // Option D: Standard SMTP (credentials strictly via environment variables — no hardcoded secrets)
                const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
                const smtpPort = Number(process.env.SMTP_PORT || 465);
                const smtpSecure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : (smtpPort === 465);
                const smtpUser = String(process.env.SMTP_USER || '').trim();
                const smtpPass = String(process.env.SMTP_PASS || '').trim();
                const smtpFrom = process.env.SMTP_FROM || (smtpUser ? `"PUP PQ Academic Head" <${smtpUser}>` : '');

                if (smtpUser && smtpPass) {
                    try {
                        const nodemailer = require('nodemailer');
                        const transporter = nodemailer.createTransport({
                            host: smtpHost,
                            port: smtpPort,
                            secure: smtpSecure,
                            auth: {
                                user: smtpUser,
                                pass: smtpPass
                            },
                            connectionTimeout: 10000,
                            greetingTimeout: 8000,
                            socketTimeout: 15000
                        });

                        const mailOptions = {
                            from: smtpFrom,
                            to: targetEmail,
                            subject: String(subject).trim(),
                            html: body || ''
                        };

                        if (validAttachments.length > 0) {
                            mailOptions.attachments = validAttachments.map(att => ({
                                filename: att.filename,
                                content: typeof att.content === 'string' ? Buffer.from(att.content, 'base64') : att.content,
                                contentType: att.contentType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                            }));
                        }

                        await transporter.sendMail(mailOptions);
                        delivery = { delivered: true, provider: 'smtp' };
                        insertData.status = 'sent';
                    } catch (smtpErr) {
                        console.warn('SMTP delivery attempt finished:', smtpErr.message);
                        const isTimeout = /timeout|ETIMEDOUT|ECONNREFUSED|ENETUNREACH/i.test(String(smtpErr.message || '') + ' ' + String(smtpErr.code || ''));
                        const friendlyError = isTimeout
                            ? 'Outbound SMTP (port 465/587) is blocked by Render Free Tier. Add BREVO_API_KEY + BREVO_FROM (or RESEND_API_KEY) in Render Environment Variables, or use the 1-Click PUP Outlook / Gmail buttons.'
                            : smtpErr.message;
                        delivery = { delivered: false, provider: 'smtp', error: friendlyError, rawError: smtpErr.message };
                        insertData.status = 'failed';
                    }
                } else {
                    delivery = {
                        delivered: false,
                        provider: 'none',
                        error: 'Server email credentials are not configured on Render yet. Add BREVO_API_KEY + BREVO_FROM (or RESEND_API_KEY) in Render Environment Variables, or use the 1-Click PUP Outlook / Gmail buttons.'
                    };
                    insertData.status = 'logged';
                }
            }
        }

        // 2. Persist Email Log (Fast Knex attempt + Firestore)
        let savedId = insertData.id;
        if (knex.isMySqlAvailable() !== false) {
            try {
                const [id] = await knex('emails').insert({
                    subject: insertData.subject,
                    body: insertData.body,
                    status: insertData.status,
                    sent_by: insertData.sent_by,
                    recipient_email: insertData.recipient_email,
                    recipient: insertData.recipient,
                    recipient_name: insertData.recipient_name
                });
                if (id) savedId = id;
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex log email failed, saving to Firestore:', dbErr.message);
            }
        }

        try {
            const { db } = require('../config/firestore');
            await db.collection('emails').doc(String(savedId)).set(insertData, { merge: true });
        } catch (fsErr) { }

        await logAuditEvent(req, {
            action: 'EMAIL_DISPATCHED',
            category: 'Communications',
            target: targetEmail,
            details: `Dispatched email "${insertData.subject}" to ${insertData.recipient_name || targetEmail} (status: ${insertData.status}).`
        });

        res.json({
            success: true,
            id: savedId,
            email: {
                ...insertData,
                id: savedId,
                created_at: insertData.created_at ? insertData.created_at.toISOString() : new Date().toISOString()
            },
            delivery
        });
    } catch (err) {
        console.error('Error saving/sending email:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.updateEmailStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        if (!isValidId(id)) return res.status(400).json({ error: 'Invalid email ID' });
        if (!['pending', 'sent', 'failed'].includes(status)) {
            return res.status(400).json({ error: 'Invalid status' });
        }
        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('emails').where({ id }).update({ status, updated_at: knex.fn.now() });
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            await db.collection('emails').doc(String(id)).set({ status, updated_at: new Date() }, { merge: true });
        } catch (fsErr) { }
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.deleteEmail = async (req, res) => {
    try {
        const { id } = req.params;
        if (!isValidId(id)) return res.status(400).json({ error: 'Invalid email ID' });
        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('emails').where({ id }).del();
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            await db.collection('emails').doc(String(id)).delete();
        } catch (fsErr) { }
        await logAuditEvent(req, {
            action: 'EMAIL_LOG_DELETED',
            category: 'Communications',
            target: `Email #${id}`,
            details: `Removed email dispatch log ID ${id}.`
        });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

// 8. User Management API
exports.getUsers = async (req, res) => {
    try {
        let users = [];
        if (knex.isMySqlAvailable() !== false) {
            try {
                users = await knex('users').select('username', 'role', 'display_name', 'id_number');
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        if (users.length === 0) {
            try {
                const { db } = require('../config/firestore');
                const snap = await db.collection('users').get();
                users = snap.docs.map(d => {
                    const data = d.data();
                    return {
                        username: data.username,
                        role: data.role,
                        display_name: data.display_name,
                        id_number: data.id_number,
                        disabled: data.disabled === true || data.disabled === 1 || data.disabled === 'true',
                        disabled_reason: data.disabled_reason || '',
                        disabled_at: data.disabled_at || '',
                        token_version: Math.max(1, Number(data.token_version || 1) || 1)
                    };
                });
            } catch (fsErr) { }
        }
        res.json(users);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.createUser = async (req, res) => {
    try {
        const { username, password, role, display_name, id_number } = req.body;
        if (!username || !password || !role) {
            return res.status(400).json({ error: 'Username, password, and role are required' });
        }
        if (!isValidUsername(username)) {
            return res.status(400).json({ error: 'Username must be 3–64 characters using letters, numbers, or . _ @ - only.' });
        }
        if (!ALLOWED_ROLES.has(String(role).trim())) {
            return res.status(400).json({ error: 'Role must be either "Academic Head" or "Academic Aide".' });
        }
        const pwCheck = validateStrongPassword(password);
        if (!pwCheck.valid) {
            return res.status(400).json({ error: pwCheck.message });
        }
        const bcrypt = require('bcryptjs');
        const password_hash = bcrypt.hashSync(password, 10);
        const assignedRecoveryId = (id_number && String(id_number).trim()) ? String(id_number).trim() : generateRecoveryId();
        const userData = {
            username: username.trim(),
            password_hash,
            role: role.trim(),
            display_name: display_name ? display_name.trim() : 'Academic Aide',
            id_number: assignedRecoveryId
        };

        if (knex.isMySqlAvailable() !== false) {
            try {
                const existing = await knex('users').where({ username }).first();
                if (existing) return res.status(400).json({ error: 'Username already exists' });
                await knex('users').insert(userData);
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            await db.collection('users').doc(username.trim()).set(userData, { merge: true });
        } catch (fsErr) { }
        await logAuditEvent(req, {
            action: 'USER_CREATED',
            category: 'User Management',
            target: userData.username,
            details: `Created user "${userData.username}" (${userData.role}, Recovery ID: ${assignedRecoveryId}).`
        });
        res.json({ success: true, id_number: assignedRecoveryId });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.updateUser = async (req, res) => {
    try {
        const { username } = req.params;
        const { role, display_name, id_number, password } = req.body;
        if (!isValidUsername(username)) {
            return res.status(400).json({ error: 'Invalid target username.' });
        }

        const updateData = {};
        if (role !== undefined && String(role).trim() !== '') {
            const cleanRole = String(role).trim();
            if (!ALLOWED_ROLES.has(cleanRole)) {
                return res.status(400).json({ error: 'Role must be either "Academic Head" or "Academic Aide".' });
            }
            if (username === req.user?.username && cleanRole !== 'Academic Head') {
                return res.status(400).json({ error: 'You cannot demote your own active Academic Head account.' });
            }
            updateData.role = cleanRole;
        }
        if (display_name !== undefined && String(display_name).trim() !== '') {
            updateData.display_name = String(display_name).trim().slice(0, 100);
        }
        if (id_number !== undefined && String(id_number).trim() !== '') {
            updateData.id_number = String(id_number).trim().slice(0, 100);
        }
        if (password && password.trim() !== '') {
            const pwCheck = validateStrongPassword(password);
            if (!pwCheck.valid) {
                return res.status(400).json({ error: pwCheck.message });
            }
            const bcrypt = require('bcryptjs');
            updateData.password_hash = bcrypt.hashSync(password, 10);
        }
        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({ error: 'No valid account fields provided to update.' });
        }

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('users').where({ username }).update(updateData);
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            const fsUpdates = { ...updateData };
            if (updateData.password_hash) {
                const existingDoc = await db.collection('users').doc(username).get().catch(() => null);
                const curTv = existingDoc && existingDoc.exists ? Number(existingDoc.data()?.token_version || 1) : 1;
                fsUpdates.token_version = Math.max(1, curTv) + 1;
            }
            await db.collection('users').doc(username).set(fsUpdates, { merge: true });
        } catch (fsErr) { }
        invalidateUserSessionCache(username);
        await logAuditEvent(req, {
            action: 'USER_UPDATED',
            category: 'User Management',
            target: username,
            details: `Updated account "${username}" (fields: ${Object.keys(updateData).map(k => k === 'password_hash' ? 'password' : k).join(', ')}).`
        });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.deleteUser = async (req, res) => {
    try {
        const { username } = req.params;
        if (!isValidUsername(username)) return res.status(400).json({ error: 'Invalid username' });
        if (username === 'head_pq') return res.status(400).json({ error: 'Cannot delete the default Academic Head' });
        if (username === req.user?.username) return res.status(400).json({ error: 'You cannot delete your own currently logged-in account' });
        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('users').where({ username }).del();
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            await db.collection('users').doc(username).delete();
        } catch (fsErr) { }
        await logAuditEvent(req, {
            action: 'USER_DELETED',
            category: 'User Management',
            target: username,
            details: `Deleted system user account "${username}".`
        });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

// 9. Settings / Signatory API
exports.getSettings = async (req, res) => {
    try {
        let settings = {};
        if (knex.isMySqlAvailable() !== false) {
            try {
                const hasTable = await knex.schema.hasTable('settings');
                if (hasTable) {
                    const rows = await knex('settings').select('*');
                    rows.forEach(row => {
                        settings[row.key] = row.value;
                    });
                }
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        if (Object.keys(settings).length === 0) {
            try {
                const { db } = require('../config/firestore');
                const doc = await db.collection('settings').doc('general').get();
                if (doc.exists) {
                    settings = doc.data();
                }
            } catch (fsErr) { }
        }
        res.json(settings);
    } catch (err) {
        console.error(err);
        res.json({});
    }
};

exports.updateSettings = async (req, res) => {
    try {
        const rawSettings = req.body || {};
        const settings = {};
        for (const [key, value] of Object.entries(rawSettings)) {
            if (!ALLOWED_SETTINGS_KEYS.has(key)) continue;
            const cleanVal = String(value ?? '').trim().slice(0, 200);
            if (key === 'forgot_password_enabled' || key === 'forgot_password_require_approval' || key === 'schedule_locked') {
                settings[key] = cleanVal === 'true' ? 'true' : 'false';
            } else {
                settings[key] = cleanVal;
            }
        }
        if (Object.keys(settings).length === 0) {
            return res.status(400).json({ error: 'No authorized system setting keys provided.' });
        }
        if (knex.isMySqlAvailable() !== false) {
            try {
                const hasTable = await knex.schema.hasTable('settings');
                if (hasTable) {
                    for (const [key, value] of Object.entries(settings)) {
                        const existing = await knex('settings').where({ key }).first();
                        if (existing) {
                            await knex('settings').where({ key }).update({ value: String(value) });
                        } else {
                            await knex('settings').insert({ key, value: String(value) });
                        }
                    }
                }
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            await db.collection('settings').doc('general').set(settings, { merge: true });
        } catch (fsErr) { }
        await logAuditEvent(req, {
            action: 'SETTINGS_UPDATED',
            category: 'System Settings',
            target: Object.keys(settings).join(', ') || 'general',
            details: `Updated system settings: ${JSON.stringify(settings).slice(0, 400)}`
        });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

exports.updateMyCredentials = async (req, res) => {
    try {
        const { new_username, current_password, new_password } = req.body;
        const currentUser = req.user;

        if (!new_username || !current_password) {
            return res.status(400).json({ error: 'Username and current password are required.' });
        }
        if (!isValidUsername(new_username)) {
            return res.status(400).json({ error: 'Username must be 3–64 characters using letters, numbers, or . _ @ - only.' });
        }

        const bcrypt = require('bcryptjs');
        let user = null;
        if (knex.isMySqlAvailable() !== false) {
            try {
                user = await knex('users').where({ username: currentUser.username }).first();
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        if (!user) {
            try {
                const { db } = require('../config/firestore');
                const doc = await db.collection('users').doc(currentUser.username).get();
                if (doc.exists) user = doc.data();
            } catch (fsErr) { }
        }
        if (!user) return res.status(404).json({ error: 'User not found.' });

        const passwordMatch = bcrypt.compareSync(current_password, user.password_hash);
        if (!passwordMatch) return res.status(401).json({ error: 'Current password is incorrect.' });

        const updateData = { username: new_username.trim() };
        if (new_password && new_password.trim() !== '') {
            const pwCheck = validateStrongPassword(new_password);
            if (!pwCheck.valid) {
                return res.status(400).json({ error: pwCheck.message });
            }
            updateData.password_hash = bcrypt.hashSync(new_password, 10);
        }

        if (knex.isMySqlAvailable() !== false) {
            try {
                if (new_username.trim() !== currentUser.username) {
                    const existing = await knex('users').where({ username: new_username.trim() }).first();
                    if (existing) return res.status(400).json({ error: 'That username is already taken.' });
                }
                await knex('users').where({ username: currentUser.username }).update(updateData);
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            if (new_username.trim() !== currentUser.username) {
                await db.collection('users').doc(new_username.trim()).set({ ...user, ...updateData });
                await db.collection('users').doc(currentUser.username).delete();
            } else {
                await db.collection('users').doc(currentUser.username).set(updateData, { merge: true });
            }
        } catch (fsErr) { }
        await logAuditEvent(req, {
            action: 'CREDENTIALS_CHANGED',
            category: 'User Management',
            target: new_username.trim(),
            details: `Updated own account credentials${new_password ? ' (including password)' : ''}.`
        });
        res.json({ success: true, username: new_username.trim() });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message });
    }
};

// 10. Manage Forgot Password API (Academic Head)
exports.getForgotPasswordRequests = async (req, res) => {
    try {
        let requests = [];
        let users = [];
        let settings = {};

        // Load users
        if (knex.isMySqlAvailable() !== false) {
            try {
                users = await knex('users').select('username', 'role', 'display_name', 'id_number');
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        if (users.length === 0) {
            try {
                const { db } = require('../config/firestore');
                const snap = await db.collection('users').get();
                users = snap.docs.map(d => {
                    const data = d.data();
                    return {
                        username: data.username || d.id,
                        role: data.role || 'Academic Aide',
                        display_name: data.display_name || '',
                        id_number: data.id_number || ''
                    };
                });
            } catch (fsErr) { }
        }

        // Load settings
        if (knex.isMySqlAvailable() !== false) {
            try {
                const hasTable = await knex.schema.hasTable('settings');
                if (hasTable) {
                    const rows = await knex('settings').select('*');
                    rows.forEach(row => { settings[row.key] = row.value; });
                }
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        if (Object.keys(settings).length === 0) {
            try {
                const { db } = require('../config/firestore');
                const doc = await db.collection('settings').doc('general').get();
                if (doc.exists) settings = doc.data() || {};
            } catch (fsErr) { }
        }

        // Load password reset requests / logs
        if (knex.isMySqlAvailable() !== false) {
            try {
                const hasTable = await knex.schema.hasTable('password_reset_requests');
                if (hasTable) {
                    requests = await knex('password_reset_requests').select('*');
                }
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        if (requests.length === 0) {
            try {
                const { db } = require('../config/firestore');
                const snap = await db.collection('password_reset_requests').get();
                requests = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            } catch (fsErr) { }
        }

        // Sort newest first & strip password hashes
        requests.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
        const sanitizedRequests = requests.map(r => {
            const { requested_password_hash, ...safe } = r;
            return {
                ...safe,
                status: safe.status || 'pending'
            };
        });

        res.json({
            requests: sanitizedRequests,
            users,
            settings: {
                forgot_password_enabled: settings.forgot_password_enabled === undefined
                    ? true
                    : String(settings.forgot_password_enabled) !== 'false',
                forgot_password_require_approval: String(settings.forgot_password_require_approval) === 'true'
            }
        });
    } catch (err) {
        console.error('Error loading forgot password management data:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.approveForgotPasswordRequest = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ error: 'Request ID is required' });

        let record = null;
        try {
            const { db } = require('../config/firestore');
            const doc = await db.collection('password_reset_requests').doc(String(id)).get();
            if (doc.exists) record = { id: doc.id, ...doc.data() };
        } catch (fsErr) { }

        if (!record && knex.isMySqlAvailable() !== false) {
            try {
                const hasTable = await knex.schema.hasTable('password_reset_requests');
                if (hasTable) {
                    record = await knex('password_reset_requests').where({ id }).first();
                }
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }

        if (!record) {
            return res.status(404).json({ error: 'Password reset request not found.' });
        }
        if (record.status !== 'pending') {
            return res.status(400).json({ error: `Request is already ${record.status}.` });
        }
        if (!record.requested_password_hash) {
            return res.status(400).json({ error: 'No pending password hash found on this request.' });
        }

        const targetUsername = record.username;
        const reviewer = req.user?.displayName || req.user?.username || 'Academic Head';
        const nowIso = new Date().toISOString();

        // Apply new password hash to user in MySQL + Firestore
        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('users').where({ username: targetUsername }).update({ password_hash: record.requested_password_hash });
                const hasTable = await knex.schema.hasTable('password_reset_requests');
                if (hasTable) {
                    await knex('password_reset_requests').where({ id }).update({
                        status: 'approved',
                        requested_password_hash: '',
                        reviewed_by: reviewer,
                        reviewed_at: nowIso
                    });
                }
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }

        try {
            const { db } = require('../config/firestore');
            const userDocRef = db.collection('users').doc(targetUsername);
            const directDoc = await userDocRef.get();
            if (directDoc.exists) {
                await userDocRef.set({ password_hash: record.requested_password_hash }, { merge: true });
            } else {
                const q = await db.collection('users').where('username', '==', targetUsername).limit(1).get();
                if (!q.empty) {
                    await q.docs[0].ref.set({ password_hash: record.requested_password_hash }, { merge: true });
                }
            }
            await db.collection('password_reset_requests').doc(String(id)).set({
                status: 'approved',
                requested_password_hash: '',
                reviewed_by: reviewer,
                reviewed_at: nowIso
            }, { merge: true });
        } catch (fsErr) {
            console.warn('Firestore approveForgotPasswordRequest warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: 'PASSWORD_RESET_APPROVED',
            category: 'Account Recovery',
            target: targetUsername,
            details: `Academic Head approved forgot-password request ${id} for "${targetUsername}".`
        });

        res.json({ success: true, message: `Password reset approved for ${targetUsername}.` });
    } catch (err) {
        console.error('Approve forgot password request error:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.rejectForgotPasswordRequest = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ error: 'Request ID is required' });

        const reviewer = req.user?.displayName || req.user?.username || 'Academic Head';
        const nowIso = new Date().toISOString();

        if (knex.isMySqlAvailable() !== false) {
            try {
                const hasTable = await knex.schema.hasTable('password_reset_requests');
                if (hasTable) {
                    await knex('password_reset_requests').where({ id }).update({
                        status: 'rejected',
                        requested_password_hash: '',
                        reviewed_by: reviewer,
                        reviewed_at: nowIso
                    });
                }
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }

        try {
            const { db } = require('../config/firestore');
            await db.collection('password_reset_requests').doc(String(id)).set({
                status: 'rejected',
                requested_password_hash: '',
                reviewed_by: reviewer,
                reviewed_at: nowIso
            }, { merge: true });
        } catch (fsErr) {
            console.warn('Firestore rejectForgotPasswordRequest warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: 'PASSWORD_RESET_REJECTED',
            category: 'Account Recovery',
            target: String(id),
            details: `Academic Head rejected forgot-password request ${id}.`
        });

        res.json({ success: true, message: 'Password reset request rejected.' });
    } catch (err) {
        console.error('Reject forgot password request error:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.deleteForgotPasswordRequest = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ error: 'Request ID is required' });

        if (knex.isMySqlAvailable() !== false) {
            try {
                const hasTable = await knex.schema.hasTable('password_reset_requests');
                if (hasTable) {
                    await knex('password_reset_requests').where({ id }).del();
                }
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            await db.collection('password_reset_requests').doc(String(id)).delete();
        } catch (fsErr) { }

        res.json({ success: true });
    } catch (err) {
        console.error('Delete forgot password request error:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.adminResetUserPassword = async (req, res) => {
    try {
        const { username, newPassword, id_number, display_name } = req.body;
        const cleanUsername = String(username || '').trim();
        if (!cleanUsername) {
            return res.status(400).json({ error: 'Username is required.' });
        }

        const updateData = {};
        let didResetPassword = false;
        if (newPassword && String(newPassword).trim() !== '') {
            const pwCheck = validateStrongPassword(String(newPassword));
            if (!pwCheck.valid) {
                return res.status(400).json({ error: pwCheck.message });
            }
            const bcrypt = require('bcryptjs');
            updateData.password_hash = bcrypt.hashSync(String(newPassword), 10);
            didResetPassword = true;
        }
        if (id_number !== undefined) updateData.id_number = String(id_number).trim();
        if (display_name !== undefined && String(display_name).trim() !== '') {
            updateData.display_name = String(display_name).trim();
        }

        if (Object.keys(updateData).length === 0) {
            return res.status(400).json({ error: 'No recovery or password updates provided.' });
        }

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('users').where({ username: cleanUsername }).update(updateData);
            } catch (err) {
                knex.setMySqlUnavailable();
            }
        }

        const reviewer = req.user?.displayName || req.user?.username || 'Academic Head';
        const nowIso = new Date().toISOString();

        try {
            const { db } = require('../config/firestore');
            const directRef = db.collection('users').doc(cleanUsername);
            const directDoc = await directRef.get();
            let userData = {};
            if (directDoc.exists) {
                userData = directDoc.data() || {};
                const fsUpdate = didResetPassword
                    ? { ...updateData, token_version: Math.max(1, Number(userData.token_version || 1) || 1) + 1 }
                    : updateData;
                await directRef.set(fsUpdate, { merge: true });
            } else {
                const q = await db.collection('users').where('username', '==', cleanUsername).limit(1).get();
                if (!q.empty) {
                    userData = q.docs[0].data() || {};
                    const fsUpdate = didResetPassword
                        ? { ...updateData, token_version: Math.max(1, Number(userData.token_version || 1) || 1) + 1 }
                        : updateData;
                    await q.docs[0].ref.set(fsUpdate, { merge: true });
                } else {
                    await directRef.set({ username: cleanUsername, ...updateData }, { merge: true });
                }
            }
            if (didResetPassword) invalidateUserSessionCache(cleanUsername);

            if (didResetPassword) {
                const logId = `fp-admin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                await db.collection('password_reset_requests').doc(logId).set({
                    id: logId,
                    username: cleanUsername,
                    display_name: updateData.display_name || userData.display_name || cleanUsername,
                    id_number: updateData.id_number !== undefined ? updateData.id_number : (userData.id_number || ''),
                    role: userData.role || 'Academic Aide',
                    status: 'admin_reset',
                    created_at: nowIso,
                    reviewed_by: reviewer,
                    reviewed_at: nowIso
                });
            }
        } catch (fsErr) {
            console.warn('Firestore adminResetUserPassword warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: didResetPassword ? 'ADMIN_PASSWORD_RESET' : 'RECOVERY_ID_UPDATED',
            category: 'Account Recovery',
            target: cleanUsername,
            details: didResetPassword
                ? `Academic Head reset password and/or recovery details for "${cleanUsername}".`
                : `Academic Head updated recovery ID/profile details for "${cleanUsername}".`
        });

        res.json({
            success: true,
            message: didResetPassword
                ? `Password and recovery details updated for ${cleanUsername}.`
                : `Recovery details updated for ${cleanUsername}.`
        });
    } catch (err) {
        console.error('Admin reset password error:', err);
        res.status(500).json({ error: err.message });
    }
};

// 11. Administrative Audit Trail API
exports.getAuditLogs = async (req, res) => {
    try {
        const limit = Math.min(500, Math.max(20, Number(req.query?.limit) || 200));
        const categoryFilter = String(req.query?.category || '').trim().toLowerCase();
        const searchFilter = String(req.query?.search || '').trim().toLowerCase();

        let logs = [];
        try {
            const { db } = require('../config/firestore');
            const snap = await db.collection('audit_logs').get();
            logs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        } catch (fsErr) {
            console.warn('Firestore getAuditLogs warning:', fsErr.message);
        }

        if (logs.length === 0 && knex.isMySqlAvailable() !== false) {
            try {
                await ensureMySqlAuditTable();
                logs = await knex('audit_logs').select('*').orderBy('timestamp', 'desc').limit(limit);
            } catch (dbErr) {
                knex.setMySqlUnavailable();
            }
        }

        // Sort newest first
        logs.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

        if (categoryFilter && categoryFilter !== 'all') {
            logs = logs.filter(l => String(l.category || '').toLowerCase() === categoryFilter);
        }
        if (searchFilter) {
            logs = logs.filter(l =>
                String(l.actor_username || '').toLowerCase().includes(searchFilter)
                || String(l.actor_name || '').toLowerCase().includes(searchFilter)
                || String(l.action || '').toLowerCase().includes(searchFilter)
                || String(l.target || '').toLowerCase().includes(searchFilter)
                || String(l.details || '').toLowerCase().includes(searchFilter)
                || String(l.category || '').toLowerCase().includes(searchFilter)
            );
        }

        res.json({
            success: true,
            total: logs.length,
            logs: logs.slice(0, limit)
        });
    } catch (err) {
        console.error('Error loading audit logs:', err);
        res.status(500).json({ error: err.message });
    }
};

exports.createClientAuditLog = async (req, res) => {
    try {
        const { action, category, target, details } = req.body || {};
        if (!action || typeof action !== 'string') {
            return res.status(400).json({ error: 'Audit action is required' });
        }
        const allowedClientCategories = new Set(['Data Export', 'Privacy', 'Scheduling', 'Faculty Management', 'File Management', 'Incident Response', 'General']);
        const safeCategory = allowedClientCategories.has(String(category || '')) ? String(category) : 'Data Export';
        const entry = await logAuditEvent(req, {
            action: String(action).toUpperCase().replace(/[^A-Z0-9_\-]/g, '_').slice(0, 64),
            category: safeCategory,
            target: String(target || '').slice(0, 255),
            details: String(details || '').slice(0, 1000),
            status: 'success'
        });
        res.json({ success: true, id: entry?.id || null });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

// ============================================================
// 12. PHASE 5: DATABASE BACKUP, RESTORATION DRILL & RECOVERY
// ============================================================
const BACKUP_EXPORT_COLLECTIONS = [
    'faculty',
    'rooms',
    'programs',
    'loads',
    'school_years',
    'settings',
    'request_history',
    'emails',
    'audit_logs',
    'security_incidents'
];
const CORE_RECOVERY_COLLECTIONS = [
    'faculty',
    'rooms',
    'programs',
    'loads',
    'school_years',
    'settings',
    'request_history'
];

function serializeBackupValue(val) {
    if (val === null || val === undefined) return val;
    if (typeof val?.toDate === 'function') return val.toDate().toISOString();
    if (typeof val === 'object' && typeof val._seconds === 'number') {
        return new Date(val._seconds * 1000).toISOString();
    }
    if (Array.isArray(val)) return val.map(serializeBackupValue);
    if (typeof val === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(val)) {
            out[k] = serializeBackupValue(v);
        }
        return out;
    }
    return val;
}

function computeBackupChecksum(collectionsObj) {
    const crypto = require('crypto');
    return crypto.createHash('sha256').update(JSON.stringify(collectionsObj), 'utf8').digest('hex');
}

function validateBackupSnapshotPayload(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
        return { valid: false, error: 'Backup snapshot payload is missing or invalid.' };
    }
    if (snapshot.format !== 'pup-pq-firestore-backup' || !snapshot.collections || typeof snapshot.collections !== 'object') {
        return { valid: false, error: 'Unrecognized backup format (expected pup-pq-firestore-backup v1.0).' };
    }
    const expectedChecksum = String(snapshot.checksumSha256 || '').trim().toLowerCase();
    const actualChecksum = computeBackupChecksum(snapshot.collections);
    if (!expectedChecksum || expectedChecksum !== actualChecksum) {
        return {
            valid: false,
            error: 'SHA-256 checksum verification failed. Backup file may be corrupted or modified.'
        };
    }
    const missingCore = ['faculty', 'rooms', 'programs', 'loads'].filter(col => !(col in snapshot.collections));
    if (missingCore.length > 0) {
        return {
            valid: false,
            error: `Backup is missing required academic collections: ${missingCore.join(', ')}.`
        };
    }
    const counts = {};
    let totalDocuments = 0;
    for (const [col, docs] of Object.entries(snapshot.collections)) {
        if (!docs || typeof docs !== 'object' || Array.isArray(docs)) {
            return { valid: false, error: `Collection "${col}" is malformed.` };
        }
        const n = Object.keys(docs).length;
        counts[col] = n;
        totalDocuments += n;
    }
    return { valid: true, actualChecksum, counts, totalDocuments };
}

exports.exportDatabaseBackup = async (req, res) => {
    try {
        const { db } = require('../config/firestore');
        const collections = {};
        const counts = {};
        let totalDocuments = 0;

        // Principle of Least Privilege: browser-downloaded snapshots exclude password hashes (users collection)
        for (const colName of BACKUP_EXPORT_COLLECTIONS) {
            const snap = await db.collection(colName).get();
            const docs = {};
            snap.docs.forEach(doc => {
                docs[doc.id] = serializeBackupValue(doc.data() || {});
            });
            collections[colName] = docs;
            counts[colName] = snap.size;
            totalDocuments += snap.size;
        }

        const checksumSha256 = computeBackupChecksum(collections);
        const now = new Date();
        const pad = n => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        const filename = `pup-pq-backup-${stamp}.json`;

        const snapshot = {
            format: 'pup-pq-firestore-backup',
            version: '1.0',
            projectId: process.env.FIREBASE_PROJECT_ID || 'pup-pq-scheduler-be242',
            createdAt: now.toISOString(),
            createdBy: req.user?.username || 'Academic Head',
            scope: 'academic_and_audit',
            checksumAlgorithm: 'sha256',
            checksumSha256,
            totalDocuments,
            counts,
            collections
        };

        // Update live BCDR backup telemetry (Phase 7 RPO tracking)
        await db.collection('settings').doc('bcdr_status').set({
            lastBackupAt: snapshot.createdAt,
            lastBackupFilename: filename,
            lastBackupDocs: totalDocuments,
            lastBackupChecksum: checksumSha256,
            lastBackupSource: 'in_app_head'
        }, { merge: true }).catch(() => { });

        await logAuditEvent(req, {
            action: 'DATABASE_BACKUP_EXPORTED',
            category: 'Database Security',
            target: filename,
            details: `Exported verified Firestore backup (${totalDocuments} documents across ${BACKUP_EXPORT_COLLECTIONS.length} collections; SHA-256 ${checksumSha256.slice(0, 12)}...).`
        });

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(JSON.stringify(snapshot, null, 2));
    } catch (err) {
        console.error('Export database backup error:', err);
        res.status(500).json({ error: err.message || 'Failed to generate Firestore backup' });
    }
};

exports.verifyDatabaseBackup = async (req, res) => {
    try {
        const snapshot = req.body?.snapshot || req.body;
        const validation = validateBackupSnapshotPayload(snapshot);
        if (!validation.valid) {
            return res.status(400).json({ success: false, error: validation.error });
        }

        const { db } = require('../config/firestore');
        const crypto = require('crypto');

        // 1. Compare counts against live Firestore
        const comparison = {};
        for (const colName of CORE_RECOVERY_COLLECTIONS) {
            const liveSnap = await db.collection(colName).get().catch(() => ({ size: 0 }));
            comparison[colName] = {
                backup: validation.counts[colName] || 0,
                live: liveSnap.size
            };
        }

        // 2. Execute isolated non-destructive round-trip restoration drill on Firestore
        const drillId = `drill-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        const testCol = db.collection('_restore_verification');
        const createdRefs = [];
        let verifiedSamples = 0;

        try {
            for (const colName of CORE_RECOVERY_COLLECTIONS) {
                const docsMap = snapshot.collections[colName] || {};
                const sampleEntries = Object.entries(docsMap).slice(0, 2);
                for (const [docId, docData] of sampleEntries) {
                    const testDocId = `${drillId}__${colName}__${String(docId).replace(/[\\/]/g, '_').slice(0, 60)}`;
                    const ref = testCol.doc(testDocId);
                    await ref.set({
                        _drillId: drillId,
                        _sourceCollection: colName,
                        _sourceDocId: docId,
                        _testedAt: new Date().toISOString(),
                        data: docData
                    });
                    createdRefs.push(ref);

                    const readBack = await ref.get();
                    if (!readBack.exists) {
                        throw new Error(`Read-back failed for ${colName}/${docId}`);
                    }
                    const expectedHash = crypto.createHash('sha256').update(JSON.stringify(docData)).digest('hex');
                    const actualHash = crypto.createHash('sha256').update(JSON.stringify(readBack.data()?.data || {})).digest('hex');
                    if (expectedHash !== actualHash) {
                        throw new Error(`Field fidelity mismatch for ${colName}/${docId}`);
                    }
                    verifiedSamples++;
                }
            }
        } finally {
            if (createdRefs.length > 0) {
                const batch = db.batch();
                createdRefs.forEach(ref => batch.delete(ref));
                await batch.commit().catch(() => { });
            }
        }

        // Update live BCDR restoration drill telemetry (Phase 7 periodic drill tracking)
        await db.collection('settings').doc('bcdr_status').set({
            lastDrillAt: new Date().toISOString(),
            lastDrillId: drillId,
            lastDrillStatus: 'PASSED',
            lastDrillSamples: verifiedSamples
        }, { merge: true }).catch(() => { });

        await logAuditEvent(req, {
            action: 'DATABASE_RESTORE_TESTED',
            category: 'Database Security',
            target: drillId,
            details: `Restoration drill PASSED: verified SHA-256 (${validation.actualChecksum.slice(0, 12)}...), ${validation.totalDocuments} total docs, and ${verifiedSamples} live Firestore round-trip sample(s) cleaned up.`
        });

        res.json({
            success: true,
            drillId,
            createdAt: snapshot.createdAt || null,
            checksumSha256: validation.actualChecksum,
            totalDocuments: validation.totalDocuments,
            verifiedSamples,
            comparison
        });
    } catch (err) {
        console.error('Verify database backup error:', err);
        res.status(500).json({ success: false, error: err.message || 'Database restoration drill failed' });
    }
};

exports.restoreDatabaseBackup = async (req, res) => {
    try {
        const { snapshot, confirmText, collections: requestedCollections } = req.body || {};
        if (String(confirmText || '').trim().toUpperCase() !== 'RESTORE') {
            return res.status(400).json({ error: 'Explicit confirmation ("RESTORE") is required to execute database recovery.' });
        }
        const validation = validateBackupSnapshotPayload(snapshot);
        if (!validation.valid) {
            return res.status(400).json({ error: validation.error });
        }

        const allowedRecoverySet = new Set(CORE_RECOVERY_COLLECTIONS);
        const targetCollections = Array.isArray(requestedCollections) && requestedCollections.length > 0
            ? requestedCollections.filter(c => allowedRecoverySet.has(c))
            : CORE_RECOVERY_COLLECTIONS;
        if (targetCollections.length === 0) {
            return res.status(400).json({ error: 'Please select at least one valid academic collection to restore.' });
        }

        const { db, sanitizeDocId } = require('../config/firestore');
        let restoredDocs = 0;
        const restoredCounts = {};

        // Restore ONLY selected core academic collections — never overwrite users or immutable audit_logs
        for (const colName of targetCollections) {
            const docsMap = snapshot.collections[colName];
            if (!docsMap || typeof docsMap !== 'object') continue;
            const entries = Object.entries(docsMap);
            for (let i = 0; i < entries.length; i += 400) {
                const chunk = entries.slice(i, i + 400);
                const batch = db.batch();
                for (const [docId, docData] of chunk) {
                    const safeId = colName === 'loads' || colName === 'request_history'
                        ? String(docId).replace(/[\\/]/g, '_')
                        : sanitizeDocId(docId);
                    batch.set(db.collection(colName).doc(safeId), docData, { merge: true });
                }
                await batch.commit();
                restoredDocs += chunk.length;
            }
            restoredCounts[colName] = entries.length;
        }

        await db.collection('settings').doc('bcdr_status').set({
            lastRestoreAt: new Date().toISOString(),
            lastRestoreDocs: restoredDocs,
            lastRestoreCollections: Object.keys(restoredCounts),
            lastRestoreBy: req.user?.username || 'Academic Head'
        }, { merge: true }).catch(() => { });

        await logAuditEvent(req, {
            action: 'DATABASE_RESTORED',
            category: 'Database Security',
            target: `Backup ${snapshot.createdAt || 'unknown'}`,
            details: `Restored ${restoredDocs} document(s) across [${Object.keys(restoredCounts).join(', ')}] (SHA-256 ${validation.actualChecksum.slice(0, 12)}...). Users and audit_logs preserved.`
        });

        res.json({
            success: true,
            restoredDocs,
            restoredCounts,
            checksumSha256: validation.actualChecksum
        });
    } catch (err) {
        console.error('Restore database backup error:', err);
        res.status(500).json({ error: err.message || 'Database restoration failed' });
    }
};

exports.getBcdrStatus = async (req, res) => {
    try {
        const { db } = require('../config/firestore');
        const doc = await db.collection('settings').doc('bcdr_status').get().catch(() => ({ exists: false }));
        const status = doc.exists ? (doc.data() || {}) : {};
        const nowMs = Date.now();
        const rpoTargetHours = 24;
        const rtoTargetHours = 2;
        const drillTargetDays = 30;

        const lastBackupMs = status.lastBackupAt ? new Date(status.lastBackupAt).getTime() : 0;
        const lastDrillMs = status.lastDrillAt ? new Date(status.lastDrillAt).getTime() : 0;
        const hoursSinceBackup = lastBackupMs ? Number(((nowMs - lastBackupMs) / (1000 * 60 * 60)).toFixed(1)) : null;
        const daysSinceDrill = lastDrillMs ? Number(((nowMs - lastDrillMs) / (1000 * 60 * 60 * 24)).toFixed(1)) : null;

        res.json({
            success: true,
            objectives: {
                rpoTargetHours,
                rtoTargetHours,
                drillTargetDays
            },
            status: {
                ...status,
                hoursSinceBackup,
                daysSinceDrill,
                rpoCompliant: hoursSinceBackup !== null && hoursSinceBackup <= rpoTargetHours,
                drillCompliant: daysSinceDrill !== null && daysSinceDrill <= drillTargetDays
            },
            restorationPriority: [
                { tier: 'Tier 0 (RTO <= 30m)', functions: 'Authentication, RBAC & Firestore Security Rules' },
                { tier: 'Tier 1 (RTO <= 1h)', functions: 'Core Master Data (faculty, rooms, programs, school_years)' },
                { tier: 'Tier 1 (RTO <= 2h)', functions: 'Class Workloads & Timetables (loads, settings)' },
                { tier: 'Tier 2 (RTO <= 4h)', functions: 'Approval Queue (request_history) & File Management' },
                { tier: 'Tier 3 (RTO <= 24h)', functions: 'Email Dispatch Logs, Analytics & Exports' }
            ]
        });
    } catch (err) {
        console.error('Get BCDR status error:', err);
        res.status(500).json({ error: err.message || 'Failed to fetch BCDR status' });
    }
};

exports.exportOfflineContinuityKit = async (req, res) => {
    try {
        const { db } = require('../config/firestore');
        const xlsx = require('xlsx');
        const { buildContinuityWorkbook } = require('../scripts/export-offline-continuity-kit');

        const collections = {};
        for (const colName of ['faculty', 'rooms', 'programs', 'loads', 'school_years']) {
            const snap = await db.collection(colName).get();
            const docs = {};
            snap.docs.forEach(doc => {
                docs[doc.id] = serializeBackupValue(doc.data() || {});
            });
            collections[colName] = docs;
        }

        const checksumSha256 = computeBackupChecksum(collections);
        const now = new Date();
        const snapshot = {
            format: 'pup-pq-firestore-backup',
            version: '1.0',
            createdAt: now.toISOString(),
            checksumSha256,
            collections
        };

        const wb = buildContinuityWorkbook(snapshot);
        const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
        const stamp = now.toISOString().slice(0, 10).replace(/-/g, '');
        const filename = `PUP_PQ_Offline_Continuity_Kit_${stamp}.xlsx`;

        await logAuditEvent(req, {
            action: 'OFFLINE_CONTINUITY_KIT_EXPORTED',
            category: 'Database Security',
            target: filename,
            details: `Exported Offline Spreadsheet Scheduling Continuity Kit (${Object.keys(collections.loads).length} loads, ${Object.keys(collections.faculty).length} faculty, ${Object.keys(collections.rooms).length} rooms).`
        });

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.send(buffer);
    } catch (err) {
        console.error('Export offline continuity kit error:', err);
        res.status(500).json({ error: err.message || 'Failed to generate Offline Continuity Kit' });
    }
};

// ============================================================
// 13. PHASE 6: SECURITY OPERATIONS & INCIDENT RESPONSE API
// ============================================================
const INCIDENT_SEVERITIES = new Set(['Low', 'Medium', 'High', 'Critical']);
const INCIDENT_STATUSES = new Set(['Open', 'Investigating', 'Contained', 'Resolved']);
const INCIDENT_CATEGORIES = new Set([
    'Unauthorized Access',
    'Compromised Account',
    'Brute-Force / Lockout',
    'Unauthorized Schedule Modification',
    'Unauthorized Faculty Record Change',
    'Malicious File Upload',
    'Data Privacy (RA 10173)',
    'Backup / Recovery Event',
    'Other'
]);

async function resolveUserDocForContainment(db, username) {
    const directRef = db.collection('users').doc(username);
    const directSnap = await directRef.get();
    if (directSnap.exists) {
        return { ref: directRef, data: directSnap.data() || {} };
    }
    const qSnap = await db.collection('users').where('username', '==', username).limit(1).get();
    if (!qSnap.empty) {
        return { ref: qSnap.docs[0].ref, data: qSnap.docs[0].data() || {} };
    }
    return null;
}

exports.disableUserAccount = async (req, res) => {
    try {
        const username = String(req.params?.username || '').trim();
        const reason = String(req.body?.reason || 'Compromised or suspicious account activity').trim().slice(0, 500);
        if (!isValidUsername(username)) {
            return res.status(400).json({ error: 'Invalid username.' });
        }
        if (username.toLowerCase() === String(req.user?.username || '').toLowerCase()) {
            return res.status(400).json({ error: 'You cannot disable your own currently active Academic Head account.' });
        }

        const { db } = require('../config/firestore');
        const resolved = await resolveUserDocForContainment(db, username);
        if (!resolved) {
            return res.status(404).json({ error: `User account "${username}" not found.` });
        }

        const nextTokenVersion = Math.max(1, Number(resolved.data.token_version || 1) || 1) + 1;
        const nowIso = new Date().toISOString();
        await resolved.ref.set({
            disabled: true,
            disabled_reason: reason,
            disabled_at: nowIso,
            disabled_by: req.user?.username || 'Academic Head',
            token_version: nextTokenVersion
        }, { merge: true });

        invalidateUserSessionCache(username);

        await logAuditEvent(req, {
            action: 'ACCOUNT_DISABLED_CONTAINMENT',
            category: 'Incident Response',
            target: username,
            details: `Immediately disabled account "${username}" and revoked all active sessions (token v${nextTokenVersion}). Reason: ${reason}`,
            status: 'success',
            severity: 'HIGH'
        });

        res.json({
            success: true,
            username,
            disabled: true,
            tokenVersion: nextTokenVersion,
            disabledAt: nowIso
        });
    } catch (err) {
        console.error('Disable user account error:', err);
        res.status(500).json({ error: err.message || 'Failed to disable user account' });
    }
};

exports.enableUserAccount = async (req, res) => {
    try {
        const username = String(req.params?.username || '').trim();
        if (!isValidUsername(username)) {
            return res.status(400).json({ error: 'Invalid username.' });
        }
        const { db } = require('../config/firestore');
        const resolved = await resolveUserDocForContainment(db, username);
        if (!resolved) {
            return res.status(404).json({ error: `User account "${username}" not found.` });
        }

        const nextTokenVersion = Math.max(1, Number(resolved.data.token_version || 1) || 1) + 1;
        await resolved.ref.set({
            disabled: false,
            disabled_reason: '',
            disabled_at: '',
            token_version: nextTokenVersion
        }, { merge: true });

        invalidateUserSessionCache(username);

        await logAuditEvent(req, {
            action: 'ACCOUNT_REENABLED',
            category: 'Incident Response',
            target: username,
            details: `Re-enabled account "${username}" (fresh sign-in required; token v${nextTokenVersion}).`,
            status: 'success',
            severity: 'MEDIUM'
        });

        res.json({ success: true, username, disabled: false, tokenVersion: nextTokenVersion });
    } catch (err) {
        console.error('Enable user account error:', err);
        res.status(500).json({ error: err.message || 'Failed to re-enable user account' });
    }
};

exports.revokeUserSessions = async (req, res) => {
    try {
        const username = String(req.params?.username || '').trim();
        const reason = String(req.body?.reason || 'Administrative session revocation').trim().slice(0, 500);
        if (!isValidUsername(username)) {
            return res.status(400).json({ error: 'Invalid username.' });
        }
        const { db } = require('../config/firestore');
        const resolved = await resolveUserDocForContainment(db, username);
        if (!resolved) {
            return res.status(404).json({ error: `User account "${username}" not found.` });
        }

        const nextTokenVersion = Math.max(1, Number(resolved.data.token_version || 1) || 1) + 1;
        await resolved.ref.set({ token_version: nextTokenVersion }, { merge: true });
        invalidateUserSessionCache(username);

        await logAuditEvent(req, {
            action: 'USER_SESSIONS_REVOKED',
            category: 'Incident Response',
            target: username,
            details: `Revoked all active sessions for "${username}" (token v${nextTokenVersion}). Reason: ${reason}`,
            status: 'success',
            severity: 'HIGH'
        });

        res.json({ success: true, username, tokenVersion: nextTokenVersion });
    } catch (err) {
        console.error('Revoke user sessions error:', err);
        res.status(500).json({ error: err.message || 'Failed to revoke user sessions' });
    }
};

exports.getSecurityOperationsOverview = async (req, res) => {
    try {
        const { db } = require('../config/firestore');
        const [auditSnap, usersSnap, incidentsSnap, settingsDoc] = await Promise.all([
            db.collection('audit_logs').get().catch(() => ({ docs: [] })),
            db.collection('users').get().catch(() => ({ docs: [] })),
            db.collection('security_incidents').get().catch(() => ({ docs: [] })),
            db.collection('settings').doc('general').get().catch(() => ({ exists: false }))
        ]);

        const nowMs = Date.now();
        const dayMs = 24 * 60 * 60 * 1000;
        const weekMs = 7 * dayMs;

        const logs = auditSnap.docs.map(d => ({ id: d.id, ...d.data() }))
            .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());

        let failedLogins24h = 0;
        let lockouts24h = 0;
        let accessDenied24h = 0;
        let highSeverity7d = 0;
        const suspiciousAlerts = [];
        const recordChanges = [];

        const suspiciousActions = new Set([
            'LOGIN_FAILED',
            'LOGIN_LOCKED',
            'LOGIN_SPRAY_BLOCKED',
            'LOGIN_BLOCKED_DISABLED',
            'SESSION_BLOCKED_DISABLED_ACCOUNT',
            'SESSION_REVOKED_ACCESS_BLOCKED',
            'ACCESS_DENIED_RBAC',
            'SCHEDULE_TAMPER_BLOCKED',
            'FILE_UPLOAD_REJECTED',
            'ACCOUNT_DISABLED_CONTAINMENT',
            'USER_SESSIONS_REVOKED'
        ]);
        const academicChangeActions = new Set([
            'LOAD_SAVED',
            'LOAD_DELETED',
            'FACULTY_SAVED',
            'FACULTY_DELETED',
            'FACULTY_STATUS_UPDATED',
            'ROOM_SAVED',
            'ROOM_DELETED',
            'SUBJECT_ADDED',
            'SUBJECT_UPDATED',
            'SUBJECT_DELETED',
            'CHANGE_REQUEST_APPROVED',
            'DATABASE_RESTORED'
        ]);

        for (const entry of logs) {
            const ts = new Date(entry.timestamp || 0).getTime();
            const within24h = Number.isFinite(ts) && (nowMs - ts) <= dayMs;
            const within7d = Number.isFinite(ts) && (nowMs - ts) <= weekMs;

            if (within24h) {
                if (entry.action === 'LOGIN_FAILED') failedLogins24h++;
                if (entry.action === 'LOGIN_LOCKED' || entry.action === 'LOGIN_SPRAY_BLOCKED') lockouts24h++;
                if (entry.action === 'ACCESS_DENIED_RBAC' || entry.action === 'SCHEDULE_TAMPER_BLOCKED' || entry.status === 'denied') accessDenied24h++;
            }
            if (within7d && (entry.severity === 'HIGH' || entry.severity === 'CRITICAL' || entry.status === 'denied')) {
                highSeverity7d++;
            }
            if (suspiciousActions.has(entry.action) && suspiciousAlerts.length < 30) {
                suspiciousAlerts.push(entry);
            }
            if (academicChangeActions.has(entry.action) && recordChanges.length < 40) {
                recordChanges.push(entry);
            }
        }

        const users = usersSnap.docs.map(d => {
            const u = d.data() || {};
            return {
                username: u.username || d.id,
                display_name: u.display_name || u.username || d.id,
                role: u.role || 'Academic Aide',
                disabled: u.disabled === true || u.disabled === 1 || u.disabled === 'true',
                disabled_reason: u.disabled_reason || '',
                disabled_at: u.disabled_at || '',
                token_version: Math.max(1, Number(u.token_version || 1) || 1)
            };
        });

        const incidents = incidentsSnap.docs.map(d => ({ id: d.id, ...d.data() }))
            .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

        const openIncidents = incidents.filter(i => i.status !== 'Resolved').length;
        const scheduleLocked = settingsDoc.exists ? String(settingsDoc.data()?.schedule_locked) === 'true' : false;

        res.json({
            success: true,
            metrics: {
                failedLogins24h,
                lockouts24h,
                accessDenied24h,
                highSeverity7d,
                disabledAccounts: users.filter(u => u.disabled).length,
                openIncidents,
                totalIncidents: incidents.length,
                scheduleLocked
            },
            users,
            suspiciousAlerts,
            recordChanges,
            incidents
        });
    } catch (err) {
        console.error('Security operations overview error:', err);
        res.status(500).json({ error: err.message || 'Failed to load security operations overview' });
    }
};

exports.getSecurityIncidents = async (req, res) => {
    try {
        const { db } = require('../config/firestore');
        const snap = await db.collection('security_incidents').get();
        const incidents = snap.docs.map(d => ({ id: d.id, ...d.data() }))
            .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
        res.json({ success: true, incidents });
    } catch (err) {
        console.error('Get security incidents error:', err);
        res.status(500).json({ error: err.message || 'Failed to load security incidents' });
    }
};

exports.createSecurityIncident = async (req, res) => {
    try {
        const b = req.body || {};
        const title = String(b.title || '').trim().slice(0, 200);
        const severity = INCIDENT_SEVERITIES.has(String(b.severity || '').trim()) ? String(b.severity).trim() : 'High';
        const category = INCIDENT_CATEGORIES.has(String(b.category || '').trim()) ? String(b.category).trim() : 'Unauthorized Access';
        const status = INCIDENT_STATUSES.has(String(b.status || '').trim()) ? String(b.status).trim() : 'Open';
        const affectedAccount = String(b.affectedAccount || '').trim().slice(0, 120);
        const affectedRecords = String(b.affectedRecords || '').trim().slice(0, 500);
        const summary = String(b.summary || '').trim().slice(0, 2000);
        const containmentActions = String(b.containmentActions || '').trim().slice(0, 2000);
        const correctiveActions = String(b.correctiveActions || '').trim().slice(0, 2000);
        const backupRestoredRef = String(b.backupRestoredRef || '').trim().slice(0, 255);

        if (!title || !summary) {
            return res.status(400).json({ error: 'Incident title and summary are required.' });
        }

        const crypto = require('crypto');
        const nowIso = new Date().toISOString();
        const id = `INC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const incident = {
            id,
            title,
            severity,
            category,
            status,
            affected_account: affectedAccount,
            affected_records: affectedRecords,
            summary,
            containment_actions: containmentActions,
            corrective_actions: correctiveActions,
            backup_restored_ref: backupRestoredRef,
            reported_by: req.user?.displayName || req.user?.username || 'Academic Head',
            reported_by_username: req.user?.username || '',
            created_at: nowIso,
            updated_at: nowIso,
            resolved_at: status === 'Resolved' ? nowIso : ''
        };

        const { db } = require('../config/firestore');
        await db.collection('security_incidents').doc(id).set(incident);

        await logAuditEvent(req, {
            action: 'SECURITY_INCIDENT_LOGGED',
            category: 'Incident Response',
            target: `${id} (${severity})`,
            details: `Documented incident "${title}" [${category}, status: ${status}]. Affected: ${affectedAccount || 'N/A'}.`,
            status: 'success',
            severity: severity === 'Critical' ? 'CRITICAL' : 'HIGH'
        });

        res.json({ success: true, incident });
    } catch (err) {
        console.error('Create security incident error:', err);
        res.status(500).json({ error: err.message || 'Failed to record security incident' });
    }
};

exports.updateSecurityIncident = async (req, res) => {
    try {
        const id = String(req.params?.id || '').trim();
        if (!id || !/^[A-Za-z0-9_\-]+$/.test(id)) {
            return res.status(400).json({ error: 'Invalid incident ID.' });
        }
        const b = req.body || {};
        const updates = {
            updated_at: new Date().toISOString(),
            updated_by: req.user?.displayName || req.user?.username || 'Academic Head'
        };
        if (b.status !== undefined) {
            if (!INCIDENT_STATUSES.has(String(b.status).trim())) {
                return res.status(400).json({ error: 'Invalid incident status.' });
            }
            updates.status = String(b.status).trim();
            if (updates.status === 'Resolved') updates.resolved_at = updates.updated_at;
        }
        if (b.severity !== undefined && INCIDENT_SEVERITIES.has(String(b.severity).trim())) {
            updates.severity = String(b.severity).trim();
        }
        if (b.containmentActions !== undefined) updates.containment_actions = String(b.containmentActions).trim().slice(0, 2000);
        if (b.correctiveActions !== undefined) updates.corrective_actions = String(b.correctiveActions).trim().slice(0, 2000);
        if (b.backupRestoredRef !== undefined) updates.backup_restored_ref = String(b.backupRestoredRef).trim().slice(0, 255);
        if (b.summary !== undefined && String(b.summary).trim()) updates.summary = String(b.summary).trim().slice(0, 2000);

        const { db } = require('../config/firestore');
        const ref = db.collection('security_incidents').doc(id);
        const snap = await ref.get();
        if (!snap.exists) {
            return res.status(404).json({ error: `Security incident "${id}" not found.` });
        }

        await ref.set(updates, { merge: true });

        await logAuditEvent(req, {
            action: 'SECURITY_INCIDENT_UPDATED',
            category: 'Incident Response',
            target: id,
            details: `Updated incident ${id}${updates.status ? ` -> status: ${updates.status}` : ''}${updates.corrective_actions ? ' (corrective actions recorded)' : ''}.`,
            status: 'success',
            severity: 'MEDIUM'
        });

        res.json({ success: true, id, updates });
    } catch (err) {
        console.error('Update security incident error:', err);
        res.status(500).json({ error: err.message || 'Failed to update security incident' });
    }
};

// ============================================================
// 14. MULTI-CURRICULUM VERSION MANAGEMENT (NEW vs OLD CURRICULUM)
// ============================================================
exports.createProgramCurriculum = async (req, res) => {
    try {
        const { program_name, curriculum_name, copy_from, set_active } = req.body || {};
        if (!isText(program_name, 100) || !isText(curriculum_name, 100)) {
            return res.status(400).json({ error: 'Program name and curriculum version name are required.' });
        }
        const trimmedProgram = program_name.trim();
        const trimmedCurriculum = curriculum_name.trim();
        const shouldActivate = set_active === true || set_active === 'true';

        const { db, sanitizeDocId } = require('../config/firestore');
        const resolved = await resolveProgramDoc(db, sanitizeDocId, trimmedProgram);
        const currentActive = String(resolved.data.activeCurriculum || 'Default Curriculum').trim() || 'Default Curriculum';
        const curriculums = (resolved.data.curriculums && typeof resolved.data.curriculums === 'object' && !Array.isArray(resolved.data.curriculums))
            ? { ...resolved.data.curriculums }
            : {};

        if (!Array.isArray(curriculums[currentActive])) {
            curriculums[currentActive] = Array.isArray(resolved.data.subjects) ? [...resolved.data.subjects] : [];
        }
        if (curriculums[trimmedCurriculum]) {
            return res.status(400).json({ error: `Curriculum "${trimmedCurriculum}" already exists for ${trimmedProgram}.` });
        }

        const sourceName = String(copy_from || '').trim();
        const seededSubjects = (sourceName && Array.isArray(curriculums[sourceName]))
            ? curriculums[sourceName].map(s => ({ ...s, program_name: trimmedProgram }))
            : [];

        curriculums[trimmedCurriculum] = seededSubjects;
        const nextActive = shouldActivate ? trimmedCurriculum : currentActive;
        const nextActiveSubjects = curriculums[nextActive] || [];

        await resolved.ref.set({
            name: trimmedProgram,
            sections: resolved.data.sections || [],
            activeCurriculum: nextActive,
            curriculums,
            subjects: nextActiveSubjects
        }, { merge: true });
        if (resolved.legacyRef) {
            await resolved.legacyRef.delete().catch(() => { });
        }

        await logAuditEvent(req, {
            action: 'CURRICULUM_CREATED',
            category: 'Program Resources',
            target: `${trimmedProgram} — ${trimmedCurriculum}`,
            details: `Created curriculum "${trimmedCurriculum}" for ${trimmedProgram}${sourceName ? ` (copied ${seededSubjects.length} subjects from "${sourceName}")` : ' (empty)'}${shouldActivate ? ' and set as ACTIVE.' : '.'}`
        });

        res.json({
            success: true,
            program: trimmedProgram,
            curriculumName: trimmedCurriculum,
            activeCurriculum: nextActive,
            subjectCount: seededSubjects.length
        });
    } catch (err) {
        console.error('Create program curriculum error:', err);
        res.status(500).json({ error: err.message || 'Failed to create curriculum version' });
    }
};

exports.setProgramActiveCurriculum = async (req, res) => {
    try {
        const { program_name, curriculum_name } = req.body || {};
        if (!isText(program_name, 100) || !isText(curriculum_name, 100)) {
            return res.status(400).json({ error: 'Program name and curriculum name are required.' });
        }
        const trimmedProgram = program_name.trim();
        const trimmedCurriculum = curriculum_name.trim();

        const { db, sanitizeDocId } = require('../config/firestore');
        const resolved = await resolveProgramDoc(db, sanitizeDocId, trimmedProgram);
        const currentActive = String(resolved.data.activeCurriculum || 'Default Curriculum').trim() || 'Default Curriculum';
        const curriculums = (resolved.data.curriculums && typeof resolved.data.curriculums === 'object' && !Array.isArray(resolved.data.curriculums))
            ? { ...resolved.data.curriculums }
            : {};

        if (!Array.isArray(curriculums[currentActive])) {
            curriculums[currentActive] = Array.isArray(resolved.data.subjects) ? [...resolved.data.subjects] : [];
        }
        if (!Array.isArray(curriculums[trimmedCurriculum])) {
            return res.status(404).json({ error: `Curriculum "${trimmedCurriculum}" was not found for ${trimmedProgram}.` });
        }

        const activeSubjects = curriculums[trimmedCurriculum];
        await resolved.ref.set({
            name: trimmedProgram,
            sections: resolved.data.sections || [],
            activeCurriculum: trimmedCurriculum,
            curriculums,
            subjects: activeSubjects
        }, { merge: true });
        if (resolved.legacyRef) {
            await resolved.legacyRef.delete().catch(() => { });
        }

        await logAuditEvent(req, {
            action: 'CURRICULUM_ACTIVATED',
            category: 'Program Resources',
            target: `${trimmedProgram} — ${trimmedCurriculum}`,
            details: `Set "${trimmedCurriculum}" (${activeSubjects.length} subjects) as the ACTIVE curriculum for ${trimmedProgram}.`
        });

        res.json({
            success: true,
            program: trimmedProgram,
            activeCurriculum: trimmedCurriculum,
            subjectCount: activeSubjects.length
        });
    } catch (err) {
        console.error('Set active curriculum error:', err);
        res.status(500).json({ error: err.message || 'Failed to activate curriculum version' });
    }
};

exports.deleteProgramCurriculum = async (req, res) => {
    try {
        const { program_name, curriculum_name } = req.body || {};
        if (!isText(program_name, 100) || !isText(curriculum_name, 100)) {
            return res.status(400).json({ error: 'Program name and curriculum name are required.' });
        }
        const trimmedProgram = program_name.trim();
        const trimmedCurriculum = curriculum_name.trim();

        const { db, sanitizeDocId } = require('../config/firestore');
        const resolved = await resolveProgramDoc(db, sanitizeDocId, trimmedProgram);
        const currentActive = String(resolved.data.activeCurriculum || 'Default Curriculum').trim() || 'Default Curriculum';
        if (trimmedCurriculum === currentActive) {
            return res.status(400).json({ error: 'Cannot delete the currently active curriculum. Switch to another active curriculum first.' });
        }

        const curriculums = (resolved.data.curriculums && typeof resolved.data.curriculums === 'object' && !Array.isArray(resolved.data.curriculums))
            ? { ...resolved.data.curriculums }
            : {};
        if (!(trimmedCurriculum in curriculums)) {
            return res.status(404).json({ error: `Curriculum "${trimmedCurriculum}" not found.` });
        }
        delete curriculums[trimmedCurriculum];

        await resolved.ref.set({
            name: trimmedProgram,
            sections: resolved.data.sections || [],
            activeCurriculum: currentActive,
            curriculums,
            subjects: curriculums[currentActive] || resolved.data.subjects || []
        }, { merge: true });

        await logAuditEvent(req, {
            action: 'CURRICULUM_DELETED',
            category: 'Program Resources',
            target: `${trimmedProgram} — ${trimmedCurriculum}`,
            details: `Deleted non-active curriculum "${trimmedCurriculum}" from ${trimmedProgram}.`
        });

        res.json({ success: true, program: trimmedProgram, deletedCurriculum: trimmedCurriculum });
    } catch (err) {
        console.error('Delete program curriculum error:', err);
        res.status(500).json({ error: err.message || 'Failed to delete curriculum version' });
    }
};



