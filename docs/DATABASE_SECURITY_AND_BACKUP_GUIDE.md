# PUP PQ-Scheduler — Phase 5 Database Security & Backup Assessment Guide

**System:** Polytechnic University of the Philippines – Parañaque City Campus Workload & Scheduling Management System  
**Firebase Project:** `pup-pq-scheduler-be242`  
**Database Engine:** Google Cloud Firestore (Primary Cloud Persistence)  
**Compliance Baseline:** Data Privacy Act of 2012 (RA 10173), Principle of Least Privilege, OWASP ASVS

---

## 1. Cloud Firestore Security Rules (`firestore.rules`)

All client-side direct SDK access is unconditionally denied across every collection using explicit per-collection deny rules plus a default catch-all deny rule:

| Collection | Sensitivity | Direct Client Access | Authorized Access Path |
| :--- | :--- | :---: | :--- |
| `faculty` | Confidential (RA 10173 PII, PRC licenses, compensation rates) | **DENIED** | Render Express API (`verifyToken`; writes `requireAcademicHead`; PII masked for non-Head) |
| `rooms` | Institutional Infrastructure | **DENIED** | Render Express API (`verifyToken`; writes `requireAcademicHead`) |
| `programs` | Curriculum, Subjects (Lec/Lab), Sections | **DENIED** | Render Express API (`verifyToken`; writes `requireAcademicHead`) |
| `loads` | Faculty Workloads, Room & Section Schedules | **DENIED** | Render Express API (`verifyToken`; writes `requireAcademicHead`; Aide changes routed via approvals) |
| `school_years` | Academic Term Registry | **DENIED** | Render Express API (`verifyToken`; writes `requireAcademicHead`) |
| `users` | Account Credentials & bcrypt Hashes | **DENIED** | Render Express API (`auth.controller.js` & Head-only user management) |
| `password_reset_requests` | Account Recovery Requests | **DENIED** | Render Express API (Head-only review & approval) |
| `settings` | Signatories, Schedule Lock, Recovery Policy | **DENIED** | Render Express API (`verifyToken`; writes `requireAcademicHead`) |
| `request_history` | Academic Aide Approval Queue | **DENIED** | Render Express API (Aide sees own only; Head-only `/approve` & `/reject`) |
| `emails` | Schedule Notification Dispatch Logs | **DENIED** | Render Express API (`verifyToken`; management `requireAcademicHead`) |
| `audit_logs` | Immutable Administrative Accountability Trail | **DENIED** | Render Express API (Append-only server logging; Head-only viewer) |
| `_restore_verification` | Isolated Backup Restoration Drill Namespace | **DENIED** | Render Express API / CLI Admin SDK (Auto-cleaned after every drill) |

Deploy rules whenever updated:
```powershell
firebase deploy --only firestore:rules
```

---

## 2. Principle of Least Privilege — Firebase & GCP IAM Permissions

To minimize blast radius if a runtime credential were ever exposed, configure Google Cloud IAM strictly as follows:

1. **Dedicated Backend Service Account (Render Runtime & Scheduled Backups):**
   - Create a dedicated service account (e.g., `pup-scheduler-backend@pup-pq-scheduler-be242.iam.gserviceaccount.com`) rather than using the default `Editor` or `Owner` service account.
   - Assign **only** `roles/datastore.user` (**Cloud Datastore User** — grants Firestore document read/write without permission to delete the project, modify IAM policies, alter Firestore Security Rules, or create new billing resources).
   - Never assign `roles/owner`, `roles/editor`, or `roles/firebase.admin` to the runtime service account.
2. **Credential Hygiene & Rotation:**
   - Inject credentials exclusively via `FIREBASE_SERVICE_ACCOUNT_BASE64` (or `FIREBASE_SERVICE_ACCOUNT_JSON`) in Render Environment Variables and GitHub Actions Secrets.
   - Rotate the service account JSON key every 90–180 days and revoke older keys in **Google Cloud Console -> IAM & Admin -> Service Accounts -> Keys**.
   - Local key files (`serviceAccountKey.json`, `*firebase-adminsdk*.json`) and local database backups (`backups/`, `*.backup.json`) are explicitly excluded in `.gitignore` and `firebase.json`.
3. **Application-Layer Least Privilege:**
   - **Academic Head:** Full CRUD + approval/rejection + File Management + Audit Trail + Database Backup & Recovery.
   - **Academic Aide:** Read-only access to schedules and masked faculty rosters (PRC licenses & compensation rates stripped by `applyPrivacyMinimizationToFaculty`); all faculty, room, program, section, subject, and workload changes must be submitted as `Pending` approval requests with mandatory remarks.
   - **Browser-Downloaded Backups:** `GET /api/database/backup` intentionally omits the `users` collection so password hashes are never downloaded to user workstations.

