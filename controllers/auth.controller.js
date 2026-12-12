const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const knex = require('../config/database');
const {
    validateStrongPassword,
    getClientIp,
    checkRateLimit,
    recordRateLimitFailure,
    clearRateLimit,
    logAuditEvent,
    invalidateUserSessionCache
} = require('../utils/security');

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_for_development_only';
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCK_MS = 2 * 60 * 1000;       // Progressive: 2m -> 5m -> 15m per username+IP
const IP_SPRAY_MAX_ATTEMPTS = 15;
const IP_SPRAY_LOCK_MS = 10 * 60 * 1000;   // 10-minute global IP lockout against password spraying
const RESET_MAX_ATTEMPTS = 5;
const RESET_LOCK_MS = 5 * 60 * 1000;       // 5 minutes server-side lockout

exports.login = async (req, res) => {
    try {
        const username = String(req.body?.username || '').trim();
        const password = String(req.body?.password || '');
        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password are required' });
        }

        const clientIp = getClientIp(req);
        const ipLockState = checkRateLimit('login_ip_spray', clientIp);
        if (ipLockState.locked) {
            await logAuditEvent(req, {
                action: 'LOGIN_SPRAY_BLOCKED',
                category: 'Security',
                target: username,
                details: `Blocked repeated login attempt from locked IP ${clientIp} (${ipLockState.remainingSeconds}s remaining).`,
                status: 'denied',
                actorOverride: { username, displayName: username, role: 'Unauthenticated' }
            });
            return res.status(429).json({
                error: `Too many failed login attempts from this network. Please wait ${ipLockState.remainingSeconds} second(s).`,
                locked: true,
                retryAfterSeconds: ipLockState.remainingSeconds
            });
        }

        const rateKey = `${username.toLowerCase()}::${clientIp}`;
        const lockState = checkRateLimit('login', rateKey);
        if (lockState.locked) {
            await logAuditEvent(req, {
                action: 'LOGIN_LOCKED',
                category: 'Authentication',
                target: username,
                details: `Blocked login attempt during active lockout (strike #${lockState.strikes || 1}, ${lockState.remainingSeconds}s remaining).`,
                status: 'denied',
                actorOverride: { username, displayName: username, role: 'Unauthenticated' }
            });
            return res.status(429).json({
                error: `Too many failed login attempts. Account temporarily locked for ${lockState.remainingSeconds} second(s).`,
                locked: true,
                retryAfterSeconds: lockState.remainingSeconds
            });
        }

        let user = null;
        if (knex.isMySqlAvailable() !== false) {
            try {
                user = await knex('users').where({ username }).first();
            } catch (dbErr) {
                knex.setMySqlUnavailable();
                console.warn('Knex user query failed, falling back to Firestore:', dbErr.message);
            }
        }

        if (!user) {
            try {
                const { db } = require('../config/firestore');
                const userDoc = await db.collection('users').doc(username).get();
                if (userDoc.exists) {
                    user = userDoc.data();
                } else {
                    const qSnap = await db.collection('users').where('username', '==', username).limit(1).get();
                    if (!qSnap.empty) user = qSnap.docs[0].data();
                }
            } catch (fsErr) {
                console.warn('Firestore user fallback error:', fsErr.message);
            }
        }

        // Phase 6 Containment: block login for disabled / suspended accounts
        if (user && (user.disabled === true || user.disabled === 1 || user.disabled === 'true')) {
            await logAuditEvent(req, {
                action: 'LOGIN_BLOCKED_DISABLED',
                category: 'Incident Response',
                target: username,
                details: `Blocked login attempt on disabled account "${username}" from IP ${clientIp}.`,
                status: 'denied',
                severity: 'HIGH',
                actorOverride: { username, displayName: user.display_name || username, role: user.role || 'Disabled' }
            });
            return res.status(403).json({
                error: 'This account has been disabled by the Academic Head due to security policy or incident containment. Contact the Academic Head.'
            });
        }

        if (!user || !user.password_hash || !bcrypt.compareSync(password, user.password_hash)) {
            const failInfo = recordRateLimitFailure('login', rateKey, LOGIN_MAX_ATTEMPTS, LOGIN_LOCK_MS);
            const ipFailInfo = recordRateLimitFailure('login_ip_spray', clientIp, IP_SPRAY_MAX_ATTEMPTS, IP_SPRAY_LOCK_MS);
            await logAuditEvent(req, {
                action: ipFailInfo.locked ? 'LOGIN_SPRAY_BLOCKED' : (failInfo.locked ? 'LOGIN_LOCKED' : 'LOGIN_FAILED'),
                category: ipFailInfo.locked ? 'Security' : 'Authentication',
                target: username,
                details: ipFailInfo.locked
                    ? `IP ${clientIp} locked for ${ipFailInfo.remainingSeconds}s after ${ipFailInfo.attempts} failed attempts across accounts.`
                    : (failInfo.locked
                        ? `Account locked (strike #${failInfo.strikes}) for ${failInfo.remainingSeconds}s after ${failInfo.attempts} failed attempts.`
                        : `Invalid credentials (attempt ${failInfo.attempts}/${LOGIN_MAX_ATTEMPTS}).`),
                status: 'failed',
                actorOverride: { username, displayName: user?.display_name || username, role: user?.role || 'Unauthenticated' }
            });
            if (ipFailInfo.locked) {
                return res.status(429).json({
                    error: `Too many failed login attempts from this network. Locked for ${ipFailInfo.remainingSeconds} second(s).`,
                    locked: true,
                    retryAfterSeconds: ipFailInfo.remainingSeconds
                });
            }
            if (failInfo.locked) {
                return res.status(429).json({
                    error: `Too many failed login attempts. Login locked for ${failInfo.remainingSeconds} second(s).`,
                    locked: true,
                    retryAfterSeconds: failInfo.remainingSeconds
                });
            }
            return res.status(401).json({
                error: `Invalid username or password. (${failInfo.attempts}/${LOGIN_MAX_ATTEMPTS} attempts)`,
                remainingAttempts: failInfo.remainingAttempts
            });
        }

        clearRateLimit('login', rateKey);

        const tokenVersion = Math.max(1, Number(user.token_version || 1) || 1);
        const token = jwt.sign(
            { username: user.username, role: user.role, displayName: user.display_name, tv: tokenVersion },
            JWT_SECRET,
            { expiresIn: '8h' }
        );

        await logAuditEvent(req, {
            action: 'LOGIN_SUCCESS',
            category: 'Authentication',
            target: user.username,
            details: `Authenticated as ${user.role || 'User'}.`,
            status: 'success',
            actorOverride: { username: user.username, displayName: user.display_name, role: user.role }
        });

        res.json({
            success: true,
            username: user.username,
            displayName: user.display_name,
            role: user.role,
            token
        });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
};

