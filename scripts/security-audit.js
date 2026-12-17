#!/usr/bin/env node
/**
 * PUP PQ-Scheduler Automated Security & Firebase Configuration Audit Script
 * Phases 3–7 – Threat Modeling, Backend Enforcement, DB Security, SecOps & BCDR
 *
 * Run via: node scripts/security-audit.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let warnings = 0;
let failed = 0;

function pass(title, detail = '') {
    passed++;
    console.log(`  [PASS] ${title}${detail ? ' — ' + detail : ''}`);
}

function warn(title, detail = '') {
    warnings++;
    console.log(`  [WARN] ${title}${detail ? ' — ' + detail : ''}`);
}

function fail(title, detail = '') {
    failed++;
    console.log(`  [FAIL] ${title}${detail ? ' — ' + detail : ''}`);
}

function readRel(relPath) {
    const full = path.join(ROOT, relPath);
    if (!fs.existsSync(full)) return null;
    return fs.readFileSync(full, 'utf8');
}

console.log('\n==============================================================');
console.log(' PUP PQ-SCHEDULER — SECURITY & FIREBASE CONFIGURATION AUDIT');
console.log('==============================================================\n');

// 1. Firestore Security Rules Check
console.log('1. Cloud Firestore Security Rules');
const rules = readRel('firestore.rules');
if (!rules) {
    fail('firestore.rules missing');
} else if (/allow\s+read\s*,\s*write\s*:\s*if\s+true/i.test(rules)) {
    fail('firestore.rules allows unrestricted public read/write (if true)!');
} else if (/allow\s+read\s*,\s*write\s*:\s*if\s+false/i.test(rules)) {
    pass('firestore.rules denies direct client-side read/write (if false)');
} else {
    warn('firestore.rules uses custom conditions — manually review rules');
}

// 2. Firebase Hosting Security Headers & Ignore Rules
console.log('\n2. Firebase Hosting Configuration (firebase.json)');
const fbJsonRaw = readRel('firebase.json');
if (!fbJsonRaw) {
    fail('firebase.json missing');
} else {
    try {
        const fbJson = JSON.parse(fbJsonRaw);
        const headerStr = JSON.stringify(fbJson.hosting?.headers || []);
        if (headerStr.includes('Strict-Transport-Security') && headerStr.includes('X-Content-Type-Options') && headerStr.includes('X-Frame-Options')) {
            pass('HSTS, X-Content-Type-Options, and X-Frame-Options configured in firebase.json');
        } else {
            fail('Missing security headers in firebase.json');
        }
        const ignoreStr = JSON.stringify(fbJson.hosting?.ignore || []);
        if (ignoreStr.includes('serviceAccountKey.json') && ignoreStr.includes('.env')) {
            pass('Sensitive key files excluded from Firebase Hosting');
        } else {
            warn('Add serviceAccountKey.json and .env* to firebase.json hosting.ignore');
        }
    } catch (e) {
        fail('firebase.json is invalid JSON', e.message);
    }
}

// 3. Git Ignore & Credential Hygiene
console.log('\n3. Credential Hygiene & .gitignore');
const gitignore = readRel('.gitignore') || '';
if (gitignore.includes('.env') && gitignore.includes('serviceAccountKey.json') && gitignore.includes('firebase-adminsdk')) {
    pass('.gitignore excludes .env and Firebase Admin service account keys');
} else {
    fail('.gitignore is missing rules for .env or Firebase service account keys');
}

const codeFilesToScan = [
    'server.js',
    'middleware/auth.js',
    'config/firestore.js',
    'config/database.js',
    'routes/api.routes.js',
    'routes/auth.routes.js',
    'controllers/auth.controller.js',
    'controllers/api.controller.js',
    'utils/security.js'
];

const secretPatterns = [
    { name: 'Private Key Block', regex: /-----BEGIN (RSA |EC )?PRIVATE KEY-----/ },
    { name: 'Hardcoded Gmail App Password', regex: /vnhzgvvhdwrxcjly/i },
    { name: 'Hardcoded SMTP_PASS literal', regex: /SMTP_PASS\s*\|\|\s*['"][^'"]{4,}['"]/ },
    { name: 'Hardcoded Brevo/Resend/SendGrid API Key', regex: /(xkeysib-|re_[A-Za-z0-9]{20,}|SG\.[A-Za-z0-9_\-]{20,})/ }
];

let secretFound = false;
for (const rel of codeFilesToScan) {
    const content = readRel(rel);
    if (!content) continue;
    for (const pat of secretPatterns) {
        if (pat.regex.test(content)) {
            fail(`Potential secret found in ${rel}`, pat.name);
            secretFound = true;
        }
    }
}
if (!secretFound) {
    pass('No hardcoded API keys, private keys, or SMTP passwords detected in backend source files');
}

// 4. Route Authentication & RBAC Verification
console.log('\n4. API Authentication, RBAC & Schedule Protection');
const apiRoutes = readRel('routes/api.routes.js') || '';
const routeLines = apiRoutes.split(/\r?\n/).filter(l => /router\.(get|post|patch|put|delete)\s*\(/.test(l));
const unprotectedRoutes = routeLines.filter(l => !l.includes('verifyToken'));
if (unprotectedRoutes.length === 0) {
    pass(`All ${routeLines.length} routes in routes/api.routes.js require verifyToken`);
} else {
    unprotectedRoutes.forEach(r => fail('Unauthenticated API route detected', r.trim()));
}

const serverJs = readRel('server.js') || '';
const fileRoutes = [
    '/api/system-files',
    '/api/system-files/classification',
    '/api/upload-system-file',
    '/api/delete-system-file',
    '/api/download-system-file/:filename',
    '/api/scan-system-files'
];
let allFileRoutesProtected = true;
for (const fr of fileRoutes) {
    const line = serverJs.split(/\r?\n/).find(l => l.includes(`'${fr}'`));
    if (!line || !line.includes('verifyToken') || !line.includes('requireAcademicHead')) {
        fail(`File Management route missing verifyToken/requireAcademicHead`, fr);
        allFileRoutesProtected = false;
    }
}
if (allFileRoutesProtected) {
    pass('All 6 File Management routes enforce verifyToken + requireAcademicHead');
}

if (serverJs.includes('validateUploadedSpreadsheet') && serverJs.includes('0x50') && serverJs.includes('vbaProject.bin')) {
    pass('Deep spreadsheet magic-byte, VBA macro, and SheetJS structure validation enabled');
} else {
    fail('Missing deep spreadsheet upload validation in server.js');
}

if (serverJs.includes('isAllowedOrigin') && serverJs.includes('Strict-Transport-Security') && serverJs.includes('createIpRateLimiter')) {
    pass('CORS allowlist, HTTPS/HSTS enforcement, and per-IP rate limiting configured in server.js');
} else {
    fail('Missing CORS allowlist, HTTPS/HSTS, or rate limiting in server.js');
}

const apiCtrl = readRel('controllers/api.controller.js') || '';
if (apiCtrl.includes('isScheduleLockedServer') && apiCtrl.includes('SCHEDULE_TAMPER_BLOCKED') && apiCtrl.includes('parseTimeRangeServer')) {
    pass('Server-side Schedule Lock & professor/room/section conflict protection active');
} else {
    fail('Missing server-side schedule lock or conflict validation in controllers/api.controller.js');
}

// 5. Brute-Force Protection & Audit Trail
console.log('\n5. Login Brute-Force Protection & Audit Trail');
const authCtrl = readRel('controllers/auth.controller.js') || '';
if (authCtrl.includes('login_ip_spray') && authCtrl.includes('LOGIN_LOCKED') && authCtrl.includes('LOGIN_SPRAY_BLOCKED')) {
    pass('Progressive account lockout + per-IP password-spray lockout active in auth.controller.js');
} else {
    fail('Missing progressive or IP-spray lockout protection in controllers/auth.controller.js');
}

// 6. Phase 4 – Security by Design & Backend Enforcement
console.log('\n6. Phase 4 — Backend Enforcement, Approval Workflow & Input Sanitization');
const headOnlyWritePatterns = [
    { label: "POST /loads", pattern: /router\.post\s*\(\s*['"]\/loads['"][^)]*requireAcademicHead/ },
    { label: "DELETE /loads/:id", pattern: /router\.delete\s*\(\s*['"]\/loads\/:id['"][^)]*requireAcademicHead/ },
    { label: "POST /faculty", pattern: /router\.post\s*\(\s*['"]\/faculty['"][^)]*requireAcademicHead/ },
    { label: "DELETE /faculty/:id", pattern: /router\.delete\s*\(\s*['"]\/faculty\/:id['"][^)]*requireAcademicHead/ },
    { label: "POST /rooms", pattern: /router\.post\s*\(\s*['"]\/rooms['"][^)]*requireAcademicHead/ },
    { label: "DELETE /rooms", pattern: /router\.delete\s*\(\s*['"]\/rooms['"][^)]*requireAcademicHead/ },
    { label: "POST /request-history/:id/approve", pattern: /router\.post\s*\(\s*['"]\/request-history\/:id\/approve['"][^)]*requireAcademicHead/ },
    { label: "POST /request-history/:id/reject", pattern: /router\.post\s*\(\s*['"]\/request-history\/:id\/reject['"][^)]*requireAcademicHead/ }
];
let allHeadOnlyEnforced = true;
for (const check of headOnlyWritePatterns) {
    if (!check.pattern.test(apiRoutes)) {
        fail(`Backend Head-only enforcement missing on ${check.label}`);
        allHeadOnlyEnforced = false;
    }
}
if (allHeadOnlyEnforced) {
    pass('Direct faculty, room, workload, and approval/rejection routes all enforce requireAcademicHead');
}

if (serverJs.includes('sanitizeRequestPayloads')) {
    pass('Global API payload sanitization middleware (prototype-pollution & null-byte stripping) mounted in server.js');
} else {
    fail('Missing sanitizeRequestPayloads middleware in server.js');
}

if (apiCtrl.includes('ALLOWED_REQUEST_TYPES') && apiCtrl.includes('CHANGE_REQUEST_SUBMITTED') && apiCtrl.includes('CHANGE_REQUEST_APPROVED') && apiCtrl.includes('CHANGE_REQUEST_REJECTED')) {
    pass('Request payload allowlist validation and approval/rejection audit logging active in api.controller.js');
} else {
    fail('Missing request validation or approval audit logging in controllers/api.controller.js');
}

// 7. Phase 5 – Database Security, Least Privilege, Validation & Backup/Restore Readiness
console.log('\n7. Phase 5 — Database Security Assessment & Backup/Restore Readiness');
const protectedCollections = ['faculty', 'rooms', 'programs', 'loads', 'users', 'audit_logs', '_restore_verification'];
const missingRulesCols = protectedCollections.filter(c => !(rules || '').includes(`match /${c}/`));
if (missingRulesCols.length === 0) {
    pass('firestore.rules defines explicit deny rules for faculty, rooms, programs, loads, users, audit_logs, and drill namespace');
} else {
    fail('firestore.rules is missing explicit collection deny rules', missingRulesCols.join(', '));
}

const fbJsonText = fbJsonRaw || '';
if (gitignore.includes('backups/') && fbJsonText.includes('backups/**')) {
    pass('Database backup snapshots (backups/) excluded from both Git (.gitignore) and Firebase Hosting (firebase.json)');
} else {
    fail('backups/ must be excluded in both .gitignore and firebase.json');
}

if (apiCtrl.includes('ALLOWED_LOAD_TYPES') && apiCtrl.includes('Inconsistent schedule record') && apiCtrl.includes('Invalid room reference')) {
    pass('Server-side scheduling validation checks load type, operating hours, duration match, room reference, and Firestore Lec/Lab limits');
} else {
    fail('Missing Phase 5 database input or scheduling consistency checks in controllers/api.controller.js');
}

const backupScript = readRel('scripts/firestore-backup.js');
const restoreScript = readRel('scripts/firestore-restore.js');
const backupWorkflow = readRel('.github/workflows/firestore-backup.yml');
if (backupScript && restoreScript && backupWorkflow) {
    pass('Firestore backup CLI, restore/drill CLI, and scheduled GitHub Actions backup workflow present');
} else {
    fail('Missing Firestore backup script, restore script, or scheduled backup workflow');
}

const dbRoutesOk = /router\.get\s*\(\s*['"]\/database\/backup['"][^)]*requireAcademicHead/.test(apiRoutes)
    && /router\.post\s*\(\s*['"]\/database\/verify-backup['"][^)]*requireAcademicHead/.test(apiRoutes)
    && /router\.post\s*\(\s*['"]\/database\/restore['"][^)]*requireAcademicHead/.test(apiRoutes);
if (dbRoutesOk) {
    pass('Database backup, restore drill, and recovery API endpoints enforce verifyToken + requireAcademicHead');
} else {
    fail('Database backup/restore API routes missing Academic Head enforcement');
}

// 8. Phase 6 – Security Operations, Containment & Incident Response
console.log('\n8. Phase 6 — Security Operations, Containment & Incident Response');
const secUtils = readRel('utils/security.js') || '';
const authMw = readRel('middleware/auth.js') || '';
if (secUtils.includes('SECURITY_AUDIT') && secUtils.includes('getUserSessionSecurityState') && authMw.includes('SESSION_BLOCKED_DISABLED_ACCOUNT') && authMw.includes('SESSION_REVOKED_ACCESS_BLOCKED')) {
    pass('Structured Render JSON security logging and instant disabled-account / revoked-session enforcement active');
} else {
    fail('Missing structured security logging or instant session revocation enforcement');
}

const secOpsRoutesOk = /router\.post\s*\(\s*['"]\/users\/:username\/disable['"][^)]*requireAcademicHead/.test(apiRoutes)
    && /router\.post\s*\(\s*['"]\/users\/:username\/revoke-sessions['"][^)]*requireAcademicHead/.test(apiRoutes)
    && /router\.get\s*\(\s*['"]\/security\/overview['"][^)]*requireAcademicHead/.test(apiRoutes)
    && /router\.post\s*\(\s*['"]\/security\/incidents['"][^)]*requireAcademicHead/.test(apiRoutes);
if (secOpsRoutesOk) {
    pass('Account disable, session revocation, SecOps overview, and Incident Register endpoints enforce requireAcademicHead');
} else {
    fail('Missing Phase 6 SecOps or Incident Containment Head-only route guards');
}

const irPlaybook = readRel('docs/INCIDENT_RESPONSE_PLAYBOOK.md');
if (irPlaybook && (rules || '').includes('match /security_incidents/')) {
    pass('Incident Response Playbook present and security_incidents collection protected by firestore.rules');
} else {
    fail('Missing docs/INCIDENT_RESPONSE_PLAYBOOK.md or security_incidents rule in firestore.rules');
}

// 9. Phase 7 – Business Continuity, Backup & Disaster Recovery (BCDR)
console.log('\n9. Phase 7 — Business Continuity, Backup & Disaster Recovery (BCDR)');
const bcdrPlan = readRel('docs/BCDR_PLAN.md') || '';
const offlineKitScript = readRel('scripts/export-offline-continuity-kit.js') || '';
const dailyCronOk = (backupWorkflow || '').includes("cron: '0 18 * * *'");
if (dailyCronOk && offlineKitScript.includes('buildContinuityWorkbook')) {
    pass('Daily automated backup schedule (RPO <= 24h) and Offline Spreadsheet Continuity Kit generator configured');
} else {
    fail('Missing daily backup schedule or Offline Spreadsheet Continuity Kit generator');
}

const bcdrRoutesOk = /router\.get\s*\(\s*['"]\/database\/bcdr-status['"][^)]*requireAcademicHead/.test(apiRoutes)
    && /router\.get\s*\(\s*['"]\/database\/offline-kit['"][^)]*requireAcademicHead/.test(apiRoutes);
if (bcdrRoutesOk && apiCtrl.includes('requestedCollections') && (restoreScript || '').includes('--collections')) {
    pass('BCDR status telemetry, Offline Continuity Kit endpoint, and selective collection recovery active');
} else {
    fail('Missing BCDR status/offline-kit API endpoints or selective collection recovery support');
}

if (bcdrPlan.includes('RTO') && bcdrPlan.includes('RPO') && bcdrPlan.includes('Restoration Priority Matrix') && bcdrPlan.includes('Temporary Spreadsheet-Based Scheduling Procedure')) {
    pass('docs/BCDR_PLAN.md defines RTO/RPO targets, restoration priority tiers, and offline spreadsheet procedure');
} else {
    fail('docs/BCDR_PLAN.md missing required Phase 7 sections (RTO/RPO, priority matrix, or offline procedure)');
}

// 10. Legacy / Unused Attack Surface Check
console.log('\n10. Legacy / Residual Attack Surface Check');
const legacyPhp = readRel('Backend/api/faculty_analytics.php');
if (legacyPhp) {
    warn('Legacy unauthenticated PHP file exists at Backend/api/faculty_analytics.php', 'Not deployed on Render/Firebase Hosting; do not expose on Apache/PHP servers');
} else {
    pass('No legacy unauthenticated PHP endpoints found');
}

console.log('\n--------------------------------------------------------------');
console.log(` Summary: ${passed} passed | ${warnings} warning(s) | ${failed} failed`);
console.log('--------------------------------------------------------------\n');

process.exit(failed > 0 ? 1 : 0);
