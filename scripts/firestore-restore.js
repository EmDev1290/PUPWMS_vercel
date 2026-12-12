#!/usr/bin/env node
/**
 * PUP PQ-Scheduler — Cloud Firestore Restoration & Recovery Verification Utility
 * Phase 5: Database Security Assessment (Backup Verification & Restore Testing)
 *
 * Modes:
 *   1. Offline Integrity Check (no DB writes):
 *        node scripts/firestore-restore.js --verify backups/<file>.json
 *   2. Dry-Run Comparison Against Live Firestore (read-only):
 *        node scripts/firestore-restore.js --dry-run backups/<file>.json
 *   3. Safe Live Restoration Drill (isolated _restore_verification namespace, auto-cleaned):
 *        node scripts/firestore-restore.js --test-restore backups/<file>.json
 *   4. Production Disaster Recovery (writes academic collections, preserves audit_logs):
 *        node scripts/firestore-restore.js --restore backups/<file>.json --confirm
 *        (add --include-users to also restore user accounts)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { computeCollectionsChecksum } = require('./firestore-backup');

const CORE_RESTORABLE_COLLECTIONS = [
    'faculty',
    'rooms',
    'programs',
    'loads',
    'school_years',
    'settings',
    'request_history'
];

function parseArgs(argv) {
    const opts = {
        mode: null,
        file: null,
        confirm: false,
        includeUsers: false,
        collections: null
    };
    for (let i = 2; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--verify' || arg === '--dry-run' || arg === '--test-restore' || arg === '--restore') {
            opts.mode = arg.replace(/^--/, '');
            if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
                opts.file = argv[++i];
            }
        } else if (arg === '--confirm') {
            opts.confirm = true;
        } else if (arg === '--include-users') {
            opts.includeUsers = true;
        } else if (arg === '--collections' && argv[i + 1]) {
            opts.collections = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
        } else if (!opts.file && !arg.startsWith('--')) {
            opts.file = arg;
        }
    }
    return opts;
}

function loadAndVerifyBackupFile(filePath) {
    const resolved = path.resolve(process.cwd(), filePath);
    if (!fs.existsSync(resolved)) {
        throw new Error(`Backup file not found: ${resolved}`);
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (err) {
        throw new Error(`Invalid JSON backup file: ${err.message}`);
    }

    if (parsed.format !== 'pup-pq-firestore-backup' || !parsed.collections || typeof parsed.collections !== 'object') {
        throw new Error('Unrecognized backup format (expected pup-pq-firestore-backup v1.0).');
    }

    const expectedChecksum = String(parsed.checksumSha256 || '').trim().toLowerCase();
    const actualChecksum = computeCollectionsChecksum(parsed.collections);
    if (!expectedChecksum || expectedChecksum !== actualChecksum) {
        throw new Error(`SHA-256 checksum mismatch! Expected ${expectedChecksum || 'missing'}, computed ${actualChecksum}. File may be corrupted or tampered with.`);
    }

    const missingCore = ['faculty', 'rooms', 'programs', 'loads'].filter(c => !(c in parsed.collections));
    if (missingCore.length > 0) {
        throw new Error(`Backup is missing core academic collections: ${missingCore.join(', ')}`);
    }

    const counts = {};
    let totalDocuments = 0;
    for (const [col, docs] of Object.entries(parsed.collections)) {
        if (!docs || typeof docs !== 'object' || Array.isArray(docs)) {
            throw new Error(`Collection "${col}" is malformed (expected object map of docId -> document).`);
        }
        const n = Object.keys(docs).length;
        counts[col] = n;
        totalDocuments += n;
    }

    return {
        resolved,
        snapshot: parsed,
        actualChecksum,
        counts,
        totalDocuments
    };
}

async function runDryRunComparison(db, verified) {
    console.log('\nLive Firestore Comparison (Dry Run — No Writes):');
    for (const [colName, backupCount] of Object.entries(verified.counts)) {
        const snap = await db.collection(colName).get();
        const diff = backupCount - snap.size;
        const diffLabel = diff === 0 ? 'exact match' : (diff > 0 ? `+${diff} in backup` : `${diff} vs live`);
        console.log(`  [DIFF]   ${colName.padEnd(26)} backup=${String(backupCount).padStart(4)} | live=${String(snap.size).padStart(4)} (${diffLabel})`);
    }
}

async function runIsolatedRestoreTest(db, verified) {
    const drillId = `drill-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const testCol = db.collection('_restore_verification');
    const createdDocRefs = [];

    console.log(`\nRunning Safe Isolated Restoration Drill (${drillId})...`);
    let verifiedCount = 0;

    try {
        for (const colName of CORE_RESTORABLE_COLLECTIONS) {
            const docsMap = verified.snapshot.collections[colName] || {};
            const docEntries = Object.entries(docsMap).slice(0, 3); // Test up to 3 representative records per collection
            for (const [docId, docData] of docEntries) {
                const testDocId = `${drillId}__${colName}__${String(docId).replace(/[\\/]/g, '_').slice(0, 80)}`;
                const ref = testCol.doc(testDocId);
                const payload = {
                    _drillId: drillId,
                    _sourceCollection: colName,
                    _sourceDocId: docId,
                    _testedAt: new Date().toISOString(),
                    data: docData
                };
                await ref.set(payload);
                createdDocRefs.push(ref);

                const readBack = await ref.get();
                if (!readBack.exists) {
                    throw new Error(`Read-back verification failed for ${colName}/${docId}`);
                }
                const expectedHash = crypto.createHash('sha256').update(JSON.stringify(docData)).digest('hex');
                const actualHash = crypto.createHash('sha256').update(JSON.stringify(readBack.data()?.data || {})).digest('hex');
                if (expectedHash !== actualHash) {
                    throw new Error(`Field fidelity mismatch during restore drill on ${colName}/${docId}`);
                }
                verifiedCount++;
            }
            console.log(`  [DRILL]  ${colName.padEnd(26)} ${docEntries.length}/${Object.keys(docsMap).length} sample record(s) written & verified`);
        }

        // Write audit trail record for compliance accountability
        const auditId = `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        await db.collection('audit_logs').doc(auditId).set({
            id: auditId,
            timestamp: new Date().toISOString(),
            actor_username: 'system_cli',
            actor_name: 'Database Restore Drill CLI',
            actor_role: 'System Administrator',
            action: 'DATABASE_RESTORE_TESTED',
            category: 'Database Security',
            target: path.basename(verified.resolved),
            details: `Isolated restore drill ${drillId} PASSED (${verifiedCount} sample records verified, SHA-256 ${verified.actualChecksum.slice(0, 12)}...).`,
            ip_address: 'cli',
            status: 'success'
        });

        // Update live BCDR restoration drill telemetry
        await db.collection('settings').doc('bcdr_status').set({
            lastDrillAt: new Date().toISOString(),
            lastDrillId: drillId,
            lastDrillStatus: 'PASSED',
            lastDrillSamples: verifiedCount,
            lastDrillBackupFile: path.basename(verified.resolved)
        }, { merge: true }).catch(() => { });

        console.log(`  [PASS]   All ${verifiedCount} test-restored record(s) matched 100% on Firestore read-back.`);
    } finally {
        if (createdDocRefs.length > 0) {
            const batch = db.batch();
            createdDocRefs.forEach(ref => batch.delete(ref));
            await batch.commit();
            console.log(`  [CLEAN]  Removed ${createdDocRefs.length} temporary drill record(s) from _restore_verification.`);
        }
    }
}

async function runLiveRestore(db, verified, includeUsers, requestedCollections) {
    const allowedSet = new Set(includeUsers ? [...CORE_RESTORABLE_COLLECTIONS, 'users'] : CORE_RESTORABLE_COLLECTIONS);
    const collectionsToRestore = Array.isArray(requestedCollections) && requestedCollections.length > 0
        ? requestedCollections.filter(c => allowedSet.has(c))
        : Array.from(allowedSet);
    if (collectionsToRestore.length === 0) {
        throw new Error('No valid restorable collections selected.');
    }

    console.log(`\nExecuting Production Firestore Recovery (${collectionsToRestore.join(', ')})...`);
    let restoredDocs = 0;

    for (const colName of collectionsToRestore) {
        const docsMap = verified.snapshot.collections[colName];
        if (!docsMap) continue;
        const entries = Object.entries(docsMap);
        for (let i = 0; i < entries.length; i += 400) {
            const chunk = entries.slice(i, i + 400);
            const batch = db.batch();
            for (const [docId, docData] of chunk) {
                batch.set(db.collection(colName).doc(String(docId)), docData, { merge: true });
            }
            await batch.commit();
            restoredDocs += chunk.length;
        }
        console.log(`  [RESTORE] ${colName.padEnd(25)} ${entries.length} document(s) restored`);
    }

    const auditId = `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    await db.collection('audit_logs').doc(auditId).set({
        id: auditId,
        timestamp: new Date().toISOString(),
        actor_username: 'system_cli',
        actor_name: 'Database Disaster Recovery CLI',
        actor_role: 'System Administrator',
        action: 'DATABASE_RESTORED',
        category: 'Database Security',
        target: path.basename(verified.resolved),
        details: `Restored ${restoredDocs} document(s) across ${collectionsToRestore.join(', ')} from backup created ${verified.snapshot.createdAt} (SHA-256 ${verified.actualChecksum.slice(0, 12)}...).`,
        ip_address: 'cli',
        status: 'success'
    });

    console.log(`  [DONE]    Successfully restored ${restoredDocs} document(s). audit_logs preserved.`);
}

async function main() {
    const opts = parseArgs(process.argv);
    if (!opts.mode || !opts.file) {
        console.log('Usage:');
        console.log('  node scripts/firestore-restore.js --verify <backup.json>');
        console.log('  node scripts/firestore-restore.js --dry-run <backup.json>');
        console.log('  node scripts/firestore-restore.js --test-restore <backup.json>');
        console.log('  node scripts/firestore-restore.js --restore <backup.json> --confirm [--include-users]');
        process.exit(1);
    }

    console.log('\n==============================================================');
    console.log(' PUP PQ-SCHEDULER — DATABASE RESTORATION & VERIFICATION');
    console.log('==============================================================');

    const verified = loadAndVerifyBackupFile(opts.file);
    console.log(`  [PASS]   Backup File    : ${verified.resolved}`);
    console.log(`  [PASS]   Created At     : ${verified.snapshot.createdAt}`);
    console.log(`  [PASS]   Total Docs     : ${verified.totalDocuments}`);
    console.log(`  [PASS]   SHA-256 Verified: ${verified.actualChecksum}`);

    if (opts.mode === 'verify') {
        console.log('\nBackup integrity verification PASSED.\n');
        return;
    }

    const { db } = require('../config/firestore');

    if (opts.mode === 'dry-run') {
        await runDryRunComparison(db, verified);
    } else if (opts.mode === 'test-restore') {
        await runDryRunComparison(db, verified);
        await runIsolatedRestoreTest(db, verified);
    } else if (opts.mode === 'restore') {
        if (!opts.confirm) {
            console.error('❌ Refusing to overwrite live Firestore without --confirm flag.');
            process.exit(1);
        }
        await runLiveRestore(db, verified, opts.includeUsers, opts.collections);
    }

    console.log('==============================================================\n');
}

if (require.main === module) {
    main().catch(err => {
        console.error('❌ Restore operation failed:', err.message || err);
        process.exit(1);
    });
}

module.exports = {
    CORE_RESTORABLE_COLLECTIONS,
    loadAndVerifyBackupFile
};
