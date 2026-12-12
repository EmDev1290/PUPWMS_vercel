# PUP PQ-Scheduler — Security Operations & Incident Response Playbook (Phase 6)

**System:** Polytechnic University of the Philippines – Parañaque City Campus Workload & Scheduling Management System  
**Production Hosting:** Firebase Hosting (`pup-pq-scheduler-be242.web.app`) + Render Express API (`pupwms-vercel.onrender.com`) + Cloud Firestore (`pup-pq-scheduler-be242`)  
**Incident Commander:** Academic Head (`head_pq` / designated Academic Head administrator)  
**Compliance Alignment:** Data Privacy Act of 2012 (RA 10173 — NPC Circular 16-03 Personal Data Breach Management), NIST SP 800-61

---

## 1. Security Logging & Continuous Monitoring

### A. Structured Application Security Logs (Render)
Every authentication attempt, access-control denial, containment action, database backup/restore, and administrative modification emits:
1. A persistent, append-only record in Cloud Firestore `audit_logs` (viewable live inside **Account & System Settings -> Administrative Audit Trail** and **Security Operations & Incident Response**).
2. A structured JSON log line on Render stdout/stderr (`"type":"SECURITY_AUDIT"` with `severity`: `INFO`, `MEDIUM`, `HIGH`, `CRITICAL`) for Render Log Streams and alerting:
   - **Authentication & Brute-Force Events:** `LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGIN_LOCKED`, `LOGIN_SPRAY_BLOCKED`, `LOGIN_BLOCKED_DISABLED`, `LOGOUT`, `PASSWORD_RESET_FAILED`, `PASSWORD_RESET_BLOCKED`
   - **Access & Containment Events:** `ACCESS_DENIED_RBAC`, `SESSION_BLOCKED_DISABLED_ACCOUNT`, `SESSION_REVOKED_ACCESS_BLOCKED`, `ACCOUNT_DISABLED_CONTAINMENT`, `USER_SESSIONS_REVOKED`, `SCHEDULE_TAMPER_BLOCKED`, `FILE_UPLOAD_REJECTED`
   - **Academic Record & Database Events:** `LOAD_SAVED`, `LOAD_DELETED`, `FACULTY_SAVED`, `FACULTY_DELETED`, `FACULTY_STATUS_UPDATED`, `ROOM_SAVED`, `ROOM_DELETED`, `SUBJECT_ADDED`, `SUBJECT_UPDATED`, `SUBJECT_DELETED`, `CHANGE_REQUEST_APPROVED`, `DATABASE_BACKUP_EXPORTED`, `DATABASE_RESTORE_TESTED`, `DATABASE_RESTORED`

### B. Routine Monitoring Checklist
| Cadence | Platform | What to Check |
| :--- | :--- | :--- |
| **Daily / Before Scheduling** | **In-App Security Operations Console** | Check 24h Failed Logins, Lockouts/Denied KPI cards, Suspicious Activity alerts, and Open Incidents. |
| **Weekly** | **Render Dashboard -> Logs** | Filter for `"severity":"HIGH"`, `"severity":"CRITICAL"`, `HTTP 401/403/429`, and unexpected spikes in traffic or errors. |
| **Weekly** | **Firebase Console -> Firestore Usage & Rules** | Confirm zero unauthorized client read/write attempts against `firestore.rules`; verify weekly GitHub Actions backup succeeded. |
| **Monthly** | **Local / Admin CLI** | Run `node scripts/security-audit.js` and execute a safe restoration drill (`--test-restore` or In-App **Test Backup Restoration**). |

---

## 2. Incident Response Procedure (6-Step SOP)

### Step 1 — Detection & Triage (Target: Immediate)
Trigger an incident review whenever any of the following occurs:
- Repeated `LOGIN_FAILED`, `LOGIN_LOCKED`, or `LOGIN_SPRAY_BLOCKED` alerts
- Unexpected `ACCESS_DENIED_RBAC` or `SCHEDULE_TAMPER_BLOCKED` events
- Reports of unfamiliar changes to faculty profiles, rooms, curriculum subjects, or class schedules
- Suspicious `.xlsx`/`.ods` upload rejections (`FILE_UPLOAD_REJECTED`) or unauthorized account recovery attempts

