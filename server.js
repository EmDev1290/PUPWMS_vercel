// PUP PQ Scheduler Express Backend Server
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const xlsx = require('xlsx');
require('dotenv').config();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// 1. Strict CORS Origin Allowlist (Defense-in-Depth)
const defaultAllowedOrigins = [
    'https://pup-pq-scheduler-be242.web.app',
    'https://pup-pq-scheduler-be242.firebaseapp.com',
    'https://pupwms-vercel.onrender.com'
];
const extraAllowedOrigins = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);
const allowedOriginsSet = new Set([
    ...defaultAllowedOrigins.map(o => o.toLowerCase()),
    ...extraAllowedOrigins
]);

const isAllowedOrigin = (origin) => {
    if (!origin) return true; // Same-origin navigations or server-to-server health checks
    const normalized = String(origin).trim().replace(/\/+$/, '').toLowerCase();
    if (allowedOriginsSet.has(normalized)) return true;
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)) return true;
    return false;
};

const corsOptions = {
    origin: (origin, callback) => {
        if (isAllowedOrigin(origin)) return callback(null, true);
        console.warn(`[SECURITY] Blocked CORS request from untrusted origin: ${origin}`);
        return callback(new Error('Origin not allowed by CORS policy'));
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    exposedHeaders: ['Content-Disposition'],
    optionsSuccessStatus: 204,
    maxAge: 600
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// Public lightweight health check & Render Free Tier cold-start wake-up endpoint
app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'pup-pq-scheduler', uptimeSeconds: Math.round(process.uptime()) });
});

// 2. Enforce HTTPS in Production + Security Headers (HSTS, Clickjacking, MIME-sniff, Referrer)
app.use((req, res, next) => {
    const host = String(req.headers.host || '').toLowerCase();
    const isLocalHost = host.startsWith('localhost') || host.startsWith('127.0.0.1');
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();

    if (!isLocalHost && forwardedProto === 'http') {
        if (req.path.startsWith('/api/')) {
            return res.status(426).json({ error: 'HTTPS is required for all API communications.' });
        }
        return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    }

    if (!isLocalHost) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    }
    next();
});

// 3. Per-IP API Rate Limiter (DoS & Scraping Mitigation)
const apiRateWindows = new Map();
function createIpRateLimiter(windowMs, maxRequests, label) {
    return (req, res, next) => {
        const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0].trim();
        const key = `${label}::${ip}`;
        const now = Date.now();
        let bucket = apiRateWindows.get(key);
        if (!bucket || now > bucket.resetAt) {
            bucket = { count: 0, resetAt: now + windowMs };
            apiRateWindows.set(key, bucket);
        }
        bucket.count += 1;

        if (apiRateWindows.size > 2000) {
            for (const [k, v] of apiRateWindows.entries()) {
                if (now > v.resetAt) apiRateWindows.delete(k);
            }
        }

        if (bucket.count > maxRequests) {
            const retrySec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
            res.setHeader('Retry-After', String(retrySec));
            return res.status(429).json({
                error: `Rate limit exceeded. Please wait ${retrySec} second(s) before trying again.`
            });
        }
        next();
    };
}

app.use('/api', createIpRateLimiter(60 * 1000, 180, 'general_api'));
const standardJsonParser = express.json({ limit: '2mb' });
const backupJsonParser = express.json({ limit: '12mb' });
app.use((req, res, next) => {
    if (req.path === '/api/database/verify-backup' || req.path === '/api/database/restore') {
        return backupJsonParser(req, res, next);
    }
    return standardJsonParser(req, res, next);
});
app.use(express.urlencoded({ limit: '2mb', extended: true }));

// Serve static files
app.use('/Frontend', express.static(path.join(__dirname, 'Frontend')));
app.use('/JS', express.static(path.join(__dirname, 'JS')));
app.use('/style', express.static(path.join(__dirname, 'style')));

app.get('/favicon.ico', (req, res) => {
    res.sendFile(path.join(__dirname, 'style', 'PUP LOGO.png'));
});

// Serve all Frontend HTML pages at root level (so relative JS redirects work)
const frontendPages = [
    'index.html',
    'dashboard.html',
    'faculty-loading.html',
    'faculty-profile.html',
    'faculty-status.html',
    'faculty-workloads.html',
    'file-management.html',
    'program-resources.html',
    'room-management.html',
    'room-schedules.html',
    'section-timetables.html',
    'add-faculty-profile.html'
];

frontendPages.forEach(page => {
    app.get(`/${page}`, (req, res) => {
        res.sendFile(path.join(__dirname, 'Frontend', page));
    });
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'Frontend', 'index.html'));
});

const knex = require('./config/database');
const apiRoutes = require('./routes/api.routes');
const authRoutes = require('./routes/auth.routes');
const verifyToken = require('./middleware/auth');
const requireAcademicHead = verifyToken.requireAcademicHead;
const { logAuditEvent, sanitizeRequestPayloads } = require('./utils/security');

app.use('/api', sanitizeRequestPayloads);
app.use('/api', authRoutes);
app.use('/api', apiRoutes);

// ==========================================
// FILE MANAGEMENT & EXCEL SCANNER ENDPOINTS
// ==========================================

// Multer Disk Storage Configuration (Strict Extension & File Size Validation)
const ALLOWED_UPLOAD_EXTS = new Set(['.xlsx', '.ods']);
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = path.join(__dirname, 'System_content_info');
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        const safeBase = path.basename(String(file.originalname || 'upload.xlsx')).replace(/[^a-zA-Z0-9._\- ()]/g, '_');
        cb(null, safeBase);
    }
});
const upload = multer({
    storage,
    limits: {
        fileSize: 15 * 1024 * 1024, // 15 MB max
        files: 1
    },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(String(file.originalname || '')).toLowerCase();
        if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
            return cb(new Error('Invalid file type. Only .xlsx and .ods spreadsheets are permitted.'));
        }
        cb(null, true);
    }
});
const heavyOpsRateLimiter = createIpRateLimiter(60 * 1000, 25, 'heavy_file_ops');

// File Classification & Target Module Registry (persisted on disk + Cloud Firestore)
const FILE_CLASSIFICATIONS = {
    course_curriculum: { label: 'Course Curriculum', syncsDb: true, targetModule: 'Program Resources', targetHref: 'program-resources.html' },
    faculty_profile: { label: 'Faculty Profile', syncsDb: true, targetModule: 'Faculty Profile & Status', targetHref: 'faculty-profile.html' },
    room: { label: 'Rooms & Facilities', syncsDb: true, targetModule: 'Room Management', targetHref: 'room-management.html' },
    sections: { label: 'Program Sections', syncsDb: true, targetModule: 'Program Resources (Sections)', targetHref: 'program-resources.html' },
    faculty_workload: { label: 'Faculty Workloads', syncsDb: false, targetModule: 'Faculty Workloads (Archive)', targetHref: 'faculty-workloads.html' },
    section_timetable: { label: 'Section Timetables', syncsDb: false, targetModule: 'Section Timetables (Archive)', targetHref: 'section-timetables.html' },
    room_schedule: { label: 'Room Schedules', syncsDb: false, targetModule: 'Room Schedules (Archive)', targetHref: 'room-schedules.html' },
    other: { label: 'Other / Reference', syncsDb: false, targetModule: 'File Management (Archive)', targetHref: 'file-management.html' }
};
const ALLOWED_FILE_CLASSIFICATIONS = new Set(Object.keys(FILE_CLASSIFICATIONS));
const CLASSIFICATIONS_META_FILE = path.join(__dirname, 'System_content_info', '.file_classifications.json');