exports.logout = async (req, res) => {
    try {
        await logAuditEvent(req, {
            action: 'LOGOUT',
            category: 'Authentication',
            target: req.user?.username || 'unknown',
            details: 'User signed out of the system.',
            status: 'success'
        });
        res.json({ success: true });
    } catch (err) {
        res.json({ success: true });
    }
};

async function findUserByUsername(username) {
    let user = null;
    let firestoreDocId = username;

    if (knex.isMySqlAvailable() !== false) {
        try {
            user = await knex('users').where({ username }).first();
        } catch (dbErr) {
            knex.setMySqlUnavailable();
            console.warn('Knex user query failed, falling back to Firestore:', dbErr.message);
        }
    }

    if (!user) {
        try {
            const { db } = require('../config/firestore');
            const directDoc = await db.collection('users').doc(username).get();
            if (directDoc.exists) {
                user = directDoc.data();
                firestoreDocId = directDoc.id;
            } else {
                const querySnap = await db.collection('users').where('username', '==', username).limit(1).get();
                if (!querySnap.empty) {
                    user = querySnap.docs[0].data();
                    firestoreDocId = querySnap.docs[0].id;
                }
            }
        } catch (fsErr) {
            console.warn('Firestore user lookup warning:', fsErr.message);
        }
    }

    return { user, firestoreDocId };
}

async function getSystemSettingsMap() {
    let settings = {};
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
    return settings;
}

