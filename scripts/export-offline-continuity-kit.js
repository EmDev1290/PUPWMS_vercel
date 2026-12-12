#!/usr/bin/env node
/**
 * PUP PQ-Scheduler — Offline Spreadsheet Scheduling Continuity Kit Generator
 * Phase 7: Business Continuity, Backup, and Disaster Recovery
 *
 * Generates a self-contained multi-sheet Excel workbook (.xlsx) from any
 * verified Firestore backup JSON so the Academic Head & Aides can continue
 * scheduling offline if Render or Firebase becomes temporarily unavailable.
 *
 * Usage:
 *   node scripts/export-offline-continuity-kit.js backups/<backup>.json [--out <file.xlsx>]
 */
const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const { loadAndVerifyBackupFile } = require('./firestore-restore');

function parseArgs(argv) {
    const opts = { file: null, out: null };
    for (let i = 2; i < argv.length; i++) {
        if (argv[i] === '--out' && argv[i + 1]) {
            opts.out = argv[++i];
        } else if (!opts.file && !argv[i].startsWith('--')) {
            opts.file = argv[i];
        }
    }
    return opts;
}

function buildContinuityWorkbook(snapshot) {
    const wb = xlsx.utils.book_new();
    const cols = snapshot.collections || {};

    // Sheet 1: Contingency SOP & RTO/RPO Guide
    const sopRows = [
        ['PUP PQ-SCHEDULER — OFFLINE SPREADSHEET SCHEDULING CONTINGENCY KIT'],
        ['Generated From Backup:', snapshot.createdAt || 'Unknown'],
        ['Backup SHA-256 Checksum:', snapshot.checksumSha256 || 'N/A'],
        ['Recovery Objectives:', 'RTO <= 2 Hours (Core Scheduling) | RPO <= 24 Hours (Daily Backups)'],
        [''],
        ['WHEN TO USE THIS WORKBOOK'],
        ['1.', 'Activate if Render backend (pupwms-vercel.onrender.com) or Cloud Firestore is unreachable for > 30 minutes during active enrollment/scheduling.'],
        ['2.', 'Academic Head designates ONE master copy of this file (do not edit multiple copies simultaneously).'],
        ['3.', 'Record temporary additions/changes in the "Active_Schedules_Loads" sheet and highlight modified rows in yellow.'],
        ['4.', 'Before confirming any new slot, manually verify NO conflict on (a) Professor + Day + Time, (b) Building/Room + Day + Time, and (c) Section + Day + Time.'],
        ['5.', 'Verify assigned professor is marked ACTIVE in the "Faculty_Roster" sheet and Lec/Lab hours do not exceed "Curriculum_Subjects".'],
        ['6.', 'Once Render & Firebase recover, enter highlighted changes into PUP PQ-Scheduler (or re-import master spreadsheets) so Firestore remains the single source of truth.'],
        [''],
        ['RESTORATION PRIORITY ORDER'],
        ['Priority 1 (Tier 0 - < 30 min):', 'Authentication, RBAC & Firestore Security Rules (firebase deploy --only firestore:rules)'],
        ['Priority 2 (Tier 1 - < 1 hr):', 'Core Academic Master Data (faculty, rooms, programs, school_years)'],
        ['Priority 3 (Tier 1 - < 2 hrs):', 'Active Class Workloads & Timetables (loads, settings)'],
        ['Priority 4 (Tier 2 - < 4 hrs):', 'Approval Workflow Queue (request_history) & File Management Sync'],
        ['Priority 5 (Tier 3 - < 24 hrs):', 'Email Logs, Analytics Dashboards & Historical Reports']
    ];
    const wsSop = xlsx.utils.aoa_to_sheet(sopRows);
    wsSop['!cols'] = [{ wch: 30 }, { wch: 110 }];
    xlsx.utils.book_append_sheet(wb, wsSop, 'README_Contingency_SOP');

    // Sheet 2: Active Schedules / Workloads
    const loadDocs = Object.values(cols.loads || {});
    const loadRows = [
        ['Load ID', 'Academic Year', 'Semester', 'Program', 'Section', 'Professor', 'Subject', 'Component', 'Hours/Units', 'Load Type', 'Day', 'Time Range', 'Building', 'Room', 'Offline Edit Notes']
    ];
    loadDocs
        .sort((a, b) => String(a.prof || '').localeCompare(String(b.prof || '')))
        .forEach(l => {
            loadRows.push([
                l.id ?? '',
                l.sy || '',
                l.semester || '1',
                l.program || '',
                l.sec || '',
                l.prof || '',
                l.sub || '',
                l.component_type || 'Lec',
                Number(l.units || 0),
                l.load_type || l.loadType || 'Regular Load',
                l.day || '',
                l.time || '',
                l.building || '',
                l.room || '',
                ''
            ]);
        });
    const wsLoads = xlsx.utils.aoa_to_sheet(loadRows);
    wsLoads['!cols'] = [
        { wch: 12 }, { wch: 15 }, { wch: 10 }, { wch: 24 }, { wch: 14 },
        { wch: 28 }, { wch: 34 }, { wch: 12 }, { wch: 12 }, { wch: 22 },
        { wch: 12 }, { wch: 22 }, { wch: 18 }, { wch: 16 }, { wch: 26 }
    ];
    xlsx.utils.book_append_sheet(wb, wsLoads, 'Active_Schedules_Loads');

    // Sheet 3: Faculty Roster (RA 10173 Privacy Minimized — omits PRC licenses & compensation rates)
    const facDocs = Object.values(cols.faculty || {});
    const facRows = [
        ['Faculty ID', 'Full Name', 'Status', 'Program(s)', 'Classification', 'Employment Type', 'Preferred Subjects', 'Preferred Times', 'Institutional Email']
    ];
    facDocs
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
        .forEach(f => {
            const isActive = !(f.active === false || f.active === 0 || f.active === '0' || f.active === 'false');
            facRows.push([
                f.id || '',
                f.name || '',
                isActive ? 'ACTIVE' : 'INACTIVE',
                f.program || '',
                f.classification || '',
                f.employment_type || f.employmentType || '',
                f.preferred_subjects || f.preferredSubjects || '',
                f.preferred_times || f.preferredTimes || '',
                f.email || ''
            ]);
        });
    const wsFac = xlsx.utils.aoa_to_sheet(facRows);
    wsFac['!cols'] = [
        { wch: 16 }, { wch: 28 }, { wch: 12 }, { wch: 24 }, { wch: 16 },
        { wch: 18 }, { wch: 32 }, { wch: 28 }, { wch: 28 }
    ];
    xlsx.utils.book_append_sheet(wb, wsFac, 'Faculty_Roster');

    // Sheet 4: Rooms Directory
    const roomDocs = Object.values(cols.rooms || {});
    const roomRows = [['Building', 'Room Name']];
    roomDocs
        .sort((a, b) => `${a.building || ''} ${a.name || ''}`.localeCompare(`${b.building || ''} ${b.name || ''}`))
        .forEach(r => roomRows.push([r.building || '', r.name || '']));
    const wsRooms = xlsx.utils.aoa_to_sheet(roomRows);
    wsRooms['!cols'] = [{ wch: 26 }, { wch: 26 }];
    xlsx.utils.book_append_sheet(wb, wsRooms, 'Rooms_Directory');

    // Sheet 5 & 6: Curriculum Subjects & Program Sections
    const progDocs = Object.values(cols.programs || {});
    const subRows = [['Program', 'Year Level', 'Semester', 'Subject Name', 'Lec Hours', 'Lab Hours', 'Total Units', 'Bridging']];
    const secRows = [['Program', 'Section']];
    progDocs
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
        .forEach(p => {
            const progName = p.name || '';
            (Array.isArray(p.sections) ? p.sections : []).forEach(sec => {
                secRows.push([progName, sec]);
            });
            (Array.isArray(p.subjects) ? p.subjects : []).forEach(s => {
                subRows.push([
                    progName,
                    s.year_level || '1st Year',
                    s.semester || '1st Semester',
                    s.subject_name || s.name || '',
                    Number(s.lec_units ?? s.lec ?? 0),
                    Number(s.lab_units ?? s.lab ?? 0),
                    Number(s.units || 0),
                    s.is_bridging ? 'Yes' : 'No'
                ]);
            });
        });
    const wsSubs = xlsx.utils.aoa_to_sheet(subRows);
    wsSubs['!cols'] = [{ wch: 28 }, { wch: 14 }, { wch: 16 }, { wch: 40 }, { wch: 11 }, { wch: 11 }, { wch: 12 }, { wch: 10 }];
    xlsx.utils.book_append_sheet(wb, wsSubs, 'Curriculum_Subjects');

    const wsSecs = xlsx.utils.aoa_to_sheet(secRows);
    wsSecs['!cols'] = [{ wch: 30 }, { wch: 20 }];
    xlsx.utils.book_append_sheet(wb, wsSecs, 'Program_Sections');

    return wb;
}

function main() {
    const opts = parseArgs(process.argv);
    if (!opts.file) {
        console.log('Usage: node scripts/export-offline-continuity-kit.js backups/<backup>.json [--out <path.xlsx>]');
        process.exit(1);
    }

    const verified = loadAndVerifyBackupFile(opts.file);
    const wb = buildContinuityWorkbook(verified.snapshot);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const outPath = opts.out
        ? path.resolve(process.cwd(), opts.out)
        : path.join(path.dirname(verified.resolved), `PUP_PQ_Offline_Continuity_Kit_${stamp}.xlsx`);

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    xlsx.writeFile(wb, outPath);
    console.log(`✅ Offline Spreadsheet Scheduling Continuity Kit generated: ${outPath}`);
}

if (require.main === module) {
    try {
        main();
    } catch (err) {
        console.error('❌ Failed to generate Offline Continuity Kit:', err.message || err);
        process.exit(1);
    }
}

module.exports = { buildContinuityWorkbook };