function inferDefaultFileClassification(filename) {
    const upper = String(filename || '').toUpperCase();
    if (upper.includes('ROOM-SCHEDULE') || upper.includes('ROOM_SCHEDULE') || upper.includes('ROOM SCHEDULE')) return 'room_schedule';
    if (upper.includes('ROOM-ASSIGNED') || upper.includes('ROOM_ASSIGNED') || upper.includes('ROOMS') || upper.includes('ROOM')) return 'room';
    if (upper.includes('WORKLOAD')) return 'faculty_workload';
    if (upper.includes('TIMETABLE') || upper.includes('SECTION_SCHEDULE')) return 'section_timetable';
    if (upper.includes('FACULTY-PROFILE') || upper.includes('FACULTY PROFILE') || upper.includes('FACULTY_PROFILE') || upper.includes('FACULTY')) return 'faculty_profile';
    if (upper.includes('SECTION') && !upper.includes('CURRICULUM') && !upper.includes('OFFERING')) return 'sections';
    return 'course_curriculum';
}

async function loadFileClassificationsMap() {
    let map = {};
    try {
        if (fs.existsSync(CLASSIFICATIONS_META_FILE)) {
            const raw = fs.readFileSync(CLASSIFICATIONS_META_FILE, 'utf8');
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                map = parsed;
            }
        }
    } catch (_) { }

    try {
        const { db } = require('./config/firestore');
        const doc = await db.collection('settings').doc('file_classifications').get();
        if (doc.exists) {
            const fsMap = doc.data()?.files;
            if (fsMap && typeof fsMap === 'object') {
                map = { ...fsMap, ...map };
            }
        }
    } catch (_) { }
    return map;
}

async function saveFileClassificationEntry(filename, classification, updatedBy = 'Academic Head', extraMeta = {}) {
    const safeName = path.basename(String(filename || ''));
    const dir = path.join(__dirname, 'System_content_info');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const meta = FILE_CLASSIFICATIONS[classification] || FILE_CLASSIFICATIONS.course_curriculum;
    const map = await loadFileClassificationsMap();
    const prev = map[safeName] || {};
    const targetProgram = classification === 'course_curriculum'
        ? (String(extraMeta.targetProgram ?? prev.targetProgram ?? 'All').trim() || 'All')
        : '';
    const curriculumName = classification === 'course_curriculum'
        ? (String(extraMeta.curriculumName ?? prev.curriculumName ?? 'Default Curriculum').trim() || 'Default Curriculum')
        : '';
    const setAsActiveCurriculum = classification === 'course_curriculum'
        ? (extraMeta.setAsActiveCurriculum !== undefined
            ? Boolean(extraMeta.setAsActiveCurriculum)
            : (prev.setAsActiveCurriculum !== undefined ? Boolean(prev.setAsActiveCurriculum) : true))
        : false;

    const entry = {
        classification,
        targetModule: meta.targetModule,
        targetHref: meta.targetHref,
        targetProgram,
        curriculumName,
        setAsActiveCurriculum,
        transmissionStatus: meta.syncsDb ? 'pending' : 'archived',
        transmitted: false,
        transmittedAt: '',
        transmittedSummary: meta.syncsDb ? 'Pending database sync' : 'Archived in directory (reference only)',
        updatedAt: new Date().toISOString(),
        updatedBy: String(updatedBy || 'Academic Head')
    };
    map[safeName] = entry;

    try {
        fs.writeFileSync(CLASSIFICATIONS_META_FILE, JSON.stringify(map, null, 2), 'utf8');
    } catch (e) {
        console.warn('Could not write local file classification metadata:', e.message);
    }

    try {
        const { db } = require('./config/firestore');
        await db.collection('settings').doc('file_classifications').set({
            files: map,
            updatedAt: entry.updatedAt
        }, { merge: true });
    } catch (_) { }

    return entry;
}

async function saveFileTransmissionsBatch(perFileTransmissionMap) {
    const dir = path.join(__dirname, 'System_content_info');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const map = await loadFileClassificationsMap();
    const nowIso = new Date().toISOString();
    for (const [filename, info] of Object.entries(perFileTransmissionMap || {})) {
        const safeName = path.basename(String(filename || ''));
        const existing = map[safeName] || {};
        map[safeName] = {
            ...existing,
            classification: info.classification,
            targetModule: info.targetModule,
            targetHref: info.targetHref,
            targetProgram: info.targetProgram !== undefined ? info.targetProgram : (existing.targetProgram || ''),
            curriculumName: info.curriculumName !== undefined ? info.curriculumName : (existing.curriculumName || ''),
            setAsActiveCurriculum: info.setAsActiveCurriculum !== undefined ? Boolean(info.setAsActiveCurriculum) : Boolean(existing.setAsActiveCurriculum),
            affectedPrograms: Array.isArray(info.affectedPrograms) ? info.affectedPrograms : (existing.affectedPrograms || []),
            transmissionStatus: info.transmissionStatus,
            transmitted: Boolean(info.transmitted),
            transmittedAt: info.transmitted ? nowIso : (existing.transmittedAt || ''),
            transmittedSummary: info.transmittedSummary || '',
            updatedAt: nowIso
        };
    }

    try {
        fs.writeFileSync(CLASSIFICATIONS_META_FILE, JSON.stringify(map, null, 2), 'utf8');
    } catch (e) {
        console.warn('Could not persist transmission metadata locally:', e.message);
    }

    try {
        const { db } = require('./config/firestore');
        await db.collection('settings').doc('file_classifications').set({
            files: map,
            updatedAt: nowIso
        }, { merge: true });
    } catch (_) { }
}

async function removeFileClassificationEntry(filename) {
    const safeName = path.basename(String(filename || ''));
    const map = await loadFileClassificationsMap();
    if (!(safeName in map)) return;
    delete map[safeName];

    try {
        fs.writeFileSync(CLASSIFICATIONS_META_FILE, JSON.stringify(map, null, 2), 'utf8');
    } catch (_) { }

    try {
        const { db } = require('./config/firestore');
        await db.collection('settings').doc('file_classifications').set({
            files: map,
            updatedAt: new Date().toISOString()
        });
    } catch (_) { }
}

// 1. GET /api/system-files: List Excel files inside System_content_info/ (Academic Head only)
app.get('/api/system-files', verifyToken, requireAcademicHead, async (req, res) => {
    try {
        const dir = path.join(__dirname, 'System_content_info');
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        const classMap = await loadFileClassificationsMap();
        const files = fs.readdirSync(dir);
        const fileList = files
            .filter(f => f.endsWith('.xlsx') || f.endsWith('.ods'))
            .map(filename => {
                const filePath = path.join(dir, filename);
                const stats = fs.statSync(filePath);
                const savedEntry = classMap[filename] || {};
                const savedClass = savedEntry.classification;
                const isExplicit = Boolean(savedClass && ALLOWED_FILE_CLASSIFICATIONS.has(savedClass));
                const classification = isExplicit ? savedClass : inferDefaultFileClassification(filename);
                const meta = FILE_CLASSIFICATIONS[classification] || FILE_CLASSIFICATIONS.course_curriculum;
                const defaultStatus = meta.syncsDb ? 'pending' : 'archived';
                return {
                    name: filename,
                    size: stats.size,
                    mtime: stats.mtime,
                    classification,
                    classificationLabel: meta.label,
                    syncsDb: Boolean(meta.syncsDb),
                    targetModule: savedEntry.targetModule || meta.targetModule,
                    targetHref: savedEntry.targetHref || meta.targetHref,
                    targetProgram: savedEntry.targetProgram || (classification === 'course_curriculum' ? 'All' : ''),
                    curriculumName: savedEntry.curriculumName || (classification === 'course_curriculum' ? 'Default Curriculum' : ''),
                    setAsActiveCurriculum: savedEntry.setAsActiveCurriculum !== undefined ? Boolean(savedEntry.setAsActiveCurriculum) : (classification === 'course_curriculum'),
                    affectedPrograms: Array.isArray(savedEntry.affectedPrograms) ? savedEntry.affectedPrograms : [],
                    transmitted: Boolean(savedEntry.transmitted),
                    transmissionStatus: savedEntry.transmissionStatus || defaultStatus,
                    transmittedAt: savedEntry.transmittedAt || '',
                    transmittedSummary: savedEntry.transmittedSummary || (meta.syncsDb ? 'Not yet synced' : 'Reference / Archive only'),
                    inferred: !isExplicit
                };
            });
        res.json({ success: true, files: fileList, classifications: FILE_CLASSIFICATIONS });
    } catch (err) {
        console.error('List system files error:', err);
        res.status(500).json({ error: err.message });
    }
});

