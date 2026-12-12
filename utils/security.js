const crypto = require('crypto');
const knex = require('../config/database');

// ============================================================
// 1. ROLE-BASED ACCESS CONTROL (RBAC) HELPER
// ============================================================
function isAcademicHeadRole(user) {
    if (!user) return false;
    const role = String(user.role || '').toLowerCase();
    const username = String(user.username || '').toLowerCase();
    return role.includes('head') || role.includes('academic head') || username === 'head_pq';
}

// ============================================================
// 2. STRONG PASSWORD POLICY & RECOVERY ID GENERATOR
// ============================================================
function validateStrongPassword(password) {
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

function generateRecoveryId() {
    const num = crypto.randomInt(100000, 999999);
    return `PUP-${num}`;
}

// ============================================================
// 3. SERVER-SIDE BRUTE-FORCE LOCKOUT / RATE LIMITER
// ============================================================
const rateLimitBuckets = new Map();

function getClientIp(req) {
    if (!req) return 'unknown';
    const fwd = req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
    if (fwd) return String(fwd).split(',')[0].trim();
    return req.ip || req.socket?.remoteAddress || 'unknown';
}

function getBucketMap(bucketName) {
    if (!rateLimitBuckets.has(bucketName)) {
        rateLimitBuckets.set(bucketName, new Map());
    }
    return rateLimitBuckets.get(bucketName);
}

function checkRateLimit(bucketName, key) {
    const map = getBucketMap(bucketName);
    const entry = map.get(key);
    const now = Date.now();
    if (!entry) return { locked: false, remainingSeconds: 0, attempts: 0, strikes: 0 };
    if (entry.lockoutUntil && entry.lockoutUntil > now) {
        return {
            locked: true,
            remainingSeconds: Math.ceil((entry.lockoutUntil - now) / 1000),
            attempts: entry.attempts || 0,
            strikes: entry.strikes || 0
        };
    }
    if (entry.lockoutUntil && entry.lockoutUntil <= now) {
        // Keep strike counter for 30 minutes so repeat attackers get progressive lockout escalation
        entry.attempts = 0;
        entry.lockoutUntil = 0;
        if (now - (entry.updatedAt || 0) > 30 * 60 * 1000) {
            map.delete(key);
            return { locked: false, remainingSeconds: 0, attempts: 0, strikes: 0 };
        }
        return { locked: false, remainingSeconds: 0, attempts: 0, strikes: entry.strikes || 0 };
    }
    return { locked: false, remainingSeconds: 0, attempts: entry.attempts || 0, strikes: entry.strikes || 0 };
}

function recordRateLimitFailure(bucketName, key, maxAttempts = 5, lockDurationMs = 2 * 60 * 1000) {
    const map = getBucketMap(bucketName);
    const now = Date.now();
    const existing = map.get(key) || { attempts: 0, lockoutUntil: 0, strikes: 0, updatedAt: now };
    existing.attempts = (existing.attempts || 0) + 1;
    existing.updatedAt = now;

    if (existing.attempts >= maxAttempts) {
        existing.strikes = (existing.strikes || 0) + 1;
        // Progressive lockout escalation: 1st strike = 1x, 2nd = 2.5x, 3rd+ = 7.5x (e.g. 2m -> 5m -> 15m)
        const multiplier = existing.strikes === 1 ? 1 : (existing.strikes === 2 ? 2.5 : 7.5);
        existing.lockoutUntil = now + Math.round(lockDurationMs * multiplier);
    }
    map.set(key, existing);

    // Periodic lightweight cleanup to keep memory bounded
    if (map.size > 500) {
        for (const [k, v] of map.entries()) {
            if (now - (v.updatedAt || 0) > 30 * 60 * 1000 && (!v.lockoutUntil || v.lockoutUntil < now)) {
                map.delete(k);
            }
        }
    }

    return {
        locked: Boolean(existing.lockoutUntil && existing.lockoutUntil > now),
        attempts: existing.attempts,
        strikes: existing.strikes || 0,
        maxAttempts,
        remainingAttempts: Math.max(0, maxAttempts - existing.attempts),
        remainingSeconds: existing.lockoutUntil ? Math.ceil((existing.lockoutUntil - now) / 1000) : 0
    };
}

function clearRateLimit(bucketName, key) {
    const map = getBucketMap(bucketName);
    map.delete(key);
}

// ============================================================
// 4. RA 10173 DATA PRIVACY MINIMIZATION / MASKING HELPER
// ============================================================
function maskLicenseNumber(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    if (clean.length <= 3) return '•••';
    return `${'•'.repeat(Math.min(6, clean.length - 3))}${clean.slice(-3)}`;
}

function applyPrivacyMinimizationToFaculty(facultyObj, isHead) {
    if (!facultyObj || isHead) return facultyObj;
    return {
        ...facultyObj,
        licenseNumber: maskLicenseNumber(facultyObj.licenseNumber),
        ratePerDay: null,
        ratePerMonth: null,
        ratePerHour: null,
        sensitiveFieldsMasked: true
    };
}

// ============================================================
// 5. UNIFIED ADMINISTRATIVE AUDIT TRAIL LOGGER
// ============================================================
let mysqlAuditTableChecked = false;

async function ensureMySqlAuditTable() {
    if (mysqlAuditTableChecked || knex.isMySqlAvailable() === false) return;
    try {
        const exists = await knex.schema.hasTable('audit_logs');
        if (!exists) {
            await knex.schema.createTable('audit_logs', table => {
                table.string('id', 100).primary();
                table.string('timestamp', 64).notNullable();
                table.string('actor_username', 100).defaultTo('system');
                table.string('actor_name', 255).defaultTo('System');
                table.string('actor_role', 100).defaultTo('System');
                table.string('action', 100).notNullable();
                table.string('category', 64).defaultTo('General');
                table.string('target', 255).defaultTo('');
                table.text('details');
                table.string('ip_address', 100).defaultTo('');
                table.string('status', 32).defaultTo('success');
            });
        }
        mysqlAuditTableChecked = true;
    } catch (err) {
        knex.setMySqlUnavailable();
    }
}

const HIGH_SEVERITY_ACTIONS = new Set([
    'ACCESS_DENIED_RBAC',
    'LOGIN_LOCKED',
    'LOGIN_SPRAY_BLOCKED',
    'LOGIN_BLOCKED_DISABLED',
    'SESSION_BLOCKED_DISABLED_ACCOUNT',
    'SESSION_REVOKED_ACCESS_BLOCKED',
    'SCHEDULE_TAMPER_BLOCKED',
    'ACCOUNT_DISABLED_CONTAINMENT',
    'USER_SESSIONS_REVOKED',
    'DATABASE_RESTORED',
    'SECURITY_INCIDENT_LOGGED',
    'FILE_UPLOAD_REJECTED'
]);

const MEDIUM_SEVERITY_ACTIONS = new Set([
    'LOGIN_FAILED',
    'PASSWORD_RESET_FAILED',
    'PASSWORD_RESET_BLOCKED',
    'ADMIN_PASSWORD_RESET',
    'USER_DELETED',
    'FACULTY_DELETED',
    'LOAD_DELETED',
    'DATABASE_BACKUP_EXPORTED',
    'DATABASE_RESTORE_TESTED'
]);

function inferAuditSeverity(entry) {
    if (HIGH_SEVERITY_ACTIONS.has(entry.action) || entry.status === 'denied') return 'HIGH';
    if (MEDIUM_SEVERITY_ACTIONS.has(entry.action) || entry.status === 'failed') return 'MEDIUM';
    return 'INFO';
}

// Lightweight user session revocation & disabled-account cache (15s TTL + instant invalidation)
const userSecurityCache = new Map();
const USER_SECURITY_CACHE_TTL_MS = 15 * 1000;

function invalidateUserSessionCache(username) {
    if (!username) {
        userSecurityCache.clear();
        return;
    }
    userSecurityCache.delete(String(username).trim().toLowerCase());
}

async function getUserSessionSecurityState(username) {
    const clean = String(username || '').trim();
    if (!clean) return { disabled: false, tokenVersion: 1 };
    const cacheKey = clean.toLowerCase();
    const now = Date.now();
    const cached = userSecurityCache.get(cacheKey);
    if (cached && (now - cached.fetchedAt) < USER_SECURITY_CACHE_TTL_MS) {
        return cached;
    }

    let state = { disabled: false, tokenVersion: 1, fetchedAt: now };
    try {
        const { db } = require('../config/firestore');
        const directDoc = await db.collection('users').doc(clean).get();
        let data = directDoc.exists ? directDoc.data() : null;
        if (!data) {
            const qSnap = await db.collection('users').where('username', '==', clean).limit(1).get();
            if (!qSnap.empty) data = qSnap.docs[0].data();
        }
        if (data) {
            state = {
                disabled: data.disabled === true || data.disabled === 1 || data.disabled === 'true',
                tokenVersion: Math.max(1, Number(data.token_version || 1) || 1),
                fetchedAt: now
            };
        }
    } catch (_) {
        // Fallback safely if Firestore lookup is transiently unavailable
    }

    userSecurityCache.set(cacheKey, state);
    if (userSecurityCache.size > 500) {
        for (const [k, v] of userSecurityCache.entries()) {
            if (now - v.fetchedAt > USER_SECURITY_CACHE_TTL_MS * 4) userSecurityCache.delete(k);
        }
    }
    return state;
}

async function logAuditEvent(req, options = {}) {
    try {
        const actor = options.actorOverride || req?.user || {};
        const nowIso = new Date().toISOString();
        const id = `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        const entry = {
            id,
            timestamp: nowIso,
            actor_username: String(actor.username || 'anonymous').slice(0, 100),
            actor_name: String(actor.displayName || actor.display_name || actor.username || 'Anonymous').slice(0, 255),
            actor_role: String(actor.role || 'Unauthenticated').slice(0, 100),
            action: String(options.action || 'UNKNOWN_ACTION').slice(0, 100),
            category: String(options.category || 'General').slice(0, 64),
            target: String(options.target || '').slice(0, 255),
            details: String(options.details || '').slice(0, 2000),
            ip_address: String(getClientIp(req)).slice(0, 100),
            status: String(options.status || 'success').slice(0, 32)
        };
        entry.severity = options.severity || inferAuditSeverity(entry);

        // Phase 6: Emit structured JSON security log line for Render application log monitoring
        try {
            const logLine = JSON.stringify({
                type: 'SECURITY_AUDIT',
                severity: entry.severity,
                timestamp: entry.timestamp,
                action: entry.action,
                category: entry.category,
                actor: entry.actor_username,
                role: entry.actor_role,
                target: entry.target,
                status: entry.status,
                ip: entry.ip_address
            });
            if (entry.severity === 'HIGH' || entry.severity === 'CRITICAL') {
                console.warn(logLine);
            } else {
                console.log(logLine);
            }
        } catch (_) { }

        // Write to Cloud Firestore (primary on Render)
        try {
            const { db } = require('../config/firestore');
            await db.collection('audit_logs').doc(id).set(entry);
        } catch (fsErr) {
            console.warn('Firestore audit log write warning:', fsErr.message);
        }

        // Write to MySQL when available
        if (knex.isMySqlAvailable() !== false) {
            try {
                await ensureMySqlAuditTable();
                await knex('audit_logs').insert(entry);
            } catch (dbErr) {
                knex.setMySqlUnavailable();
            }
        }

        return entry;
    } catch (err) {
        console.warn('Audit log helper warning:', err.message);
        return null;
    }
}

// ============================================================
// 6. PROTOTYPE-POLLUTION & PAYLOAD SANITIZATION GUARD (PHASE 4)
// ============================================================
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_REQUEST_TYPES = new Set([
    'faculty_status',
    'faculty_add',
    'faculty_edit',
    'faculty_delete',
    'section_add',
    'section_delete',
    'subject_add',
    'subject_edit',
    'subject_delete',
    'room_add',
    'room_delete',
    'load_add',
    'load_edit',
    'load_delete',
    'file_upload',
    'file_delete',
    'database_scan'
]);

function sanitizeIncomingValue(value, depth = 0) {
    if (depth > 8 || value === null || value === undefined) return value;
    if (typeof value === 'string') {
        return value.replace(/\u0000/g, '');
    }
    if (Array.isArray(value)) {
        return value.map(item => sanitizeIncomingValue(item, depth + 1));
    }
    if (typeof value === 'object') {
        const cleanObj = {};
        for (const [k, v] of Object.entries(value)) {
            if (DANGEROUS_KEYS.has(k)) continue;
            cleanObj[k] = sanitizeIncomingValue(v, depth + 1);
        }
        return cleanObj;
    }
    return value;
}

function sanitizeRequestPayloads(req, res, next) {
    if (req.body && typeof req.body === 'object') {
        req.body = sanitizeIncomingValue(req.body);
    }
    if (req.query && typeof req.query === 'object') {
        req.query = sanitizeIncomingValue(req.query);
    }
    next();
}

module.exports = {
    isAcademicHeadRole,
    validateStrongPassword,
    generateRecoveryId,
    getClientIp,
    checkRateLimit,
    recordRateLimitFailure,
    clearRateLimit,
    maskLicenseNumber,
    applyPrivacyMinimizationToFaculty,
    ensureMySqlAuditTable,
    logAuditEvent,
    invalidateUserSessionCache,
    getUserSessionSecurityState,
    ALLOWED_REQUEST_TYPES,
    sanitizeIncomingValue,
    sanitizeRequestPayloads
};
