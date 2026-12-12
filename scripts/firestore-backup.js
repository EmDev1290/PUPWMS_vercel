#!/usr/bin/env node
/**
 * PUP PQ-Scheduler — Cloud Firestore Automated Backup Utility
 * Phase 5: Database Security Assessment (Regular Backups & Checksum Integrity)
 *
 * Usage:
 *   node scripts/firestore-backup.js
 *   node scripts/firestore-backup.js --out backups/custom-snapshot.json
 *   node scripts/firestore-backup.js --keep 14
 *   node scripts/firestore-backup.js --academic-only
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { db } = require('../config/firestore');

const ACADEMIC_COLLECTIONS = [
    'faculty',
    'rooms',
    'programs',
    'loads',
    'school_years',
    'settings',
    'request_history'
];

const FULL_COLLECTIONS = [
    ...ACADEMIC_COLLECTIONS,
    'users',
    'emails',
    'password_reset_requests',
    'audit_logs',
    'security_incidents'
];

function serializeFirestoreValue(val) {
    if (val === null || val === undefined) return val;
    if (typeof val?.toDate === 'function') {
        return val.toDate().toISOString();
    }
    if (typeof val === 'object' && typeof val._seconds === 'number') {
        return new Date(val._seconds * 1000).toISOString();
    }
    if (Array.isArray(val)) {
        return val.map(serializeFirestoreValue);
    }
    if (typeof val === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(val)) {
            out[k] = serializeFirestoreValue(v);
        }
        return out;
    }
    return val;
}

function computeCollectionsChecksum(collectionsObj) {
    const canonical = JSON.stringify(collectionsObj);
    return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function parseArgs(argv) {
    const opts = {
        out: null,
        keep: 14,
        academicOnly: false
    };
    for (let i = 2; i < argv.length; i++) {
        if (argv[i] === '--out' && argv[i + 1]) {
            opts.out = argv[++i];
        } else if (argv[i] === '--keep' && argv[i + 1]) {
            opts.keep = Math.max(1, parseInt(argv[++i], 10) || 14);
        } else if (argv[i] === '--academic-only') {
            opts.academicOnly = true;
        }
    }
    return opts;
}

function formatTimestampForFilename(date = new Date()) {
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function pruneOldBackups(backupDir, keepCount) {
    if (!fs.existsSync(backupDir)) return 0;
    const files = fs.readdirSync(backupDir)
        .filter(f => /^pup-pq-backup-.*\.json$/.test(f))
        .map(f => ({
            name: f,
            fullPath: path.join(backupDir, f),
            mtime: fs.statSync(path.join(backupDir, f)).mtimeMs
        }))
        .sort((a, b) => b.mtime - a.mtime);

    let removed = 0;
    for (let i = keepCount; i < files.length; i++) {
        try {
            fs.unlinkSync(files[i].fullPath);
            removed++;
        } catch (_) { }
    }
    return removed;
}

async function runBackup() {
    const opts = parseArgs(process.argv);
    const targetCollections = opts.academicOnly ? ACADEMIC_COLLECTIONS : FULL_COLLECTIONS;
    const backupDir = path.resolve(__dirname, '..', 'backups');
    const outPath = opts.out
        ? path.resolve(process.cwd(), opts.out)
        : path.join(backupDir, `pup-pq-backup-${formatTimestampForFilename()}.json`);

    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    console.log('\n==============================================================');
    console.log(' PUP PQ-SCHEDULER — CLOUD FIRESTORE DATABASE BACKUP');
    console.log('==============================================================');
    console.log(`Scope: ${opts.academicOnly ? 'Academic Collections Only' : 'Full Database Snapshot'}`);

    const collections = {};
    const counts = {};
    let totalDocuments = 0;

    for (const colName of targetCollections) {
        const snap = await db.collection(colName).get();
        const docs = {};
        snap.docs.forEach(doc => {
            docs[doc.id] = serializeFirestoreValue(doc.data() || {});
        });
        collections[colName] = docs;
        counts[colName] = snap.size;
        totalDocuments += snap.size;
        console.log(`  [EXPORT] ${colName.padEnd(26)} ${snap.size} document(s)`);
    }

    const checksumSha256 = computeCollectionsChecksum(collections);
    const snapshot = {
        format: 'pup-pq-firestore-backup',
        version: '1.0',
        projectId: process.env.FIREBASE_PROJECT_ID || 'pup-pq-scheduler-be242',
        createdAt: new Date().toISOString(),
        scope: opts.academicOnly ? 'academic' : 'full',
        checksumAlgorithm: 'sha256',
        checksumSha256,
        totalDocuments,
        counts,
        collections
    };

    fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2), 'utf8');

    // Write a latest pointer file for automated restore verification workflows
    const latestFile = path.join(backupDir, 'latest-backup-path.txt');
    if (path.dirname(outPath) === backupDir) {
        fs.writeFileSync(latestFile, outPath, 'utf8');
        const pruned = pruneOldBackups(backupDir, opts.keep);
        if (pruned > 0) {
            console.log(`  [PRUNE]  Removed ${pruned} expired backup(s) (retention: ${opts.keep})`);
        }
    }

    console.log('--------------------------------------------------------------');
    console.log(`  Total Documents : ${totalDocuments}`);
    console.log(`  SHA-256 Checksum: ${checksumSha256}`);
    console.log(`  Saved To        : ${outPath}`);
    console.log('==============================================================\n');
}

if (require.main === module) {
    runBackup().catch(err => {
        console.error('❌ Firestore backup failed:', err);
        process.exit(1);
    });
}

module.exports = {
    ACADEMIC_COLLECTIONS,
    FULL_COLLECTIONS,
    serializeFirestoreValue,
    computeCollectionsChecksum
};