// Deep Spreadsheet Content & Magic-Byte Validator (Phase 3 Threat Mitigation)
function validateUploadedSpreadsheet(filePath, originalName) {
    try {
        const stats = fs.statSync(filePath);
        if (!stats.size || stats.size < 64) {
            return { valid: false, error: 'Uploaded file is empty or corrupted.' };
        }

        // 1. Verify PKZIP magic bytes (both .xlsx OOXML and .ods OpenDocument are ZIP containers)
        const fd = fs.openSync(filePath, 'r');
        const headerBuf = Buffer.alloc(4);
        fs.readSync(fd, headerBuf, 0, 4, 0);
        fs.closeSync(fd);
        const isPkZip = headerBuf[0] === 0x50 && headerBuf[1] === 0x4B && headerBuf[2] === 0x03 && headerBuf[3] === 0x04;
        if (!isPkZip) {
            return { valid: false, error: 'Invalid file signature. File content does not match a genuine .xlsx or .ods spreadsheet.' };
        }

        // 2. Reject embedded VBA macros (vbaProject.bin) disguised inside spreadsheet archives
        const rawBuf = fs.readFileSync(filePath);
        if (rawBuf.includes(Buffer.from('vbaProject.bin', 'utf8')) || rawBuf.includes(Buffer.from('xl/vbaProject', 'utf8'))) {
            return { valid: false, error: 'Macro-enabled spreadsheets (VBA) are blocked by security policy. Please save as standard .xlsx without macros.' };
        }

        // 3. Structural workbook verification via SheetJS
        const wb = xlsx.readFile(filePath, { bookSheets: true });
        if (!wb || !Array.isArray(wb.SheetNames) || wb.SheetNames.length === 0) {
            return { valid: false, error: 'Spreadsheet structure is invalid or contains no worksheets.' };
        }
        if (wb.SheetNames.length > 100) {
            return { valid: false, error: 'Spreadsheet exceeds maximum allowed worksheet count (100).' };
        }

        return { valid: true, sheetCount: wb.SheetNames.length, sizeBytes: stats.size };
    } catch (err) {
        return { valid: false, error: `Spreadsheet validation failed: ${err.message || 'Corrupted or malformed file.'}` };
    }
}

// 2. POST /api/upload-system-file: Upload/Replace Excel or ODS file (Academic Head only)
app.post('/api/upload-system-file', heavyOpsRateLimiter, verifyToken, requireAcademicHead, (req, res, next) => {
    upload.single('file')(req, res, (err) => {
        if (err) {
            return res.status(400).json({ error: err.message || 'Invalid file upload' });
        }
        next();
    });
}, async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const validation = validateUploadedSpreadsheet(req.file.path, req.file.originalname);
        if (!validation.valid) {
            // Immediately quarantine/remove rejected file from disk
            try { if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch (_) { }
            await logAuditEvent(req, {
                action: 'FILE_UPLOAD_REJECTED',
                category: 'Security',
                target: req.file.originalname,
                details: `Blocked invalid/suspicious upload: ${validation.error}`,
                status: 'denied'
            });
            return res.status(400).json({ error: validation.error });
        }

        const rawClassification = String(req.body?.classification || '').trim().toLowerCase();
        if (!rawClassification || !ALLOWED_FILE_CLASSIFICATIONS.has(rawClassification)) {
            try { if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch (_) { }
            return res.status(400).json({
                error: 'Please select a valid file classification (Course Curriculum, Faculty Profile, Rooms & Facilities, Program Sections, Faculty Workloads, Section Timetables, Room Schedules, or Other).'
            });
        }

        const savedFilename = req.file.filename || req.file.originalname;
        const targetProgram = String(req.body?.targetProgram || 'All').trim() || 'All';
        const curriculumName = String(req.body?.curriculumName || 'Default Curriculum').trim() || 'Default Curriculum';
        const rawSetActive = req.body?.setAsActiveCurriculum;
        const setAsActiveCurriculum = rawSetActive === undefined ? true : (rawSetActive === true || String(rawSetActive).toLowerCase() === 'true' || String(rawSetActive) === '1');

        const savedEntry = await saveFileClassificationEntry(
            savedFilename,
            rawClassification,
            req.user?.username || 'Academic Head',
            { targetProgram, curriculumName, setAsActiveCurriculum }
        );
        const classLabel = FILE_CLASSIFICATIONS[rawClassification]?.label || rawClassification;
        const currDetail = rawClassification === 'course_curriculum'
            ? ` | Curriculum: "${savedEntry.curriculumName}" | Target Program: ${savedEntry.targetProgram}${savedEntry.setAsActiveCurriculum ? ' (Set Active)' : ''}`
            : '';

        await logAuditEvent(req, {
            action: 'FILE_UPLOADED',
            category: 'File Management',
            target: savedFilename,
            details: `Validated & uploaded [${classLabel}] spreadsheet (${(req.file.size / 1024).toFixed(1)} KB, ${validation.sheetCount} sheet(s)) to System_content_info/.${currDetail}`,
            status: 'success'
        });
        res.json({
            success: true,
            filename: savedFilename,
            classification: rawClassification,
            classificationLabel: classLabel,
            targetModule: FILE_CLASSIFICATIONS[rawClassification]?.targetModule || 'Program Resources',
            targetHref: FILE_CLASSIFICATIONS[rawClassification]?.targetHref || 'program-resources.html',
            targetProgram: savedEntry.targetProgram,
            curriculumName: savedEntry.curriculumName,
            setAsActiveCurriculum: savedEntry.setAsActiveCurriculum,
            syncsDb: Boolean(FILE_CLASSIFICATIONS[rawClassification]?.syncsDb),
            sheetCount: validation.sheetCount
        });
    } catch (err) {
        console.error('Upload system file error:', err);
        res.status(500).json({ error: err.message });
    }
});

// 2.5. PATCH/POST /api/system-files/classification: Update classification of an existing uploaded file (Academic Head only)
const handleUpdateFileClassification = async (req, res) => {
    try {
        const rawFilename = req.body?.filename;
        const rawClassification = String(req.body?.classification || '').trim().toLowerCase();
        if (!rawFilename) return res.status(400).json({ error: 'Missing filename' });
        if (!ALLOWED_FILE_CLASSIFICATIONS.has(rawClassification)) {
            return res.status(400).json({ error: 'Invalid file classification selected.' });
        }
        const safeFilename = path.basename(String(rawFilename));
        const filePath = path.join(__dirname, 'System_content_info', safeFilename);
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: 'File not found in System_content_info/' });
        }

        const extraMeta = {};
        if (req.body?.targetProgram !== undefined) extraMeta.targetProgram = String(req.body.targetProgram).trim() || 'All';
        if (req.body?.curriculumName !== undefined) extraMeta.curriculumName = String(req.body.curriculumName).trim() || 'Default Curriculum';
        if (req.body?.setAsActiveCurriculum !== undefined) {
            const v = req.body.setAsActiveCurriculum;
            extraMeta.setAsActiveCurriculum = (v === true || String(v).toLowerCase() === 'true' || String(v) === '1');
        }

        const entry = await saveFileClassificationEntry(safeFilename, rawClassification, req.user?.username || 'Academic Head', extraMeta);
        const meta = FILE_CLASSIFICATIONS[rawClassification];

        await logAuditEvent(req, {
            action: 'FILE_CLASSIFICATION_UPDATED',
            category: 'File Management',
            target: safeFilename,
            details: `Updated file classification of "${safeFilename}" to "${meta.label}" (Target: ${meta.targetModule}${rawClassification === 'course_curriculum' ? `, Curriculum: ${entry.curriculumName}, Program: ${entry.targetProgram}` : ''}).`,
            status: 'success'
        });

        res.json({
            success: true,
            filename: safeFilename,
            classification: rawClassification,
            classificationLabel: meta.label,
            targetModule: meta.targetModule,
            targetHref: meta.targetHref,
            targetProgram: entry.targetProgram,
            curriculumName: entry.curriculumName,
            setAsActiveCurriculum: entry.setAsActiveCurriculum,
            transmissionStatus: entry.transmissionStatus,
            transmitted: false,
            transmittedSummary: entry.transmittedSummary,
            syncsDb: Boolean(meta.syncsDb)
        });
    } catch (err) {
        console.error('Update file classification error:', err);
        res.status(500).json({ error: err.message });
    }
};
app.patch('/api/system-files/classification', verifyToken, requireAcademicHead, handleUpdateFileClassification);
app.post('/api/system-files/classification', verifyToken, requireAcademicHead, handleUpdateFileClassification);

