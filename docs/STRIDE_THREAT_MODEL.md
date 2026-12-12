# PUP PQ-Scheduler — STRIDE Threat Model & Attack Surface Analysis (Phase 3)

**System:** Polytechnic University of the Philippines – Parañaque City Campus Workload & Scheduling Management System (`PUP PQ-Scheduler`)  
**Hosting & Data Architecture:**
- **Frontend (Static SPA):** Firebase Hosting (`https://pup-pq-scheduler-be242.web.app`)
- **Backend API:** Node.js / Express on Render (`https://pupwms-vercel.onrender.com`)
- **Primary Cloud Database:** Google Cloud Firestore (`pup-pq-scheduler-be242`) via Firebase Admin SDK
- **Compliance Standard:** Republic Act No. 10173 (Philippine Data Privacy Act of 2012)

---

## 1. System Trust Boundaries & Data Flow

```text
[User Browser]
    │  HTTPS (TLS 1.2+/1.3, HSTS)
    ▼
[Firebase Hosting] ── Static HTML/JS/CSS + Security Headers (firebase.json)
    │
    │  HTTPS + JWT Bearer Token + Strict CORS Origin Allowlist
    ▼
[Render Express API (server.js)]
    ├─ Layer 1: HTTPS Enforcement + Security Headers + Per-IP Rate Limiter
    ├─ Layer 2: JWT Authentication (middleware/auth.js)
    ├─ Layer 3: RBAC (Academic Head vs. Academic Aide) + Schedule Lock
    ├─ Layer 4: Input Validation, Magic-Byte File Validator, Conflict Checks
    ├─ Layer 5: RA 10173 PII Masking + Append-Only Audit Trail
    ▼
[Firebase Admin SDK (config/firestore.js)] ──► [Cloud Firestore]
                                                  └─ firestore.rules: allow read, write: if false
```

---

## 2. Attack Surface Inventory

| Entry Point / Component | Exposure | Auth / Role Required | Key Assets at Risk |
| :--- | :--- | :--- | :--- |
| `POST /api/login` | Public Internet | Rate-limited (5/account+IP progressive, 15/IP spray) | User accounts, JWT session tokens |
| `POST /api/forgot-password` | Public Internet | Recovery ID + 5-attempt lockout + Head policy toggles | Account takeover / password reset abuse |
| `GET /api/initial-state` | Authenticated API | `verifyToken` + RA 10173 masking for non-Head | Faculty PII/SPI (emails, PRC licenses, rates), schedules |
| `POST /api/loads`, `DELETE /api/loads/:id` | Authenticated API | `verifyToken` + Schedule Lock + server-side conflict & active checks | Class schedules, room & professor allocations |
| `/api/faculty`, `/api/rooms`, `/api/programs`, `/api/sections`, `/api/subjects`, `/api/school-years` | Admin API | `verifyToken` + `requireAcademicHead` | Institutional curriculum, faculty records, rooms |
| `/api/system-files`, `/api/upload-system-file`, `/api/delete-system-file`, `/api/download-system-file/:filename`, `/api/scan-system-files` | Admin API | `verifyToken` + `requireAcademicHead` + 25/min limiter + Magic-byte/VBA/SheetJS validation | Server filesystem, uploaded spreadsheets, bulk DB hydration |
| `/api/users`, `/api/settings`, `/api/forgot-password-requests`, `/api/audit-logs` | Admin API | `verifyToken` + `requireAcademicHead` + strict field allowlists | System accounts, signatories, recovery policies, audit logs |
| `PATCH /api/request-history/:id/status` | Authenticated API | `verifyToken` + Head-only Approve/Reject + Aide own-request Cancel only | Approval workflow integrity |
| Cloud Firestore Client SDK Endpoint | Public Internet | **Blocked (`allow read, write: if false`)** | Entire database |
| Legacy `Backend/api/faculty_analytics.php` | Local repo only (not deployed on Render/Firebase) | Unauthenticated legacy file | Do NOT deploy on PHP/Apache servers; retire or remove before local XAMPP hosting |

---

## 3. STRIDE Threat Modeling Matrix

