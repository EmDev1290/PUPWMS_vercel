const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const knex = require('../config/database');

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret_for_development_only';

exports.login = async (req, res) => {
    try {
        const { username, password } = req.body;
        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password are required' });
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
                }
            } catch (fsErr) {
                console.warn('Firestore user fallback error:', fsErr.message);
            }
        }

        if (!user) {
            return res.status(400).json({ error: 'Invalid username or password' });
        }
        const passwordMatch = bcrypt.compareSync(password, user.password_hash);
        if (!passwordMatch) {
            return res.status(400).json({ error: 'Invalid username or password' });
        }

        const token = jwt.sign(
            { username: user.username, role: user.role, displayName: user.display_name },
            JWT_SECRET,
            { expiresIn: '8h' }
        );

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
        const { username, idNumber, fullName, newPassword } = req.body;
        const cleanUsername = String(username || '').trim();
        const cleanIdNumber = String(idNumber || '').trim();
        const cleanFullName = String(fullName || '').trim();

        if (!cleanUsername || !cleanIdNumber || !cleanFullName || !newPassword) {
            return res.status(400).json({ error: 'Username, ID Number, Full Name, and new password are required' });
        }

        // Check forgot password policy settings
        const settings = await getSystemSettingsMap();
        const isEnabled = settings.forgot_password_enabled === undefined
            ? true
            : String(settings.forgot_password_enabled) !== 'false';
        const requireApproval = String(settings.forgot_password_require_approval) === 'true';

        if (!isEnabled) {
            return res.status(403).json({
                error: 'Forgot Password self-service is currently disabled by the Academic Head. Please contact the Academic Head to reset your password.'
            });
        }

        // Updated password policy: at least 8 characters
        if (typeof newPassword !== 'string' || newPassword.length < 8) {
            return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        }

        const { user, firestoreDocId } = await findUserByUsername(cleanUsername);
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        // Verify ID Number and Full Name (display_name)
        const storedId = String(user.id_number || '').trim();
        const storedName = String(user.display_name || '').trim();

        if (!storedId || storedId.toLowerCase() !== cleanIdNumber.toLowerCase()) {
            return res.status(400).json({ error: 'The provided ID Number does not match our records.' });
        }
        if (!storedName || storedName.toLowerCase() !== cleanFullName.toLowerCase()) {
            return res.status(400).json({ error: 'The provided Full Name does not match our records.' });
        }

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
            await db.collection('users').doc(firestoreDocId).set({ password_hash: newPasswordHash }, { merge: true });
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

        res.json({ success: true, pendingApproval: false, message: 'Password has been reset successfully.' });
    } catch (err) {
        console.error('Forgot password error:', err);
        res.status(500).json({ error: 'Internal server error' });
    }
};

exports.changeCredentials = async (req, res) => {
    try {
        const { currentUsername, newUsername, currentPassword, newPassword } = req.body;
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

        const cleanNewUsername = newUsername.trim();
        const updateData = {
            username: cleanNewUsername,
            display_name: cleanNewUsername
        };

        if (newPassword && newPassword.trim() !== '') {
            if (typeof newPassword !== 'string' || newPassword.length < 8) {
                return res.status(400).json({ error: 'New password must be at least 8 characters long.' });
            }
            updateData.password_hash = bcrypt.hashSync(newPassword, 10);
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