// 3. DELETE /api/delete-system-file: Delete Excel or ODS file (Academic Head only)
app.delete('/api/delete-system-file', verifyToken, requireAcademicHead, async (req, res) => {
    try {
        const rawFilename = req.body?.filename;
        if (!rawFilename) return res.status(400).json({ error: 'Missing filename' });
        const safeFilename = path.basename(String(rawFilename));
        const filePath = path.join(__dirname, 'System_content_info', safeFilename);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            await removeFileClassificationEntry(safeFilename);
            await logAuditEvent(req, {
                action: 'FILE_DELETED',
                category: 'File Management',
                target: safeFilename,
                details: 'Removed spreadsheet from System_content_info/.',
                status: 'success'
            });
            res.json({ success: true });
        } else {
            res.status(404).json({ error: 'File not found' });
        }
    } catch (err) {
        console.error('Delete system file error:', err);
        res.status(500).json({ error: err.message });
    }
});

// 3.5. GET /api/download-system-file/:filename: Retrieve/Download an imported (old) Excel or ODS file (Academic Head only)
app.get('/api/download-system-file/:filename', verifyToken, requireAcademicHead, async (req, res) => {
    try {
        const rawFilename = req.params?.filename;
        if (!rawFilename) return res.status(400).json({ error: 'Missing filename' });
        const safeFilename = path.basename(decodeURIComponent(String(rawFilename)));
        if (!safeFilename || (!safeFilename.toLowerCase().endsWith('.xlsx') && !safeFilename.toLowerCase().endsWith('.ods'))) {
            return res.status(400).json({ error: 'Only .xlsx and .ods files can be downloaded' });
        }
        const dir = path.join(__dirname, 'System_content_info');
        const filePath = path.join(dir, safeFilename);
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: 'Imported file not found on server' });
        }
        await logAuditEvent(req, {
            action: 'FILE_DOWNLOADED',
            category: 'File Management',
            target: safeFilename,
            details: 'Downloaded imported spreadsheet file from System_content_info/.',
            status: 'success'
        });
        res.setHeader('Cache-Control', 'no-store');
        res.download(filePath, safeFilename, (err) => {
            if (err && !res.headersSent) {
                console.error('Download system file error:', err);
                res.status(500).json({ error: 'Failed to download file' });
            }
        });
    } catch (err) {
        console.error('Download system file error:', err);
        res.status(500).json({ error: err.message });
    }
});

// Helper: commit Firestore operations in chunks (max 400 per batch; Firestore limit is 500)
async function commitFirestoreOps(db, ops) {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const batch = db.batch();
        const chunk = ops.slice(i, i + CHUNK_SIZE);
        for (const op of chunk) {
            if (op.type === 'delete') {
                batch.delete(op.ref);
            } else {
                batch.set(op.ref, op.data, op.options || { merge: true });
            }
        }
        await batch.commit();
    }
}