Assign a severity level:
- **Critical:** Confirmed compromise of Academic Head account, mass tampering of schedules/faculty data, or confirmed exposure of RA 10173 personal data.
- **High:** Suspected compromise of Academic Aide account, brute-force/spray attack, or unauthorized schedule/faculty modification.
- **Medium:** Repeated failed logins, rejected policy violations, or isolated configuration issue.
- **Low:** False-positive alert or minor administrative policy reminder.

### Step 2 — Immediate Containment (Target: < 15 Minutes)
Open **Account & System Settings -> Security Operations & Incident Response -> Account Containment**:
1. **Disable Compromised Account:** Click **Disable Account** (`POST /api/users/:username/disable`). This immediately sets `disabled: true`, increments `token_version`, invalidates the live server cache, blocks all future logins, and kicks out any active stolen JWT session on its very next API request.
2. **Revoke Active Sessions:** For any potentially exposed account (including Head accounts after credential rotation), click **Revoke Sessions** (`POST /api/users/:username/revoke-sessions`) and rotate the password via **Change Credentials** or **Manage Forgot Password**.
3. **Freeze Schedules:** Click **Freeze Schedules Now** (`schedule_locked = true`) to block all non-Head schedule modifications while investigating.
4. **If Server/Credential Compromise is Suspected:** Rotate `JWT_SECRET` in Render Environment Variables (immediately invalidates all active tokens globally) and rotate the Firebase Service Account key in Google Cloud IAM.

### Step 3 — Investigation of Unauthorized Academic Modifications
1. Open **Security Operations & Incident Response -> Schedule & Faculty Changes** (or **Administrative Audit Trail -> Export CSV**).
2. Filter by the suspected account username, IP address, and incident time window.
3. Identify every affected `LOAD_SAVED`, `LOAD_DELETED`, `FACULTY_SAVED`, `FACULTY_DELETED`, `FACULTY_STATUS_UPDATED`, `ROOM_*`, or `SUBJECT_*` entry and record the affected professor names, sections, and time slots.
4. Cross-check **Render Application Logs** and **Firebase Console -> Cloud Firestore** activity during the same timestamp window to confirm no external access occurred.

### Step 4 — Eradication & Verified Backup Restoration
1. Remove any malicious uploaded files in **File Management** and verify all remaining accounts have strong passwords and valid Recovery IDs.
2. **If academic schedules, faculty, rooms, or subjects were corrupted or deleted:**
   - Open **Account & System Settings -> Database Backup & Recovery** (or use CLI `scripts/firestore-restore.js`).
   - Select the most recent clean pre-incident backup `.json` file (from GitHub Actions Artifacts or offline Academic Head archive).
   - Run **Test Backup Restoration (Safe Drill)** (`POST /api/database/verify-backup` or `node scripts/firestore-restore.js --test-restore <file>`) to confirm the SHA-256 checksum and compare collection document counts against live Firestore.
   - Type `RESTORE` and execute **Restore Database** (`POST /api/database/restore` or `node scripts/firestore-restore.js --restore <file> --confirm`). Core academic collections are restored while `users` and immutable `audit_logs` are preserved.
3. Verify affected faculty workloads, section timetables, and room schedules, then unlock schedules when safe.

### Step 5 — Documentation & Corrective Actions
1. Open **Security Operations & Incident Response -> Incident Register** (`POST /api/security/incidents`).
2. Record:
   - Incident Title, Severity, Category, and Affected Account / Records
   - Investigation summary & timeline
   - Containment actions taken (disabled accounts, revoked sessions, schedule freeze)
   - Corrective actions & backup restoration filename/SHA-256 reference
3. Update status from `Open` -> `Investigating` -> `Contained` -> `Resolved`, and click **Export CSV** for institutional filing.

### Step 6 — RA 10173 Data Privacy Breach Assessment (Mandatory if PII Affected)
If sensitive faculty personal information (PRC license numbers, compensation rates, personal emails, or account credentials) was confirmed exposed to unauthorized parties:
- Notify the **PUP Data Protection Officer (dpo@pup.edu.ph)** immediately.
- Under **NPC Circular 16-03 (Data Privacy Act of 2012)**, mandatory breach notification to the **National Privacy Commission (NPC)** and affected data subjects must be submitted within **72 hours** of knowledge of a reportable personal data breach.
