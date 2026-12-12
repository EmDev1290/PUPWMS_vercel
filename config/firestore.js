/**
 * Cloud Firestore Initialization and Client Module
 * PUP PQ-Scheduler
 * 
 * Auto-detects Google Cloud Application Default Credentials (ADC)
 * when running in Firebase Cloud Functions / Cloud Run.
 * Supports serviceAccountKey.json for local development.
 */
const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

const DEFAULT_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'pup-pq-scheduler-be242';
const defaultKeyPath = path.join(__dirname, '..', 'serviceAccountKey.json');
const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_KEY || (fs.existsSync(defaultKeyPath) ? defaultKeyPath : null);

function parseServiceAccountFromEnv() {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    }
    if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
        const decoded = Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf8');
        return JSON.parse(decoded);
    }
    return null;
}

if (getApps().length === 0) {
    let initialized = false;
    try {
        const envAccount = parseServiceAccountFromEnv();
        if (envAccount && envAccount.client_email && envAccount.private_key) {
            initializeApp({
                credential: cert(envAccount),
                projectId: envAccount.project_id || DEFAULT_PROJECT_ID
            });
            console.log('✅ Firebase Admin initialized via environment service account credentials.');
            initialized = true;
        }
    } catch (e) {
        console.warn('⚠️ Failed to parse Firebase service account environment variable (check JSON/Base64 formatting).');
    }

    if (!initialized && serviceAccountPath && fs.existsSync(serviceAccountPath)) {
        try {
            const raw = fs.readFileSync(serviceAccountPath, 'utf8');
            const serviceAccount = JSON.parse(raw);
            initializeApp({
                credential: cert(serviceAccount),
                projectId: serviceAccount.project_id || DEFAULT_PROJECT_ID
            });
            console.log('✅ Firebase Admin initialized via local service account key.');
            initialized = true;
        } catch (e) {
            console.warn('⚠️ Could not load local service account key, falling back to Application Default Credentials.');
        }
    }

    if (!initialized) {
        // Uses Google Application Default Credentials in Cloud Functions / Cloud Run
        initializeApp({ projectId: DEFAULT_PROJECT_ID });
    }
}

const db = getFirestore();

// Helper to strictly sanitize Firestore document IDs (prevents path traversal and invalid characters)
function sanitizeDocId(id) {
    const cleaned = String(id || '')
        .trim()
        .replace(/\.\.+/g, '_')
        .replace(/[\\/\s#?]+/g, '_')
        .slice(0, 150);
    return cleaned || `doc_${Date.now()}`;
}

module.exports = {
    db,
    sanitizeDocId
};
