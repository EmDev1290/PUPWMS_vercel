const express = require('express');
const router = express.Router();
const apiController = require('../controllers/api.controller');
const verifyToken = require('../middleware/auth');
const requireAcademicHead = verifyToken.requireAcademicHead;

// Authentication is strictly required before accessing confidential faculty & scheduling data (RA 10173)
router.get('/initial-state', verifyToken, apiController.getInitialState);

router.post('/rooms', verifyToken, requireAcademicHead, apiController.createRoom);
router.delete('/rooms', verifyToken, requireAcademicHead, apiController.deleteRoom);

router.get('/school-years', verifyToken, apiController.getSchoolYears);
router.post('/school-years', verifyToken, requireAcademicHead, apiController.createSchoolYear);
router.delete('/school-years/:name', verifyToken, requireAcademicHead, apiController.deleteSchoolYear);
router.delete('/school-years', verifyToken, requireAcademicHead, apiController.deleteSchoolYear);

router.post('/faculty', verifyToken, requireAcademicHead, apiController.createFaculty);
router.patch('/faculty/:id/status', verifyToken, requireAcademicHead, apiController.updateFacultyStatus);
router.delete('/faculty/:id', verifyToken, requireAcademicHead, apiController.deleteFaculty);

// Phase 4: Prevent direct modification of workload records by non-Head users;
// Academic Aides must submit load_add / load_edit / load_delete via /api/request-history for Academic Head approval.
router.post('/loads', verifyToken, requireAcademicHead, apiController.createLoad);
router.delete('/loads/:id', verifyToken, requireAcademicHead, apiController.deleteLoad);

router.get('/request-history', verifyToken, apiController.getRequestHistory);
router.post('/request-history', verifyToken, apiController.createRequestHistory);
router.post('/request-history/:id/approve', verifyToken, requireAcademicHead, apiController.approveRequestHistory);
router.post('/request-history/:id/reject', verifyToken, requireAcademicHead, apiController.rejectRequestHistory);
router.patch('/request-history/:id/status', verifyToken, apiController.updateRequestHistoryStatus);

router.post('/programs', verifyToken, requireAcademicHead, apiController.createProgram);
router.patch('/programs/rename', verifyToken, requireAcademicHead, apiController.renameProgram);
router.post('/programs/curriculums', verifyToken, requireAcademicHead, apiController.createProgramCurriculum);
router.patch('/programs/active-curriculum', verifyToken, requireAcademicHead, apiController.setProgramActiveCurriculum);
router.delete('/programs/curriculums', verifyToken, requireAcademicHead, apiController.deleteProgramCurriculum);
router.post('/sections', verifyToken, requireAcademicHead, apiController.createSection);
router.delete('/sections', verifyToken, requireAcademicHead, apiController.deleteSection);
router.post('/subjects', verifyToken, requireAcademicHead, apiController.createSubject);
router.patch('/subjects', verifyToken, requireAcademicHead, apiController.updateSubject);
router.delete('/subjects', verifyToken, requireAcademicHead, apiController.deleteSubject);

router.get('/emails/config-status', verifyToken, apiController.getEmailConfigStatus);
router.get('/emails', verifyToken, requireAcademicHead, apiController.getEmails);
router.post('/emails', verifyToken, apiController.createEmail);
router.patch('/emails/:id/status', verifyToken, requireAcademicHead, apiController.updateEmailStatus);
router.delete('/emails/:id', verifyToken, requireAcademicHead, apiController.deleteEmail);

router.get('/users', verifyToken, requireAcademicHead, apiController.getUsers);
router.post('/users', verifyToken, requireAcademicHead, apiController.createUser);
router.patch('/users/me/credentials', verifyToken, apiController.updateMyCredentials);
router.post('/users/:username/disable', verifyToken, requireAcademicHead, apiController.disableUserAccount);
router.post('/users/:username/enable', verifyToken, requireAcademicHead, apiController.enableUserAccount);
router.post('/users/:username/revoke-sessions', verifyToken, requireAcademicHead, apiController.revokeUserSessions);
router.patch('/users/:username', verifyToken, requireAcademicHead, apiController.updateUser);
router.delete('/users/:username', verifyToken, requireAcademicHead, apiController.deleteUser);

router.get('/settings', verifyToken, apiController.getSettings);
router.patch('/settings', verifyToken, requireAcademicHead, apiController.updateSettings);

router.get('/forgot-password-requests', verifyToken, requireAcademicHead, apiController.getForgotPasswordRequests);
router.post('/forgot-password-requests/:id/approve', verifyToken, requireAcademicHead, apiController.approveForgotPasswordRequest);
router.post('/forgot-password-requests/:id/reject', verifyToken, requireAcademicHead, apiController.rejectForgotPasswordRequest);
router.delete('/forgot-password-requests/:id', verifyToken, requireAcademicHead, apiController.deleteForgotPasswordRequest);
router.post('/forgot-password-reset-user', verifyToken, requireAcademicHead, apiController.adminResetUserPassword);

// Administrative Audit Trail API
router.get('/audit-logs', verifyToken, requireAcademicHead, apiController.getAuditLogs);
router.post('/audit-logs/client', verifyToken, apiController.createClientAuditLog);

// Phase 5 & Phase 7: Database Backup, Restoration Testing, BCDR Status & Recovery API (Academic Head Only)
router.get('/database/bcdr-status', verifyToken, requireAcademicHead, apiController.getBcdrStatus);
router.get('/database/backup', verifyToken, requireAcademicHead, apiController.exportDatabaseBackup);
router.get('/database/offline-kit', verifyToken, requireAcademicHead, apiController.exportOfflineContinuityKit);
router.post('/database/verify-backup', verifyToken, requireAcademicHead, apiController.verifyDatabaseBackup);
router.post('/database/restore', verifyToken, requireAcademicHead, apiController.restoreDatabaseBackup);

// Phase 6: Security Operations & Incident Response API (Academic Head Only)
router.get('/security/overview', verifyToken, requireAcademicHead, apiController.getSecurityOperationsOverview);
router.get('/security/incidents', verifyToken, requireAcademicHead, apiController.getSecurityIncidents);
router.post('/security/incidents', verifyToken, requireAcademicHead, apiController.createSecurityIncident);
router.patch('/security/incidents/:id', verifyToken, requireAcademicHead, apiController.updateSecurityIncident);

module.exports = router;
