# PUP PQ-Scheduler — Business Continuity, Backup & Disaster Recovery Plan (Phase 7)

**System:** Polytechnic University of the Philippines – Parañaque City Campus Workload & Scheduling Management System  
**Production Components:** Firebase Hosting (`pup-pq-scheduler-be242.web.app`), Render Express Backend (`pupwms-vercel.onrender.com`), Cloud Firestore (`pup-pq-scheduler-be242`)  
**Plan Owner:** Academic Head (`head_pq`)  
**Review & Drill Cadence:** Monthly restore verification + Pre-Enrollment semester readiness drill

---

## 1. Recovery Objectives (RTO & RPO) & Restoration Priority Matrix

The following targets define the maximum acceptable downtime (**RTO**) and maximum acceptable data loss (**RPO**) for each functional tier, ordered strictly by **which system functions must be restored first**:

| Priority | Tier | System Function / Firestore Collections | RTO (Max Downtime) | RPO (Max Data Loss) | Recovery Dependency |
| :---: | :---: | :--- | :---: | :---: | :--- |
| **1** | **Tier 0** | **Authentication, RBAC & Firestore Security Rules** (`users`, `firestore.rules`, Render JWT auth) | **≤ 30 minutes** | **≤ 24 hours** | Must be verified first so confidential RA 10173 records are never exposed during recovery. |
| **2** | **Tier 1** | **Core Academic Master Data** (`faculty`, `rooms`, `programs` [subjects & sections], `school_years`) | **≤ 1 hour** | **≤ 24 hours** | Required before class workloads or timetables can be validated or loaded. |
| **3** | **Tier 1** | **Active Faculty Workloads, Section Timetables & Room Schedules** (`loads`, `settings`) | **≤ 2 hours** | **≤ 24 hours** | Core institutional scheduling continuity; falls back to Offline Continuity Kit if cloud outage > 30 min. |
| **4** | **Tier 2** | **Approval Queue & File Management** (`request_history`, `System_content_info/` master spreadsheets) | **≤ 4 hours** | **≤ 24 hours** | Supports Academic Aide change requests and bulk Excel synchronization. |
| **5** | **Tier 3** | **Email Dispatch Logs, Analytics & Incident Reports** (`emails`, `audit_logs`, `security_incidents`) | **≤ 24 hours** | **≤ 24 hours** | `audit_logs` are preserved intact during restores and archived in daily backups. |

---

## 2. Regular Backup Schedule & Separate Off-Site Storage (3-2-1 Strategy)

To maintain secure backup copies strictly separate from primary Cloud Firestore production data:

| Copy | Storage Location (Separate from Primary DB) | Frequency | Retention | Format & Integrity |
| :--- | :--- | :--- | :--- | :--- |
| **Primary Data** | Google Cloud Firestore (`pup-pq-scheduler-be242`) | Real-time | Live | Protected by zero-trust `firestore.rules` + Render RBAC API |
| **Off-Site Copy 1 (Automated Cloud)** | GitHub Actions Private Artifacts (`.github/workflows/firestore-backup.yml`) | **Daily at 02:00 AM PHT** (`0 18 * * *` UTC) | **30 days** | SHA-256 checksummed JSON + `PUP_PQ_Offline_Continuity_Kit_YYYYMMDD.xlsx` |
| **Off-Site Copy 2 (Institutional Offline Archive)** | Academic Head's encrypted campus drive / institutional OneDrive / offline USB (`--secondary-dir` or In-App **Backup Snapshot (.JSON)**) | **Weekly & before every enrollment/major change** | **2 Academic Years** | SHA-256 verified JSON (excludes user password hashes for least-privilege safety) + Offline Excel Kit |

### CLI Mirror Command (Local + Separate Drive Copy)
```powershell
node scripts/firestore-backup.js --keep 30 --secondary-dir "D:\PUP_Secure_Backups"
```

---

## 3. Temporary Spreadsheet-Based Scheduling Procedure (Cloud Outage Contingency)

If **Render** (`pupwms-vercel.onrender.com`) or **Firebase/Firestore** is unavailable for more than **30 minutes** during active enrollment or class scheduling:

### Activation & Offline Workflow
1. **Obtain the Latest Offline Continuity Kit (`.xlsx`):**
   - Use the most recent `PUP_PQ_Offline_Continuity_Kit_YYYYMMDD.xlsx` previously downloaded via **Account & System Settings -> Database Backup & Recovery -> Offline Continuity Kit (.XLSX)** or from the latest GitHub Actions daily artifact.
   - Alternatively, generate it offline anytime from any local backup JSON (zero internet required):
     ```powershell
     node scripts/export-offline-continuity-kit.js backups/<latest-backup>.json
     ```