// 4. POST /api/scan-system-files: Excel database scanning & hydration engine (MySQL + Cloud Firestore, Academic Head only)
app.post('/api/scan-system-files', heavyOpsRateLimiter, verifyToken, requireAcademicHead, async (req, res) => {
    try {
        const dir = path.join(__dirname, 'System_content_info');
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        const files = fs.readdirSync(dir);
        const classMap = await loadFileClassificationsMap();
        const spreadsheetFiles = files.filter(f => f.endsWith('.xlsx') || f.endsWith('.ods'));

        const resolveFileClass = (filename) => {
            const saved = classMap[filename]?.classification;
            if (saved && ALLOWED_FILE_CLASSIFICATIONS.has(saved)) return saved;
            return inferDefaultFileClassification(filename);
        };

        const roomFiles = spreadsheetFiles.filter(f => resolveFileClass(f) === 'room');
        const facultyFiles = spreadsheetFiles.filter(f => resolveFileClass(f) === 'faculty_profile');
        const curriculumFiles = spreadsheetFiles.filter(f => resolveFileClass(f) === 'course_curriculum');
        const sectionFiles = spreadsheetFiles.filter(f => resolveFileClass(f) === 'sections');

        // Standard datasets to accumulate
        const roomsToInsert = [];
        const facultyToInsert = [];
        const sectionsToInsert = [];
        const subjectsToInsert = [];

        // Unique trackers to prevent duplicates
        const roomNamesSet = new Set();
        const sectionKeysSet = new Set();
        const subjectKeysSet = new Set();
        const perFileTransmissions = {};

        // Pre-populate archival/reference files so their transmission status is always explicit
        spreadsheetFiles.forEach(fname => {
            const cls = resolveFileClass(fname);
            const meta = FILE_CLASSIFICATIONS[cls] || FILE_CLASSIFICATIONS.other;
            if (!meta.syncsDb) {
                perFileTransmissions[fname] = {
                    classification: cls,
                    targetModule: meta.targetModule,
                    targetHref: meta.targetHref,
                    transmissionStatus: 'archived',
                    transmitted: false,
                    transmittedSummary: 'Stored as reference (not synced to live loads)'
                };
            }
        });

        // ----------------------------------------------------
        // A. Parse All Files Classified as Rooms & Facilities ('room')
        // Supports both sheet-name-per-room workbooks (ROOM-ASSIGNED) and tabular Room/Building lists
        // ----------------------------------------------------
        for (const roomFile of roomFiles) {
            const beforeRooms = roomsToInsert.length;
            const fullPath = path.join(dir, roomFile);
            const metaWb = xlsx.readFile(fullPath, { bookSheets: true });
            let parsedTabularRooms = false;

            if (metaWb.SheetNames.length <= 3) {
                const workbook = xlsx.readFile(fullPath, { cellStyles: false, cellHTML: false, cellFormula: false });
                for (const sName of workbook.SheetNames) {
                    const sheet = workbook.Sheets[sName];
                    const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' });
                    let roomCol = -1;
                    let bldgCol = -1;
                    let hdrIdx = -1;
                    for (let i = 0; i < Math.min(10, rows.length); i++) {
                        const row = rows[i] || [];
                        row.forEach((cell, idx) => {
                            const c = String(cell || '').toLowerCase().replace(/[^a-z]/g, '');
                            if (c === 'room' || c === 'roomname' || c === 'roomno' || c === 'roomnumber') roomCol = idx;
                            else if (c === 'building' || c === 'bldg' || c === 'buildingname' || c === 'location') bldgCol = idx;
                        });
                        if (roomCol !== -1) {
                            hdrIdx = i;
                            break;
                        }
                    }
                    if (hdrIdx !== -1 && roomCol !== -1) {
                        for (let i = hdrIdx + 1; i < rows.length; i++) {
                            const row = rows[i] || [];
                            const cleanName = String(row[roomCol] || '').trim();
                            if (!cleanName || roomNamesSet.has(cleanName)) continue;
                            let building = bldgCol !== -1 ? String(row[bldgCol] || '').trim() : '';
                            if (!building) {
                                building = (cleanName.startsWith('NB-') || cleanName.includes('NB')) ? 'New Building' : 'Main Building';
                            }
                            roomsToInsert.push({ name: cleanName, building });
                            roomNamesSet.add(cleanName);
                            parsedTabularRooms = true;
                        }
                    }
                }
            }

            if (!parsedTabularRooms) {
                metaWb.SheetNames.forEach(sheetName => {
                    const cleanName = sheetName.trim();
                    if (!cleanName || roomNamesSet.has(cleanName)) return;

                    let building = 'Main Building';
                    if (cleanName.startsWith('NB-') || cleanName.includes('NB')) {
                        building = 'New Building';
                    }

                    roomsToInsert.push({ name: cleanName, building });
                    roomNamesSet.add(cleanName);
                });
            }
            const addedRooms = roomsToInsert.length - beforeRooms;
            perFileTransmissions[roomFile] = {
                classification: 'room',
                targetModule: FILE_CLASSIFICATIONS.room.targetModule,
                targetHref: FILE_CLASSIFICATIONS.room.targetHref,
                transmissionStatus: addedRooms > 0 ? 'transmitted' : 'no_records',
                transmitted: addedRooms > 0,
                transmittedSummary: addedRooms > 0 ? `${addedRooms} room(s) transmitted` : 'No room rows detected'
            };
        }

        // ----------------------------------------------------
        // B. Parse All Files Classified as Faculty Profile ('faculty_profile')
        // (Extracts Name, Designation, Degree/Attainment, Nature, Program)
        // NOTE: Loads are NOT extracted here. Loading is handled in scheduling.
        // ----------------------------------------------------
        const facultyMap = new Map();
        for (const facultyFile of facultyFiles) {
            const beforeFac = facultyMap.size;
            const workbook = xlsx.readFile(path.join(dir, facultyFile), { cellStyles: false, cellHTML: false, cellFormula: false });

            const normalizeFacultySheetProgram = (sheetName) => {
                const upper = sheetName.toUpperCase().replace(/\s+/g, ' ').trim();
                if (upper.includes('ALL FACULTY')) return null; // Summary list processed after departmental sheets
                if (upper.includes('BSIT')) return 'Information Technology';
                if (upper.includes('BSCPE') || upper.includes('BSCP')) return 'Computer Engineering';
                if (upper.includes('BSHM')) return 'Hospitality Management';
                if (upper.includes('BSOA')) return 'Office Administration';
                if (upper.includes('GEN-ED') || upper.includes('GEN ED') || upper.includes('GENERAL EDUCATION')) return 'General Education';
                return null;
            };

            // Sort sheets: 2nd sem specific sheets first, then base sheets, then ALL FACULTY summary sheet
            const sortedFacultySheets = [...workbook.SheetNames].sort((a, b) => {
                const aAll = a.toUpperCase().includes('ALL FACULTY');
                const bAll = b.toUpperCase().includes('ALL FACULTY');
                if (aAll !== bAll) return aAll ? 1 : -1;
                const a2nd = a.toUpperCase().includes('2ND SEM');
                const b2nd = b.toUpperCase().includes('2ND SEM');
                if (a2nd !== b2nd) return b2nd ? 1 : -1;
                return 0;
            });

            sortedFacultySheets.forEach(sheetName => {
                const program = normalizeFacultySheetProgram(sheetName) || 'General Education';
                const sheet = workbook.Sheets[sheetName];
                const rows = xlsx.utils.sheet_to_json(sheet, { header: 1 });
                if (rows.length < 3) return;

                // Find header row containing "BACCALAUREATE"
                let headerRowIdx = 1;
                for (let i = 0; i < Math.min(10, rows.length); i++) {
                    const row = rows[i];
                    if (row && row.some(cell => typeof cell === 'string' && cell.toLowerCase().includes('baccalaureate'))) {
                        headerRowIdx = i;
                        break;
                    }
                }

                // Parse Faculty data rows
                for (let i = headerRowIdx + 1; i < rows.length; i++) {
                    const row = rows[i];
                    if (!row || !row[1]) continue;

                    const nameCell = String(row[1]).trim();
                    if (!nameCell || nameCell === 'NO.' || nameCell.toLowerCase().includes('personnel') || nameCell.toLowerCase().includes('name')) continue;

                    const nameParts = nameCell.split('\n').map(s => s.trim()).filter(Boolean);
                    const cleanName = nameParts[0];
                    if (!cleanName) continue;

                    const cleanKey = cleanName.replace(/[^A-Za-z]/g, '').toLowerCase();

                    // Find if instructor already exists (match exact or match without middle initial)
                    let existingFaculty = null;
                    for (const [k, v] of facultyMap.entries()) {
                        if (k === cleanKey || (cleanKey.length > 8 && (k.startsWith(cleanKey) || cleanKey.startsWith(k)))) {
                            existingFaculty = v;
                            break;
                        }
                    }

                    const baccalaureate = row[2] ? String(row[2]).trim() : '';
                    const masters = row[3] ? String(row[3]).trim() : '';
                    const doctorate = row[4] ? String(row[4]).trim() : '';
                    const postBac = row[5] ? String(row[5]).trim() : '';
                    const licenseNo = row[6] ? String(row[6]).trim() : '';
                    const specialization = row[7] ? String(row[7]).trim() : '';
                    const nc = row[8] ? String(row[8]).trim() : '';

                    const genEd = row[9] ? String(row[9]).trim() : '';
                    const core = row[10] ? String(row[10]).trim() : '';
                    const prof = row[11] ? String(row[11]).trim() : '';
                    const tech = row[12] ? String(row[12]).trim() : '';

                    const researchProd = row[13] ? String(row[13]).trim() : '0';
                    const researchPres = row[14] ? String(row[14]).trim() : '0';
                    const researchPub = row[15] ? String(row[15]).trim() : '0';
                    const researchCit = row[16] ? String(row[16]).trim() : '0';
                    const extension = row[17] ? String(row[17]).trim() : '';
                    const remarks = row[19] ? String(row[19]).trim() : '';

                    const prefList = [genEd, core, prof, tech].filter(Boolean).map(s => s.replace(/\n/g, ', '));
                    const preferredSubjects = prefList.join(', ');

                    if (existingFaculty) {
                        if (program && !sheetName.toUpperCase().includes('ALL FACULTY')) {
                            const existingPrograms = existingFaculty.program.split(',').map(p => p.trim());
                            if (!existingPrograms.includes(program)) {
                                existingFaculty.program += ', ' + program;
                            }
                        }
                        if (!existingFaculty.baccalaureate && baccalaureate) existingFaculty.baccalaureate = baccalaureate;
                        if (!existingFaculty.masters && masters) existingFaculty.masters = masters;
                        if (!existingFaculty.doctorate && doctorate) existingFaculty.doctorate = doctorate;
                        if (!existingFaculty.post_baccalaureate && postBac) existingFaculty.post_baccalaureate = postBac;
                        if (!existingFaculty.license_number && licenseNo) existingFaculty.license_number = licenseNo;
                        if (!existingFaculty.specialization && specialization) existingFaculty.specialization = specialization;
                        if (!existingFaculty.national_certificate && nc) existingFaculty.national_certificate = nc;
                        if (!existingFaculty.preferred_subjects && preferredSubjects) existingFaculty.preferred_subjects = preferredSubjects;
                        continue;
                    }

                    let baseDesignation = nameParts.length > 1 ? nameParts.slice(1).join(' ') : 'Instructor';

                    let appointment = 'Part-Time';
                    for (let c = 6; c < Math.min(row.length, 22); c++) {
                        const val = String(row[c] || '').toUpperCase();
                        if (val.includes('PART-TIME') || val.includes('PARTTIME')) {
                            appointment = 'Part-Time';
                            break;
                        } else if (val.includes('FULL-TIME') || val.includes('FULLTIME') || val.includes('REGULAR')) {
                            appointment = 'Full-Time';
                            break;
                        }
                    }

                    const id = `prof-${cleanName.toLowerCase().replace(/[^a-z]/g, '')}`;
                    facultyMap.set(cleanKey, {
                        id,
                        name: cleanName,
                        base_designation: baseDesignation,
                        program,
                        employment_type: appointment === 'Full-Time' ? 'Regular' : 'Part-Time',
                        classification: appointment === 'Full-Time' ? 'Regular' : 'Part-Time',
                        active: 1,
                        baccalaureate,
                        masters,
                        doctorate,
                        post_baccalaureate: postBac,
                        license_number: licenseNo,
                        specialization,
                        national_certificate: nc,
                        gen_ed: genEd,
                        core_subject: core,
                        professional_subject: prof,
                        technical_subject: tech,
                        research_production: researchProd,
                        research_presentation: researchPres,
                        research_publication: researchPub,
                        research_citation: researchCit,
                        extension: extension,
                        nature_of_appointment: appointment,
                        preferred_subjects: preferredSubjects,
                        preferred_times: '',
                        remarks: remarks
                    });
                }
            });
            const addedFac = facultyMap.size - beforeFac;
            perFileTransmissions[facultyFile] = {
                classification: 'faculty_profile',
                targetModule: FILE_CLASSIFICATIONS.faculty_profile.targetModule,
                targetHref: FILE_CLASSIFICATIONS.faculty_profile.targetHref,
                transmissionStatus: addedFac > 0 ? 'transmitted' : 'no_records',
                transmitted: addedFac > 0,
                transmittedSummary: addedFac > 0 ? `${addedFac} faculty profile(s) transmitted` : 'No faculty rows detected'
            };
        }
        facultyToInsert.push(...facultyMap.values());

        // ----------------------------------------------------
        // C. Parse All Files Classified as Course Curriculum ('course_curriculum')
        // (Extracts Program, Year, Semester, Subject, Lec, Lab, Units, Sections)
        // NOTE: Loads are NOT extracted here. Loading is handled in scheduling.
        // ----------------------------------------------------
        const normalizeCell = (value) => value === null || value === undefined ? '' : String(value).trim();

        const cleanYearLevel = (text) => {
            const s = String(text || '').toLowerCase();
            if (s.includes('first') || s.includes('1st') || s.includes('1-')) return '1st Year';
            if (s.includes('second') || s.includes('2nd') || s.includes('2-')) return '2nd Year';
            if (s.includes('third') || s.includes('3rd') || s.includes('3-')) return '3rd Year';
            if (s.includes('fourth') || s.includes('4th') || s.includes('4-')) return '4th Year';
            return '1st Year';
        };

        const mapProgramFromText = (text) => {
            const t = String(text || '').toUpperCase();
            if (t.includes('INFORMATION TECHNOLOGY') || t.startsWith('BSIT')) return 'Information Technology';
            if (t.includes('COMPUTER ENGINEERING') || t.startsWith('BSCPE') || t.startsWith('BSCP')) return 'Computer Engineering';
            if (t.includes('HOSPITALITY') || t.startsWith('BSHM')) return 'Hospitality Management';
            if (t.includes('OFFICE ADMINISTRATION') || t.startsWith('BSOA')) return 'Office Administration';
            return 'General Education';
        };

        // Track per-program curriculum versions (supports New vs. Old curricula per program)
        const curriculumsByProgram = {};
        const curriculumSubjectKeysSet = new Set();
        const desiredActiveCurriculum = {};

        for (const file of curriculumFiles) {
            const savedMeta = classMap[file] || {};
            const overrideProgram = (savedMeta.targetProgram && String(savedMeta.targetProgram).trim() !== '' && String(savedMeta.targetProgram).trim() !== 'All')
                ? String(savedMeta.targetProgram).trim()
                : '';
            const currName = String(savedMeta.curriculumName || 'Default Curriculum').trim() || 'Default Curriculum';
            const makeActive = savedMeta.setAsActiveCurriculum !== undefined ? Boolean(savedMeta.setAsActiveCurriculum) : true;
            const affectedProgramsForFile = new Set();
            let addedSubsForFile = 0;
            const beforeSecs = sectionsToInsert.length;
            const workbook = xlsx.readFile(path.join(dir, file), { cellStyles: false, cellHTML: false, cellFormula: false });
            let fileDefaultSemester = '1st Semester';
            if (file.toLowerCase().includes('second') || file.toLowerCase().includes('2nd') || file.toLowerCase().includes('2sem')) {
                fileDefaultSemester = '2nd Semester';
            }

            for (const sheetName of workbook.SheetNames) {
                // If there are duplicate _forposting sheets, skip if base sheet exists in workbook
                if (sheetName.includes('_for') && workbook.SheetNames.includes(sheetName.replace(/_for_?posting/i, ''))) {
                    continue;
                }

                const sheet = workbook.Sheets[sheetName];
                const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' });
                if (rows.length < 2) continue;

                let currentProgram = overrideProgram || mapProgramFromText(sheetName);
                let currentSemester = fileDefaultSemester;
                let currentYear = '1st Year';
                const isBridgingSheet = sheetName.toUpperCase().includes('BRIDGING');
                if (isBridgingSheet) currentSemester = 'Bridging';
                if (sheetName.toUpperCase().includes('SUMMER')) currentSemester = 'Summer Semester';

                let headerRowIdx = -1;
                let colMapping = {};

                for (let i = 0; i < Math.min(15, rows.length); i++) {
                    const row = rows[i];
                    if (!row || !Array.isArray(row)) continue;

                    row.forEach((cell, idx) => {
                        const cellStr = normalizeCell(cell);
                        if (!cellStr) return;

                        if (!overrideProgram && (cellStr.toUpperCase().includes('BACHELOR OF SCIENCE') || cellStr.toUpperCase().includes('DEPARTMENT'))) {
                            currentProgram = mapProgramFromText(cellStr);
                        }
                        if (cellStr.toLowerCase().includes('first semester')) currentSemester = '1st Semester';
                        if (cellStr.toLowerCase().includes('second semester')) currentSemester = '2nd Semester';
                        if (cellStr.toLowerCase().includes('summer')) currentSemester = 'Summer Semester';
                        if (cellStr.toLowerCase().includes('year') && !cellStr.toLowerCase().includes('subject')) {
                            currentYear = cleanYearLevel(cellStr);
                        }

                        const clean = cellStr.toLowerCase().replace(/[^a-z]/g, '');
                        if (clean.includes('subjectcode') || (clean.includes('subject') && clean.includes('code'))) colMapping.subCode = idx;
                        else if (clean.includes('description') || clean.includes('subjectname')) colMapping.desc = idx;
                        else if (clean === 'lec' || clean === 'lecunits' || clean === 'lechours') colMapping.lec = idx;
                        else if (clean === 'lab' || clean === 'labunits' || clean === 'labhours') colMapping.lab = idx;
                        else if (clean.includes('credited') || clean.includes('units') || clean === 'unit') colMapping.units = idx;
                        else if (clean.includes('section')) colMapping.sec = idx;
                        else if (clean.includes('yearlevel')) colMapping.year = idx;
                        else if (clean.includes('program')) colMapping.prog = idx;
                    });

                    if (colMapping.subCode !== undefined && (colMapping.desc !== undefined || colMapping.units !== undefined)) {
                        headerRowIdx = i;
                        break;
                    }
                }

                // Fallback for sheets without explicit header labels (e.g. SUMMER sheets)
                if (headerRowIdx === -1) {
                    for (let i = 0; i < Math.min(5, rows.length); i++) {
                        const r = rows[i];
                        if (r && r[0] && /^[A-Z]{2,7}\s*\d{2,5}/i.test(normalizeCell(r[0]))) {
                            headerRowIdx = 0;
                            colMapping = { subCode: 0, desc: 1, lec: 2, lab: 3, units: 5, sec: 6 };
                            break;
                        }
                    }
                }

                if (headerRowIdx === -1 || colMapping.subCode === undefined) continue;

                for (let i = headerRowIdx + 1; i < rows.length; i++) {
                    const row = rows[i];
                    if (!row || !Array.isArray(row)) continue;

                    const rowText = row.filter(c => c !== '').join(' ');
                    if (!rowText) continue;

                    // Detect year level change rows (e.g. 'Second Year', 'Third Year', etc.)
                    if (rowText.toLowerCase().includes('first year')) { currentYear = '1st Year'; continue; }
                    if (rowText.toLowerCase().includes('second year')) { currentYear = '2nd Year'; continue; }
                    if (rowText.toLowerCase().includes('third year')) { currentYear = '3rd Year'; continue; }
                    if (rowText.toLowerCase().includes('fourth year')) { currentYear = '4th Year'; continue; }
                    if (rowText.toUpperCase().includes('BACHELOR OF SCIENCE')) {
                        if (!overrideProgram) currentProgram = mapProgramFromText(rowText);
                        continue;
                    }

                    if (!overrideProgram && colMapping.prog !== undefined && row[colMapping.prog]) {
                        currentProgram = mapProgramFromText(normalizeCell(row[colMapping.prog]));
                    }
                    if (colMapping.year !== undefined && row[colMapping.year]) {
                        currentYear = cleanYearLevel(normalizeCell(row[colMapping.year]));
                    }

                    const rawSubCode = normalizeCell(row[colMapping.subCode]);
                    const desc = colMapping.desc !== undefined ? normalizeCell(row[colMapping.desc]) : '';
                    if (!rawSubCode && !desc) continue;
                    if (rawSubCode.toLowerCase().includes('subject') || desc.toLowerCase().includes('description')) continue;

                    const lecVal = colMapping.lec !== undefined ? parseFloat(String(row[colMapping.lec] || 0)) || 0 : 0;
                    const labVal = colMapping.lab !== undefined ? parseFloat(String(row[colMapping.lab] || 0)) || 0 : 0;
                    let unitsVal = colMapping.units !== undefined ? parseFloat(String(row[colMapping.units] || (lecVal + labVal))) : (lecVal + labVal);
                    if (!unitsVal || isNaN(unitsVal)) unitsVal = lecVal + labVal || 3;

                    const subCode = rawSubCode.replace(/\s+/g, ' ');
                    const subjectName = subCode && desc ? `${subCode} - ${desc}` : (subCode || desc);

                    const sectionName = colMapping.sec !== undefined ? normalizeCell(row[colMapping.sec]) : '';
                    if (sectionName) {
                        const secPrefix = sectionName.split(' ')[0].toUpperCase().trim();
                        let secProg = overrideProgram || currentProgram;
                        if (!overrideProgram) {
                            if (secPrefix.startsWith('BSIT')) secProg = 'Information Technology';
                            else if (secPrefix.startsWith('BSCP') || secPrefix.startsWith('BSCPE')) secProg = 'Computer Engineering';
                            else if (secPrefix.startsWith('BSHM')) secProg = 'Hospitality Management';
                            else if (secPrefix.startsWith('BSOA')) secProg = 'Office Administration';
                        }

                        const sectionKey = `${secProg}::${sectionName}`;
                        if (!sectionKeysSet.has(sectionKey)) {
                            sectionsToInsert.push({ program_name: secProg, section_name: sectionName });
                            sectionKeysSet.add(sectionKey);
                        }
                    }

                    const subjectRecord = {
                        program_name: currentProgram,
                        year_level: currentYear,
                        semester: currentSemester,
                        subject_name: subjectName,
                        lec_units: lecVal,
                        lab_units: labVal,
                        units: unitsVal,
                        is_bridging: isBridgingSheet ? 1 : 0
                    };

                    const currSubKey = `${currentProgram}::${currName}::${currentYear}::${currentSemester}::${subjectName}`;
                    if (!curriculumSubjectKeysSet.has(currSubKey)) {
                        if (!curriculumsByProgram[currentProgram]) curriculumsByProgram[currentProgram] = {};
                        if (!curriculumsByProgram[currentProgram][currName]) curriculumsByProgram[currentProgram][currName] = [];
                        curriculumsByProgram[currentProgram][currName].push(subjectRecord);
                        curriculumSubjectKeysSet.add(currSubKey);
                        affectedProgramsForFile.add(currentProgram);
                        addedSubsForFile++;
                        if (makeActive) {
                            desiredActiveCurriculum[currentProgram] = currName;
                        }
                    }

                    const subjectKey = `${currentProgram}::${currentYear}::${currentSemester}::${subjectName}`;
                    if (!subjectKeysSet.has(subjectKey)) {
                        subjectsToInsert.push(subjectRecord);
                        subjectKeysSet.add(subjectKey);
                    }
                }
            }
            const addedSecs = sectionsToInsert.length - beforeSecs;
            const totalAdded = addedSubsForFile + addedSecs;
            const affectedArr = Array.from(affectedProgramsForFile);
            perFileTransmissions[file] = {
                classification: 'course_curriculum',
                targetModule: FILE_CLASSIFICATIONS.course_curriculum.targetModule,
                targetHref: FILE_CLASSIFICATIONS.course_curriculum.targetHref,
                targetProgram: overrideProgram || 'All',
                curriculumName: currName,
                setAsActiveCurriculum: makeActive,
                affectedPrograms: affectedArr,
                transmissionStatus: totalAdded > 0 ? 'transmitted' : 'no_records',
                transmitted: totalAdded > 0,
                transmittedSummary: totalAdded > 0
                    ? `${addedSubsForFile} subject(s) -> "${currName}"${overrideProgram ? ` (${overrideProgram})` : ''}${addedSecs > 0 ? `, ${addedSecs} section(s)` : ''}${makeActive ? ' [Active]' : ''}`
                    : 'No curriculum rows detected'
            };
        }

        // ----------------------------------------------------
        // C2. Parse All Files Classified as Program Sections ('sections')
        // ----------------------------------------------------
        for (const secFile of sectionFiles) {
            const beforeSecOnly = sectionsToInsert.length;
            const workbook = xlsx.readFile(path.join(dir, secFile), { cellStyles: false, cellHTML: false, cellFormula: false });
            for (const sheetName of workbook.SheetNames) {
                const sheet = workbook.Sheets[sheetName];
                const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, blankrows: false, defval: '' });
                let progCol = -1;
                let secCol = -1;
                let hdrIdx = -1;
                for (let i = 0; i < Math.min(10, rows.length); i++) {
                    const row = rows[i] || [];
                    row.forEach((cell, idx) => {
                        const c = normalizeCell(cell).toLowerCase().replace(/[^a-z]/g, '');
                        if (c.includes('program') || c.includes('course')) progCol = idx;
                        else if (c.includes('section')) secCol = idx;
                    });
                    if (secCol !== -1) {
                        hdrIdx = i;
                        break;
                    }
                }
                const startIdx = hdrIdx !== -1 ? hdrIdx + 1 : 0;
                const fallbackSecCol = secCol !== -1 ? secCol : 0;
                for (let i = startIdx; i < rows.length; i++) {
                    const row = rows[i] || [];
                    const secName = normalizeCell(row[fallbackSecCol]);
                    if (!secName || secName.toLowerCase().includes('section')) continue;
                    const rawProg = progCol !== -1 ? normalizeCell(row[progCol]) : '';
                    let secProg = rawProg ? mapProgramFromText(rawProg) : mapProgramFromText(secName);
                    if (!rawProg && secProg === 'General Education') {
                        secProg = mapProgramFromText(sheetName);
                    }
                    const sectionKey = `${secProg}::${secName}`;
                    if (!sectionKeysSet.has(sectionKey)) {
                        sectionsToInsert.push({ program_name: secProg, section_name: secName });
                        sectionKeysSet.add(sectionKey);
                    }
                }
            }
            const addedSecOnly = sectionsToInsert.length - beforeSecOnly;
            perFileTransmissions[secFile] = {
                classification: 'sections',
                targetModule: FILE_CLASSIFICATIONS.sections.targetModule,
                targetHref: FILE_CLASSIFICATIONS.sections.targetHref,
                transmissionStatus: addedSecOnly > 0 ? 'transmitted' : 'no_records',
                transmitted: addedSecOnly > 0,
                transmittedSummary: addedSecOnly > 0 ? `${addedSecOnly} section(s) transmitted` : 'No section rows detected'
            };
        }

        // ----------------------------------------------------
        // D. Commit to Database (MySQL if available + Cloud Firestore)
        // NOTE: LOADS ARE NEVER GENERATED OR MODIFIED DURING FILE IMPORT!
        // Loads are created exclusively during the faculty loading / scheduling process.
        // ----------------------------------------------------
        const standardPrograms = [
            { name: 'Information Technology' },
            { name: 'Computer Engineering' },
            { name: 'Hospitality Management' },
            { name: 'Office Administration' },
            { name: 'General Education' }
        ];

        let mysqlSynced = false;
        let firestoreSynced = false;
        let lastSyncError = null;

        // D1. Local MySQL Transaction (skipped automatically in Cloud/Render environments)
        if (knex.isMySqlAvailable() !== false) {
            let trx = null;
            try {
                trx = await knex.transaction();
                await trx('programs').insert(standardPrograms).onConflict('name').merge();

                if (roomsToInsert.length > 0) {
                    await trx('rooms').del();
                    await trx('rooms').insert(roomsToInsert);
                }
                if (facultyToInsert.length > 0) {
                    await trx('faculty').del();
                    await trx('faculty').insert(facultyToInsert);
                }
                if (sectionsToInsert.length > 0) {
                    await trx('program_sections').del();
                    await trx('program_sections').insert(sectionsToInsert);
                }
                if (subjectsToInsert.length > 0) {
                    await trx('program_subjects').del();
                    await trx('program_subjects').insert(subjectsToInsert);
                }

                await trx.commit();
                mysqlSynced = true;
            } catch (dbErr) {
                if (trx) {
                    try { await trx.rollback(); } catch (_) { }
                }
                knex.setMySqlUnavailable();
                lastSyncError = dbErr;
                console.warn('Knex Scan and Sync failed, syncing to Cloud Firestore:', dbErr.message);
            }
        }

        // D2. Cloud Firestore Sync (Primary on Render / Firebase, mirrored when running locally)
        try {
            const { db, sanitizeDocId } = require('./config/firestore');
            const fsOps = [];

            // 1. Sync Rooms
            if (roomsToInsert.length > 0) {
                const newRoomIds = new Set(roomsToInsert.map(r => sanitizeDocId(r.name)));
                const existingRoomsSnap = await db.collection('rooms').get();
                existingRoomsSnap.docs.forEach(doc => {
                    if (!newRoomIds.has(doc.id)) {
                        fsOps.push({ type: 'delete', ref: doc.ref });
                    }
                });
                roomsToInsert.forEach(room => {
                    fsOps.push({
                        type: 'set',
                        ref: db.collection('rooms').doc(sanitizeDocId(room.name)),
                        data: { name: room.name, building: room.building },
                        options: { merge: true }
                    });
                });
            }

            // 2. Sync Faculty (merge preserves manually updated emails/rates while removing deleted entries)
            if (facultyToInsert.length > 0) {
                const newFacultyIds = new Set(facultyToInsert.map(f => sanitizeDocId(f.id)));
                const existingFacultySnap = await db.collection('faculty').get();
                existingFacultySnap.docs.forEach(doc => {
                    if (!newFacultyIds.has(doc.id)) {
                        fsOps.push({ type: 'delete', ref: doc.ref });
                    }
                });
                facultyToInsert.forEach(f => {
                    fsOps.push({
                        type: 'set',
                        ref: db.collection('faculty').doc(sanitizeDocId(f.id)),
                        data: { ...f, active: Boolean(f.active) },
                        options: { merge: true }
                    });
                });
            }

            // 3. Sync Programs, Sections, and Versioned Curriculums (Preserves Old/New curricula per program)
            const programNamesSet = new Set(standardPrograms.map(p => p.name));
            sectionsToInsert.forEach(s => { if (s.program_name) programNamesSet.add(s.program_name); });
            subjectsToInsert.forEach(s => { if (s.program_name) programNamesSet.add(s.program_name); });
            Object.keys(curriculumsByProgram).forEach(p => programNamesSet.add(p));

            const existingProgramsSnap = await db.collection('programs').get();
            const existingProgramsById = {};
            existingProgramsSnap.docs.forEach(doc => {
                existingProgramsById[doc.id] = doc.data() || {};
            });

            for (const progName of programNamesSet) {
                const docId = sanitizeDocId(progName);
                const existingData = existingProgramsById[docId] || {};
                const payload = { name: progName };
                if (sectionsToInsert.length > 0) {
                    const matchedSecs = sectionsToInsert
                        .filter(s => s.program_name === progName)
                        .map(s => s.section_name);
                    if (matchedSecs.length > 0 || !Array.isArray(existingData.sections)) {
                        payload.sections = matchedSecs;
                    }
                }

                const incomingCurrs = curriculumsByProgram[progName];
                if (incomingCurrs && Object.keys(incomingCurrs).length > 0) {
                    const mergedCurrs = {};
                    if (existingData.curriculums && typeof existingData.curriculums === 'object' && Object.keys(existingData.curriculums).length > 0) {
                        for (const [cName, cSubs] of Object.entries(existingData.curriculums)) {
                            if (Array.isArray(cSubs)) mergedCurrs[cName] = cSubs;
                        }
                    } else if (Array.isArray(existingData.subjects) && existingData.subjects.length > 0) {
                        const prevActive = String(existingData.activeCurriculum || 'Default Curriculum').trim() || 'Default Curriculum';
                        mergedCurrs[prevActive] = existingData.subjects;
                    }

                    for (const [cName, cSubs] of Object.entries(incomingCurrs)) {
                        mergedCurrs[cName] = cSubs;
                    }

                    const nextActive = desiredActiveCurriculum[progName]
                        || (existingData.activeCurriculum && mergedCurrs[existingData.activeCurriculum] ? existingData.activeCurriculum : null)
                        || Object.keys(mergedCurrs)[0]
                        || 'Default Curriculum';

                    payload.curriculums = mergedCurrs;
                    payload.activeCurriculum = nextActive;
                    payload.subjects = mergedCurrs[nextActive] || [];
                }
                fsOps.push({
                    type: 'set',
                    ref: db.collection('programs').doc(docId),
                    data: payload,
                    options: { merge: true }
                });
            }

            if (fsOps.length > 0) {
                await commitFirestoreOps(db, fsOps);
            }
            firestoreSynced = true;
        } catch (fsErr) {
            lastSyncError = fsErr;
            console.warn('Firestore Scan and Sync warning:', fsErr.message);
        }

        if (!mysqlSynced && !firestoreSynced) {
            throw lastSyncError || new Error('Database synchronization failed for both MySQL and Cloud Firestore.');
        }

        // Persist exact per-file transmission target module & record counts
        await saveFileTransmissionsBatch(perFileTransmissions);

        await logAuditEvent(req, {
            action: 'DATABASE_SYNC_SCAN',
            category: 'File Management',
            target: 'System_content_info',
            details: `Scanned spreadsheets: ${facultyToInsert.length} faculty, ${roomsToInsert.length} rooms, ${sectionsToInsert.length} sections, ${subjectsToInsert.length} subjects.`,
            status: 'success'
        });

        res.json({
            success: true,
            storage: mysqlSynced && firestoreSynced ? 'mysql+firestore' : (firestoreSynced ? 'firestore' : 'mysql'),
            transmissions: perFileTransmissions,
            summary: {
                rooms: roomsToInsert.length,
                faculty: facultyToInsert.length,
                sections: sectionsToInsert.length,
                subjects: subjectsToInsert.length,
                loads: 0
            }
        });
    } catch (err) {
        console.error('Scan and Sync error:', err);
        res.status(500).json({ error: err.message || 'Excel scanning failure' });
    }
});

// Global Security Error Handler (prevents stack trace leakage)
app.use((err, req, res, next) => {
    if (!err) return next();
    if (err.message && err.message.includes('CORS')) {
        return res.status(403).json({ error: 'Cross-origin request blocked by security policy.' });
    }
    console.error('Unhandled server error:', err.message);
    return res.status(err.status || 500).json({ error: err.status && err.status < 500 ? err.message : 'Internal server error' });
});

// Start Server if run directly
if (require.main === module) {
    const PORT = process.env.PORT || 5002;
    app.listen(PORT, () => {
        console.log(`PUP PQ Workload API server running on port ${PORT}`);
    });
}

module.exports = app;
