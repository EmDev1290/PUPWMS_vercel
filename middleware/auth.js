const jwt = require('jsonwebtoken');
const { isAcademicHeadRole, logAuditEvent } = require('../utils/security');

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_for_development_only';
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
    console.warn('[SECURITY WARNING] JWT_SECRET is not set in environment variables. Set a strong JWT_SECRET in production.');
}

const verifyToken = (req, res, next) => {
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

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        req.user = decoded;
    } catch (err) {
        return res.status(401).json({ error: 'Session expired or invalid token. Please log in again.' });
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
