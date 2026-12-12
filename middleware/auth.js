const jwt = require('jsonwebtoken');
const {
    isAcademicHeadRole,
    logAuditEvent,
    getUserSessionSecurityState
} = require('../utils/security');

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_for_development_only';
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
    console.warn('[SECURITY WARNING] JWT_SECRET is not set in environment variables. Set a strong JWT_SECRET in production.');
}

const verifyToken = async (req, res, next) => {
    const authHeader = req.headers['authorization'];
    if (!authHeader) {
        return res.status(401).json({ error: 'Authentication required. Please log in.' });
    }

    // Expecting 'Bearer <token>'
    const parts = authHeader.split(' ');
    const token = parts.length === 2 && /^Bearer$/i.test(parts[0]) ? parts[1] : null;
    if (!token) {
        return res.status(401).json({ error: 'Invalid authentication token format.' });
    }

    let decoded;
    try {
        decoded = jwt.verify(token, JWT_SECRET);
        req.user = decoded;
    } catch (err) {
        return res.status(401).json({ error: 'Session expired or invalid token. Please log in again.' });
    }

    // Phase 6 Incident Containment: immediately block disabled accounts & revoked JWT sessions
    try {
        const secState = await getUserSessionSecurityState(decoded.username);
        if (secState.disabled) {
            logAuditEvent(req, {
                action: 'SESSION_BLOCKED_DISABLED_ACCOUNT',
                category: 'Incident Response',
                target: `${req.method} ${req.originalUrl}`,
                details: `Blocked API request using token of disabled account "${decoded.username}".`,
                status: 'denied',
                severity: 'HIGH'
            }).catch(() => { });
            return res.status(401).json({
                error: 'This account has been disabled by the Academic Head. Access has been revoked.',
                accountDisabled: true
            });
        }
        const tokenVersion = Math.max(1, Number(decoded.tv || 1) || 1);
        if (secState.tokenVersion > tokenVersion) {
            logAuditEvent(req, {
                action: 'SESSION_REVOKED_ACCESS_BLOCKED',
                category: 'Incident Response',
                target: `${req.method} ${req.originalUrl}`,
                details: `Blocked revoked session token (v${tokenVersion} < v${secState.tokenVersion}) for "${decoded.username}".`,
                status: 'denied',
                severity: 'HIGH'
            }).catch(() => { });
            return res.status(401).json({
                error: 'Your session has been revoked by the Academic Head. Please log in again.',
                sessionRevoked: true
            });
        }
    } catch (_) {
        // Do not break authorized users if revocation check has a transient error
    }

    return next();
};

module.exports = verifyToken;
module.exports.isAcademicHeadRole = isAcademicHeadRole;
module.exports.requireAcademicHead = (req, res, next) => {
    if (!isAcademicHeadRole(req.user)) {
        logAuditEvent(req, {
            action: 'ACCESS_DENIED_RBAC',
            category: 'Security',
            target: `${req.method} ${req.originalUrl}`,
            details: `Blocked non-Academic Head access attempt by ${req.user?.username || 'unknown'} (${req.user?.role || 'unknown'})`,
            status: 'denied'
        }).catch(() => {});
        return res.status(403).json({ error: 'Access denied. Academic Head privileges are required for this action.' });
    }
    return next();
};