2. **Designate One Master Copy:** The Academic Head appoints **one** authoritative workbook file (`MASTER_OFFLINE_SCHEDULE_<DATE>.xlsx`) to prevent conflicting edits across multiple laptops.
3. **Perform Offline Scheduling:**
   - Check `Faculty_Roster` to confirm the professor is **ACTIVE** and verify preferred times/subjects.
   - Check `Curriculum_Subjects` to confirm available **Lec / Lab** hours for the target program and year level.
   - Check `Rooms_Directory` for valid building/room names.
   - Enter or update rows in `Active_Schedules_Loads`, highlight every modified/added row in **yellow**, and add initials + timestamp in `Offline Edit Notes`.
   - Manually sort/filter `Active_Schedules_Loads` by `Day` to verify **zero overlapping time slots** for:
     - Same **Professor**
     - Same **Building + Room**
     - Same **Section**
4. **Post-Outage Reconciliation (Return to Normal Operations):**
   - Once Render and Firebase recover and pass health verification, the Academic Head locks schedules (`schedule_locked = true`), enters the yellow-highlighted offline changes into PUP PQ-Scheduler (which re-validates all server-side conflicts and Lec/Lab limits), exports a fresh post-reconciliation backup, and unlocks schedules.

---

## 4. Recovery Procedures for Accidental Deletion or Data Corruption

### Scenario A — Accidental Deletion of Specific Records (e.g., Deleted Schedules, Faculty, or Rooms)
1. **Freeze Schedules** immediately via **Security Operations & Incident Response -> Freeze Schedules Now** to prevent concurrent writes during recovery.
2. Open **Account & System Settings -> Database Backup & Recovery**.
3. Load the latest verified backup `.json` taken **prior** to the accidental deletion.
4. Click **Test Backup Restoration (Safe Drill)** to verify the SHA-256 checksum and inspect the live vs. backup document count diff table.
5. Under **3. Accidental Deletion & Disaster Recovery**, check **only the affected collection(s)** (for example, check only `loads` if schedules were accidentally wiped, leaving newer `faculty` or `programs` records untouched!).
6. Type `RESTORE` and click **Restore Selected** (or via CLI: `node scripts/firestore-restore.js --restore backups/<file>.json --collections loads --confirm`).
7. Verify recovered timetables/records, document the event in **Incident Register**, and unlock schedules.

### Scenario B — Full Database Corruption or Catastrophic Loss
1. Re-deploy `firestore.rules` first (`firebase deploy --only firestore:rules`) — **Tier 0**.
2. Restore core master data and workloads in priority order via CLI or In-App Recovery:
   ```powershell
   # 1. Verify integrity & live dry-run
   node scripts/firestore-restore.js --dry-run backups/<verified-backup>.json

   # 2. Restore Tier 1 academic collections (preserves audit_logs)
   node scripts/firestore-restore.js --restore backups/<verified-backup>.json --confirm
   ```
3. Verify login/RBAC, Faculty Profiles, Program Resources, Faculty Loading, Section Timetables, and Room Schedules.
4. Take a fresh verified post-recovery backup immediately.

---

## 5. Periodic Backup Restoration Testing Schedule

| Drill Type | Schedule | Executor | Method | Evidence Recorded |
| :--- | :--- | :--- | :--- | :--- |
| **Automated Weekly Drill** | Every Sunday 02:00 AM PHT | GitHub Actions (`firestore-backup.yml`) | `node scripts/firestore-restore.js --test-restore` | `audit_logs` (`DATABASE_RESTORE_TESTED`) + `settings/bcdr_status` |
| **Monthly Academic Head Drill** | 1st Monday of each month | Academic Head | In-App **Database Backup & Recovery -> Test Backup Restoration (Safe Drill)** | Green Readiness Report + `settings/bcdr_status` timestamp |
| **Pre-Enrollment Readiness Drill** | 1 week before 1st Sem, 2nd Sem & Summer | Academic Head & Aide | Full download of `.JSON` backup + `.XLSX` Offline Continuity Kit + Restore Drill | Archived in institutional off-site backup folder |

### Verification Sign-Off Checklist
- [ ] Latest backup age ≤ 24 hours (`RPO OK` badge green in **Database Backup & Recovery**)
- [ ] SHA-256 checksum verified with zero errors
- [ ] Isolated `_restore_verification` read-back test PASSED and cleaned up
- [ ] Off-site copy verified on separate storage outside Firebase
- [ ] Offline Spreadsheet Continuity Kit (`.xlsx`) opens cleanly in Excel/LibreOffice