exports.forgotPassword = async (req, res) => {
    try {
        const { username, idNumber, newPassword } = req.body;
        const cleanUsername = String(username || '').trim();
        const cleanIdNumber = String(idNumber || '').trim();

        if (!cleanUsername || !cleanIdNumber || !newPassword) {
            return res.status(400).json({ error: 'Username, ID Number, and new password are required' });
        }

        const rateKey = `${cleanUsername.toLowerCase()}::${getClientIp(req)}`;
        const lockState = checkRateLimit('forgot_password', rateKey);
        if (lockState.locked) {
            return res.status(429).json({
                error: `Too many failed password recovery attempts. Please wait ${lockState.remainingSeconds} second(s) before trying again.`,
                locked: true,
                retryAfterSeconds: lockState.remainingSeconds
            });
        }

        // Check forgot password policy settings
        const settings = await getSystemSettingsMap();
        const isEnabled = settings.forgot_password_enabled === undefined
            ? true
            : String(settings.forgot_password_enabled) !== 'false';
        const requireApproval = String(settings.forgot_password_require_approval) === 'true';

        if (!isEnabled) {
            await logAuditEvent(req, {
                action: 'PASSWORD_RESET_BLOCKED',
                category: 'Account Recovery',
                target: cleanUsername,
                details: 'Self-service password reset attempted while disabled by Academic Head.',
                status: 'denied',
                actorOverride: { username: cleanUsername, displayName: cleanUsername, role: 'Unauthenticated' }
            });
            return res.status(403).json({
                error: 'Forgot Password self-service is currently disabled by the Academic Head. Please contact the Academic Head to reset your password.'
            });
        }

        // Enforce strong password complexity policy
        const pwCheck = validateStrongPassword(newPassword);
        if (!pwCheck.valid) {
            return res.status(400).json({ error: pwCheck.message });
        }

        const { user, firestoreDocId } = await findUserByUsername(cleanUsername);
        const storedId = String(user?.id_number || '').trim();
        const storedName = String(user?.display_name || cleanUsername).trim();

        if (!user || !storedId || storedId.toLowerCase() !== cleanIdNumber.toLowerCase()) {
            const failInfo = recordRateLimitFailure('forgot_password', rateKey, RESET_MAX_ATTEMPTS, RESET_LOCK_MS);
            await logAuditEvent(req, {
                action: 'PASSWORD_RESET_FAILED',
                category: 'Account Recovery',
                target: cleanUsername,
                details: `Recovery verification failed (attempt ${failInfo.attempts}/${RESET_MAX_ATTEMPTS}).`,
                status: 'failed',
                actorOverride: { username: cleanUsername, displayName: storedName, role: user?.role || 'Unauthenticated' }
            });
            if (failInfo.locked) {
                return res.status(429).json({
                    error: `Too many failed recovery attempts. Locked for ${failInfo.remainingSeconds} second(s).`
                });
            }
            return res.status(400).json({ error: 'Username or Recovery ID Number does not match our records.' });
        }

        clearRateLimit('forgot_password', rateKey);

        const newPasswordHash = bcrypt.hashSync(newPassword, 10);
        const requestId = `fp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const nowIso = new Date().toISOString();

        if (requireApproval) {
            // Queue password reset request for Academic Head approval
            const requestRecord = {
                id: requestId,
                username: user.username || cleanUsername,
                display_name: storedName,
                id_number: storedId,
                role: user.role || 'Academic Aide',
                status: 'pending',
                requested_password_hash: newPasswordHash,
                created_at: nowIso,
                reviewed_by: '',
                reviewed_at: ''
            };

            try {
                const { db } = require('../config/firestore');
                await db.collection('password_reset_requests').doc(requestId).set(requestRecord);
            } catch (fsErr) {
                console.warn('Firestore save password_reset_request warning:', fsErr.message);
            }

            if (knex.isMySqlAvailable() !== false) {
                try {
                    const hasTable = await knex.schema.hasTable('password_reset_requests');
                    if (hasTable) {
                        await knex('password_reset_requests').insert(requestRecord);
                    }
                } catch (dbErr) {
                    knex.setMySqlUnavailable();
                }
            }

            await logAuditEvent(req, {
                action: 'PASSWORD_RESET_REQUESTED',
                category: 'Account Recovery',
                target: user.username || cleanUsername,
                details: 'Password reset request submitted and queued for Academic Head approval.',
                status: 'success',
                actorOverride: { username: user.username || cleanUsername, displayName: storedName, role: user.role || 'Academic Aide' }
            });

            return res.json({
                success: true,
                pendingApproval: true,
                message: 'Password reset request submitted! Please wait for the Academic Head to approve it in Manage Forgot Password.'
            });
        }

        // Instant self-service reset (MySQL + Firestore)
        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('users').where({ username: user.username || cleanUsername }).update({ password_hash: newPasswordHash });
            } catch (dbErr) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            const nextTokenVersion = Math.max(1, Number(user.token_version || 1) || 1) + 1;
            await db.collection('users').doc(firestoreDocId).set({
                password_hash: newPasswordHash,
                token_version: nextTokenVersion
            }, { merge: true });
            invalidateUserSessionCache(user.username || cleanUsername);
            await db.collection('password_reset_requests').doc(requestId).set({
                id: requestId,
                username: user.username || cleanUsername,
                display_name: storedName,
                id_number: storedId,
                role: user.role || 'Academic Aide',
                status: 'completed',
                created_at: nowIso,
                reviewed_by: 'Self-Service Verified',
                reviewed_at: nowIso
            });
        } catch (fsErr) {
            console.warn('Firestore forgotPassword update warning:', fsErr.message);
        }

        await logAuditEvent(req, {
            action: 'PASSWORD_RESET_COMPLETED',
            category: 'Account Recovery',
            target: user.username || cleanUsername,
            details: 'Self-service password reset completed after Recovery ID verification.',
            status: 'success',
            actorOverride: { username: user.username || cleanUsername, displayName: storedName, role: user.role || 'Academic Aide' }
        });

        res.json({ success: true, pendingApproval: false, message: 'Password has been reset successfully.' });
    } catch (err) {
        console.error('Forgot password error:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
};

exports.changeCredentials = async (req, res) => {
    try {
        const { newUsername, currentPassword, newPassword } = req.body;
        const currentUsername = req.user?.username || req.body?.currentUsername;
        if (!currentUsername || !currentPassword || !newUsername) {
            return res.status(400).json({ error: 'Missing required parameters' });
        }
        const { user, firestoreDocId } = await findUserByUsername(currentUsername);
        if (!user) {
            return res.status(400).json({ error: 'User not found' });
        }
        const passwordMatch = bcrypt.compareSync(currentPassword, user.password_hash);
        if (!passwordMatch) {
            return res.status(400).json({ error: 'Incorrect current password' });
        }

        const cleanNewUsername = String(newUsername).trim();
        if (!/^[a-zA-Z0-9._@-]{3,64}$/.test(cleanNewUsername)) {
            return res.status(400).json({ error: 'Username must be 3–64 characters using letters, numbers, or . _ @ - only.' });
        }
        const updateData = {
            username: cleanNewUsername,
            display_name: user.display_name || cleanNewUsername
        };

        if (newPassword && newPassword.trim() !== '') {
            const pwCheck = validateStrongPassword(newPassword);
            if (!pwCheck.valid) {
                return res.status(400).json({ error: pwCheck.message });
            }
            updateData.password_hash = bcrypt.hashSync(newPassword, 10);
            updateData.token_version = Math.max(1, Number(user.token_version || 1) || 1) + 1;
        }

        if (knex.isMySqlAvailable() !== false) {
            try {
                await knex('users').where({ username: currentUsername }).update(updateData);
            } catch (dbErr) {
                knex.setMySqlUnavailable();
            }
        }
        try {
            const { db } = require('../config/firestore');
            if (cleanNewUsername !== firestoreDocId) {
                await db.collection('users').doc(cleanNewUsername).set({ ...user, ...updateData }, { merge: true });
                await db.collection('users').doc(firestoreDocId).delete();
            } else {
                await db.collection('users').doc(firestoreDocId).set(updateData, { merge: true });
            }
        } catch (fsErr) {
            console.warn('Firestore changeCredentials warning:', fsErr.message);
        }
        invalidateUserSessionCache(currentUsername);
        invalidateUserSessionCache(cleanNewUsername);

        await logAuditEvent(req, {
            action: 'CREDENTIALS_CHANGED',
            category: 'User Management',
            target: cleanNewUsername,
            details: `Updated own credentials${newPassword ? ' (including password)' : ''}${cleanNewUsername !== currentUsername ? ` (renamed from ${currentUsername})` : ''}.`,
            status: 'success'
        });

        res.json({
            success: true,
            username: cleanNewUsername,
            displayName: updateData.display_name
        });
    } catch (err) {
        console.error('Change credentials error:', err);
        res.status(500).json({ error: err.message || 'Internal server error' });
    }
};