| STRIDE Category | Specific Threat / Attack Scenario | Target Asset | Severity | Implemented Countermeasures | Code Reference |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **S – Spoofing** | Brute-force password guessing or credential stuffing against `head_pq` / `aide_pq` | User Accounts | **High** | `bcryptjs` (10 rounds); progressive per-`username::IP` lockout (5 tries → 2m → 5m → 15m); global per-IP password-spray lockout (15 tries → 10m); strong password complexity policy on creation/reset; audit logging (`LOGIN_FAILED`, `LOGIN_LOCKED`, `LOGIN_SPRAY_BLOCKED`). | [utils/security.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/utils/security.js), [controllers/auth.controller.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/controllers/auth.controller.js) |
| **S – Spoofing** | Account takeover via Forgot Password endpoint | User Accounts | **High** | Username + unique random Recovery ID (`PUP-XXXXXX`); 5-attempt / 5-minute lockout; Academic Head toggles to disable self-service or require Head approval before applying new passwords. | [controllers/auth.controller.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/controllers/auth.controller.js), [controllers/api.controller.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/controllers/api.controller.js) |
| **S – Spoofing** | Forged or expired JWT session tokens | All APIs | **High** | 8-hour signed JWT verified via `verifyToken`; client-side expiry check + immediate redirect on `401`; 15-minute inactivity auto-logout; `JWT_SECRET` set via Render env vars. | [middleware/auth.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/middleware/auth.js), [JS/app.common.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/JS/app.common.js) |
| **T – Tampering** | Unauthorized schedule modification, double-booking, or deletion by Academic Aide or direct API call | `loads` Collection | **High** | **Schedule Lock** toggle controlled by Academic Head (`schedule_locked`) blocking non-Head `POST/DELETE /api/loads` (`403` + `SCHEDULE_TAMPER_BLOCKED`); server-side active-faculty check & professor/room/section time-overlap conflict enforcement (`409`); pre-deletion snapshot logged to Audit Trail. | [controllers/api.controller.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/controllers/api.controller.js), [JS/app.common.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/JS/app.common.js) |
| **T – Tampering** | Malicious file upload (executable/script renamed to `.xlsx`, macro-enabled VBA payload, path traversal filename, or oversized archive) | Server Disk & DB | **High** | Multer `.xlsx`/`.ods` allowlist & 15 MB cap; sanitized `path.basename` filename; post-upload **PKZIP magic-byte (`50 4B 03 04`) check**, **VBA macro (`vbaProject.bin`) rejection**, SheetJS structural workbook validation (1–100 sheets), automatic disk deletion on failure, and `FILE_UPLOAD_REJECTED` audit logging. | [server.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/server.js) |
| **T – Tampering** | Mass-assignment / arbitrary property injection into `settings`, `users`, or Firestore document paths | `settings`, `users`, Firestore | **Medium** | Explicit allowlists (`ALLOWED_SETTINGS_KEYS`, `ALLOWED_ROLES`), username/email regex validation, and `sanitizeDocId()` stripping `..`, `/`, and `\\`. | [controllers/api.controller.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/controllers/api.controller.js), [config/firestore.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/config/firestore.js) |
| **R – Repudiation** | Admin or Aide denies modifying faculty records, deleting schedules, resetting passwords, or exporting PII | Institutional Accountability | **High** | Centralized, append-only `audit_logs` collection capturing timestamp, actor username/name/role, action, category, target, details, IP address, and status across all auth, CRUD, file, email, export, and security-denial events; viewable & exportable as CSV by Academic Head. | [utils/security.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/utils/security.js), [controllers/api.controller.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/controllers/api.controller.js) |
| **I – Information Disclosure** | Unauthenticated access to faculty PII/SPI (emails, PRC license numbers, compensation rates) or direct Firestore reads | Faculty & Schedule Data | **Critical** | `verifyToken` required on `GET /api/initial-state`, `GET /api/school-years`, and all File Management routes; immediate frontend auth guard; `firestore.rules` set to `allow read, write: if false`; RA 10173 PII masking for non-Head roles; zero persistent `localStorage` PII + full cache wipe on logout; HTTPS + HSTS + `Cache-Control: no-store`. | [routes/api.routes.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/routes/api.routes.js), [firestore.rules](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/firestore.rules), [server.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/server.js) |
| **I – Information Disclosure** | Credential leakage via Git repository or client-side exposure | SMTP / Firebase / JWT Secrets | **Critical** | Hardcoded Gmail App Password removed; `.gitignore` and `firebase.json` exclude `.env*`, `serviceAccountKey.json`, `*firebase-adminsdk*.json`, `*.key`, `*.pem`; secrets supplied solely via Render environment variables (`.env.example` template provided). | [controllers/api.controller.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/controllers/api.controller.js), [.gitignore](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/.gitignore), [.env.example](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/.env.example) |
| **D – Denial of Service** | API flooding, repeated spreadsheet scan abuse, or huge payload uploads | Render Express Server | **Medium** | Global per-IP API rate limiter (180 req/min); heavy file/scan endpoint rate limiter (25 req/min); 2 MB JSON body cap; 15 MB single-file upload limit; 100-sheet cap. | [server.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/server.js) |
| **E – Elevation of Privilege** | Academic Aide approving their own change requests, cancelling another Aide's request, accessing File Management APIs, or creating Admin accounts | Admin Operations | **Critical** | Backend `requireAcademicHead` on all admin endpoints (including File Management & School Years); strict ownership + Head-only checks on `GET/PATCH /api/request-history`; strict `ALLOWED_ROLES` enum; self-demotion/self-deletion blocked; strict CORS allowlist prevents cross-origin CSRF/abuse. | [middleware/auth.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/middleware/auth.js), [routes/api.routes.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/routes/api.routes.js), [controllers/api.controller.js](file:///c:/Users/nhico/Downloads/Pupwms2_Casptone_updating/controllers/api.controller.js) |

---

## 4. Recurring Vulnerability & Configuration Review Procedure

Run the automated security audit script before every release and at least once per semester:

```powershell
node scripts/security-audit.js
npm audit --omit=dev
```

### Periodic Manual Checklist (Semester Start & Pre-Deployment)
1. **Firebase Rules:** Confirm `firebase deploy --only firestore:rules` matches `allow read, write: if false;` in Firebase Console.
2. **Render Secrets:** Verify `JWT_SECRET`, `FIREBASE_SERVICE_ACCOUNT_JSON`, and `BREVO_API_KEY` (or rotated `SMTP_PASS`) are set and rotated periodically.
3. **User Accounts & Recovery IDs:** Review **Account Settings → User Management** and **Manage Forgot Password** to remove inactive accounts and ensure no account still uses default `'TEMP-001'`.
4. **Audit Trail Review:** Inspect **Account Settings → Administrative Audit Trail** (`Security` and `Authentication` filters) for `LOGIN_LOCKED`, `LOGIN_SPRAY_BLOCKED`, `ACCESS_DENIED_RBAC`, `SCHEDULE_TAMPER_BLOCKED`, or `FILE_UPLOAD_REJECTED` alerts.
5. **Schedule Lock:** Enable **Lock Schedules for Academic Aides** once semester schedules are finalized.
6. **Legacy Files:** Keep `Backend/api/faculty_analytics.php` out of production web roots (or remove it once local PHP testing is no longer needed).