---

## 3. Database Input & Scheduling Consistency Validation

All incoming writes to Firestore are validated server-side before saving (`controllers/api.controller.js` & `utils/security.js`):

- **Payload Sanitization:** `sanitizeRequestPayloads` strips `__proto__`, `constructor`, `prototype`, and null bytes (`\u0000`) from every `/api` request.
- **Document ID Sanitization:** `sanitizeDocId()` prevents Firestore path-injection (`/`, `..`, `#`, `?`) on rooms, faculty, programs, school years, and request records.
- **Faculty Records:** Validates required ID/name lengths, email syntax, non-negative numeric rates, and automatically removes Firestore loads when a professor is marked `Inactive`.
- **Subject Records:** Validates year level (`1st Year`–`5th Year`, `Bridging`), valid semester, non-negative Lec/Lab hours (`0–15` each, total `0.5–30`).
- **Workload / Schedule Records (`POST /api/loads`):**
  - Enforces allowed `loadType`, `component_type` (`Lec`, `Lab`, `Lec/Lab`), and `VALID_DAYS`.
  - Enforces campus operating hours (`06:00 AM` – `11:00 PM`) and verifies time-range duration matches assigned hours (`±5` min tolerance).
  - Verifies assigned professor is Active and referenced `building + room` exists in `rooms`.
  - Blocks professor, room, and section time-overlap conflicts (`HTTP 409`).
  - Enforces curriculum Lec/Lab subject hour limits directly against Firestore `programs` records.

---

## 4. Regular Firebase Database Backups

Three complementary backup mechanisms are configured:

1. **Automated Weekly Cloud Backup (`.github/workflows/firestore-backup.yml`):**
   - Runs every **Sunday at 18:00 UTC (Monday 02:00 AM PHT)** and on-demand via GitHub Actions `workflow_dispatch`.
   - Exports a SHA-256 checksummed JSON snapshot, immediately runs an isolated restoration test (`--test-restore`), and archives the backup artifact privately for 30 days.
   - **Setup Requirement:** Add `FIREBASE_SERVICE_ACCOUNT_BASE64` (base64-encoded least-privilege service account JSON) in **GitHub Repository -> Settings -> Secrets and variables -> Actions**.
2. **In-App Academic Head Backup (`Account & System Settings -> Database Backup & Recovery`):**
   - One-click **Download Verified Database Snapshot (.JSON)** (`GET /api/database/backup`), automatically logged as `DATABASE_BACKUP_EXPORTED` in `audit_logs`.
3. **Local / Administrator CLI Backup (`scripts/firestore-backup.js`):**
   ```powershell
   node scripts/firestore-backup.js --keep 14
   ```
   Stores timestamped backups in gitignored `backups/` with automatic 14-snapshot retention pruning.

---

## 5. Testing Database Restoration (Recovery Drills)

Regularly test recovery (recommended: **monthly and before every semester enrollment period**) using either the **In-App UI** or the **CLI**:

### Option A — In-App Academic Head Restoration Drill (Zero CLI Required)
1. Sign in as **Academic Head** -> open **Account & System Settings** -> **Database Backup & Recovery**.
2. Click **Download Verified Database Snapshot (.JSON)** (or select an archived backup file).
3. Select the `.json` file under **Verify Backup & Run Restoration Drill** and click **Test Backup Restoration (Safe Drill)**.
4. Confirm the green **RESTORATION DRILL PASSED** report showing:
   - Valid SHA-256 integrity checksum
   - Collection-by-collection document count comparison vs. live Firestore
   - Confirmed live Firestore write + read-back fidelity test inside `_restore_verification` (automatically cleaned up)
   - Immutable `DATABASE_RESTORE_TESTED` entry in **Administrative Audit Trail**.

### Option B — CLI Verification & Restoration Drill
```powershell
# 1. Offline SHA-256 & schema integrity check (no DB access)
node scripts/firestore-restore.js --verify backups/<backup-file>.json

# 2. Read-only live comparison (dry run)
node scripts/firestore-restore.js --dry-run backups/<backup-file>.json

# 3. Safe live isolated restoration drill (writes to _restore_verification, verifies read-back, auto-cleans)
node scripts/firestore-restore.js --test-restore backups/<backup-file>.json

# 4. Full disaster recovery (restores core academic collections; preserves audit_logs)
node scripts/firestore-restore.js --restore backups/<backup-file>.json --confirm
```
