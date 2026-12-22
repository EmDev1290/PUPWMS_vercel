// Dedicated Email Workload & Section Timetable Modal Module
// Kept separate from app.common.js to stay lightweight and easy to maintain.

function renderEmailServerStatusNotice(containerId) {
    const el = document.getElementById(containerId);
    if (!el || typeof apiFetch !== 'function') return;
    apiFetch('/api/emails/config-status')
        .then(info => {
            const target = document.getElementById(containerId);
            if (!target || !info) return;
            if (info.configured && !info.warning) {
                target.className = 'p-2.5 rounded-xl border border-emerald-200 bg-emerald-50 text-[11px] text-emerald-900 flex items-center gap-2';
                target.innerHTML = `<i data-lucide="check-circle-2" class="w-4 h-4 text-emerald-600 flex-shrink-0"></i><span><strong>Direct Server Email Ready</strong> (${escapeHtml(String(info.provider || '').toUpperCase())}${info.senderEmail ? ` &middot; ${escapeHtml(info.senderEmail)}` : ''})</span>`;
            } else {
                target.className = 'p-2.5 rounded-xl border border-amber-200 bg-amber-50 text-[11px] text-amber-900 flex items-start gap-2';
                target.innerHTML = `<i data-lucide="alert-triangle" class="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5"></i><span>${escapeHtml(info.warning || 'Direct server email is not configured. Use the 1-Click PUP Outlook / Gmail buttons below.')}</span>`;
            }
            target.classList.remove('hidden');
            if (typeof lucide !== 'undefined') lucide.createIcons();
        })
        .catch(() => { });
}
window.renderEmailServerStatusNotice = renderEmailServerStatusNotice;

function openEmailWorkloadModal() {
    const profName = document.getElementById('view-faculty-select')?.value;
    if (!profName) {
        return showBanner('Please select a professor first.', 'error');
    }
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || 'Academic Year';
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const semesterLabel = semester === '1' ? '1st Semester' : semester === '2' ? '2nd Semester' : semester === '3' ? 'Summer Term' : 'All Semesters';
    const programFilter = document.getElementById('workload-program-filter')?.value || 'All';
    const loads = (State.db.loads || []).filter(l =>
        l.prof === profName &&
        l.sy === sy &&
        (programFilter === 'All' || l.program === programFilter) &&
        matchesSemester(l, semester)
    );

    if (!loads.length) {
        return showBanner(`No workload records found for ${profName} in this term.`, 'error');
    }

    const faculty = facultyRegistry.find(f => f.name === profName);
    const facultyEmail = faculty?.email || '';
    const totalUnits = loads.reduce((sum, l) => sum + (Number(l.units) || 0), 0);

    loads.sort((a, b) => {
        const dayOrder = Days.indexOf(a.day) - Days.indexOf(b.day);
        if (dayOrder !== 0) return dayOrder;
        return parseTimeStr(String(a.time || '').split(' - ')[0]) - parseTimeStr(String(b.time || '').split(' - ')[0]);
    });

    const subjectRowsHtml = loads.map(l => `
        <tr class="border-b border-slate-100 text-xs hover:bg-slate-50">
            <td class="p-2 font-medium text-slate-800">${escapeHtml(l.sub)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.sec)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(formatBuildingRoom(l))}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.component_type || 'Lec')}</td>
            <td class="p-2 font-bold text-slate-800">${Number(l.units) || 0}u</td>
        </tr>
    `).join('');

    const defaultSubject = `[PUP-PQ] Official Teaching Workload - ${profName} (AY ${sy}, ${semesterLabel})`;

    const buildPlainTextBody = (customNotes = '') => {
        const scheduleLines = loads.map((l, i) =>
            `  ${i + 1}. ${l.sub}\n     Section: ${l.sec} | Schedule: ${l.day} ${l.time}\n     Room: ${formatBuildingRoom(l)} | Type: ${l.component_type || 'Lec'} | Units: ${Number(l.units) || 0}u`
        ).join('\n\n');

        return `Dear Prof. ${profName},

Here is your official teaching workload schedule for AY ${sy}, ${semesterLabel}:

=======================================================
TEACHING WORKLOAD ASSIGNMENT
=======================================================
Faculty: ${profName}
Academic Term: AY ${sy}, ${semesterLabel}
Total Classes: ${loads.length}
Total Cumulative Units: ${totalUnits} Units
=======================================================

CLASS SCHEDULE:
${scheduleLines}

=======================================================
Total Units: ${totalUnits} Units
=======================================================
${customNotes ? `\nAdditional Notes:\n${customNotes}\n` : ''}
Please review your schedule. If you have any inquiries or adjustments, please coordinate with the Academic Head office.

Warm regards,
Academic Administration
Polytechnic University of the Philippines - Parañaque City Campus`;
    };

    const buildHtmlBody = (customNotes = '') => `
        <div style="font-family: Arial, sans-serif; color: #333; max-width: 650px; line-height: 1.5; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #7f0000; color: #ffffff; padding: 18px 24px;">
                <h2 style="margin: 0; font-size: 18px; font-weight: bold; letter-spacing: 0.5px;">Polytechnic University of the Philippines</h2>
                <p style="margin: 4px 0 0 0; font-size: 13px; opacity: 0.9;">Parañaque City Campus &bull; Official Teaching Workload Assignment</p>
            </div>
            <div style="padding: 24px;">
                <p style="margin-top: 0;">Dear <strong>${escapeHtml(profName)}</strong>,</p>
                <p>Below is your official teaching workload assignment for <strong>AY ${escapeHtml(sy)}, ${escapeHtml(semesterLabel)}</strong>:</p>
                <table style="width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 12px;">
                    <thead>
                        <tr style="background-color: #f1f5f9; text-align: left; color: #475569;">
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Subject</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Section</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Day & Time</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Room</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Type</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center;">Units</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${loads.map(l => `
                            <tr>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: 600; color: #1e293b;">${escapeHtml(l.sub)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.sec)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(formatBuildingRoom(l))}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.component_type || 'Lec')}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: bold; color: #1e293b;">${Number(l.units) || 0}</td>
                            </tr>
                        `).join('')}
                        <tr style="background-color: #f8fafc; font-weight: bold;">
                            <td colspan="5" style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: right; color: #1e293b;">Total Cumulative Units:</td>
                            <td style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center; color: #7f0000; font-size: 13px;">${totalUnits} Units</td>
                        </tr>
                    </tbody>
                </table>
                ${customNotes ? `
                    <div style="background-color: #fef2f2; border-left: 4px solid #7f0000; padding: 12px 14px; margin: 18px 0; font-size: 13px; color: #991b1b; border-radius: 4px;">
                        <strong>Important Note:</strong> ${escapeHtml(customNotes)}
                    </div>
                ` : ''}
                <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin-top: 24px;">
                    Please review your schedule and confirm your availability. If adjustments are needed, kindly contact the Academic Head office.<br/><br/>
                    <em>Polytechnic University of the Philippines &bull; Parañaque City Campus</em>
                </p>
            </div>
        </div>
    `;

    window.dispatchWorkload1Click = (service) => {
        const recipientEmail = document.getElementById('email-workload-recipient')?.value.trim();
        const subject = document.getElementById('email-workload-subject')?.value.trim();
        const notes = document.getElementById('email-workload-notes')?.value.trim() || '';

        if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
            return showBanner('Please provide a valid recipient email address.', 'error');
        }
        if (!subject) {
            return showBanner('Please provide an email subject line.', 'error');
        }

        if (faculty && faculty.email !== recipientEmail) {
            faculty.email = recipientEmail;
            if (typeof updateFacultyAPI === 'function') {
                updateFacultyAPI(faculty).catch(() => { });
            }
        }

        const plainBody = buildPlainTextBody(notes);
        const htmlBody = buildHtmlBody(notes);

        let openedWindow = true;
        if (service === 'outlook') {
            const outlookUrl = `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(recipientEmail)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            openedWindow = Boolean(window.open(outlookUrl, '_blank', 'noopener,noreferrer'));
        } else if (service === 'gmail') {
            const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipientEmail)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            openedWindow = Boolean(window.open(gmailUrl, '_blank', 'noopener,noreferrer'));
        } else if (service === 'mailto') {
            const mailtoUrl = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            const mailLink = document.createElement('a');
            mailLink.href = mailtoUrl;
            mailLink.click();
        }

        apiFetch('/api/emails', {
            method: 'POST',
            body: JSON.stringify({
                recipient: recipientEmail,
                recipient_email: recipientEmail,
                recipient_name: profName,
                subject: subject,
                body: htmlBody,
                status: 'sent',
                logOnly: true,
                channel: service
            })
        }).then(emailRes => {
            if (typeof recordEmailDispatched === 'function') {
                recordEmailDispatched(emailRes?.email || {
                    id: emailRes?.id || Date.now(),
                    recipient: recipientEmail,
                    recipient_email: recipientEmail,
                    recipient_name: profName,
                    subject: subject,
                    body: htmlBody,
                    status: 'sent',
                    created_at: new Date().toISOString()
                });
            }
        }).catch(e => {
            console.warn('Logging dispatch to backend returned:', e);
        });

        closeModal();
        if (!openedWindow) {
            showBanner('Browser blocked the pop-up window. Please allow pop-ups for this site and click again.', 'error', 6000);
        } else if (service === 'outlook') {
            showBanner('Opened 1-Click PUP Outlook Webmail & logged to Manage Emails!', 'success');
        } else if (service === 'gmail') {
            showBanner('Opened 1-Click Gmail & logged to Manage Emails!', 'success');
        } else {
            showBanner('Opened default mail client & logged to Manage Emails!', 'info');
        }
    };

    window.setEmailDomainShortcut = (domain) => {
        const input = document.getElementById('email-workload-recipient');
        if (!input) return;
        let val = input.value.trim();
        if (!val) {
            const cleanName = profName.toLowerCase().replace(/[^a-z0-9]/g, '.').replace(/\.+/g, '.').replace(/^\.|\.$/g, '');
            input.value = `${cleanName}@${domain}`;
        } else if (val.includes('@')) {
            input.value = `${val.split('@')[0]}@${domain}`;
        } else {
            input.value = `${val}@${domain}`;
        }
        input.focus();
    };

    openModal({
        title: 'Email Workload Assignment',
        submitLabel: 'Send via System (Direct Email)',
        body: `
            <div class="space-y-4">
                <div id="workload-email-server-status" class="hidden"></div>
                <div class="p-3 bg-blue-50 border border-blue-200 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div class="flex items-start gap-2.5">
                        <div class="text-blue-600 mt-0.5"><i data-lucide="mail" class="w-5 h-5"></i></div>
                        <div class="text-xs text-blue-900 leading-relaxed">
                            Send official teaching workload schedule to <strong>${escapeHtml(profName)}</strong>. Every dispatch is permanently logged under <strong>Academic Head &gt; Manage Emails</strong>.
                        </div>
                    </div>
                    <button type="button" onclick="closeModal(); setTimeout(openEmailAllFacultyWorkloadsModal, 150);" class="flex-shrink-0 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-sm">
                        <i data-lucide="send" class="w-3.5 h-3.5"></i>
                        <span>Email All Faculty</span>
                    </button>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Faculty Name</label>
                        <input type="text" id="email-workload-faculty" value="${escapeHtml(profName)}" readonly class="w-full rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 outline-none" />
                    </div>
                    <div>
                        <div class="flex items-center justify-between mb-1">
                            <label class="text-xs font-bold text-slate-600 uppercase">Recipient Email <span class="text-red-500">*</span></label>
                            <div class="flex items-center gap-1">
                                <button type="button" onclick="setEmailDomainShortcut('pup.edu.ph')" class="text-[10px] bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold px-1.5 py-0.5 rounded border border-amber-200">@pup.edu.ph</button>
                                <button type="button" onclick="setEmailDomainShortcut('gmail.com')" class="text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-1.5 py-0.5 rounded border border-slate-300">@gmail.com</button>
                            </div>
                        </div>
                        <input type="email" id="email-workload-recipient" value="${escapeHtml(facultyEmail)}" placeholder="e.g. professor@pup.edu.ph" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" required />
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Subject</label>
                    <input type="text" id="email-workload-subject" value="${escapeHtml(defaultSubject)}" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" />
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Workload Schedule Preview (${loads.length} classes &middot; ${totalUnits} units)</label>
                    <div class="border border-slate-200 rounded-xl overflow-hidden max-h-40 overflow-y-auto">
                        <table class="w-full text-left">
                            <thead class="bg-slate-100 text-[10px] uppercase font-bold text-slate-500 border-b border-slate-200">
                                <tr>
                                    <th class="p-2">Subject</th>
                                    <th class="p-2">Section</th>
                                    <th class="p-2">Schedule</th>
                                    <th class="p-2">Room</th>
                                    <th class="p-2">Type</th>
                                    <th class="p-2">Units</th>
                                </tr>
                            </thead>
                            <tbody>${subjectRowsHtml}</tbody>
                        </table>
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Additional Notes / Instructions (Optional)</label>
                    <textarea id="email-workload-notes" rows="2" placeholder="e.g. Please confirm receipt of your official workload assignment before classes start." class="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-[#7f0000]"></textarea>
                </div>

                <div class="p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5">
                        <div class="p-2 bg-amber-100 text-amber-800 rounded-xl">
                            <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
                        </div>
                        <div>
                            <div class="text-xs font-bold text-amber-950">Attach Official Excel Workload (.xlsx)</div>
                            <div class="text-[11px] text-amber-800">Faculty will receive the official spreadsheet file to download directly from the email.</div>
                        </div>
                    </div>
                    <button type="button" onclick="exportFacultyWorkload('${escapeHtml(profName)}')" class="px-3 py-1.5 bg-white border border-amber-300 text-amber-900 rounded-xl text-xs font-bold hover:bg-amber-100 shadow-sm transition flex items-center gap-1.5 flex-shrink-0">
                        <i data-lucide="download" class="w-3.5 h-3.5"></i>
                        <span>Download Now</span>
                    </button>
                </div>

                <div class="border-t border-slate-200 pt-3">
                    <label class="block text-xs font-bold text-slate-700 uppercase mb-2 flex items-center gap-1.5">
                        <i data-lucide="zap" class="w-4 h-4 text-amber-500"></i>
                        1-Click Instant Dispatch (Pre-filled &amp; Logged)
                    </label>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button type="button" onclick="dispatchWorkload1Click('outlook')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#0078d4] hover:bg-[#0060aa] text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95">
                            <i data-lucide="mail" class="w-4 h-4"></i>
                            <span>PUP Outlook Web</span>
                        </button>
                        <button type="button" onclick="dispatchWorkload1Click('gmail')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#ea4335] hover:bg-[#d93025] text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95">
                            <i data-lucide="send" class="w-4 h-4"></i>
                            <span>Gmail Web</span>
                        </button>
                        <button type="button" onclick="dispatchWorkload1Click('mailto')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95">
                            <i data-lucide="external-link" class="w-4 h-4"></i>
                            <span>Mail App</span>
                        </button>
                    </div>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const recipientEmail = document.getElementById('email-workload-recipient')?.value.trim();
            const subject = document.getElementById('email-workload-subject')?.value.trim();
            const notes = document.getElementById('email-workload-notes')?.value.trim() || '';

            if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
                return showBanner('Please provide a valid recipient email address.', 'error');
            }
            if (!subject) {
                return showBanner('Please provide an email subject line.', 'error');
            }

            if (faculty && faculty.email !== recipientEmail) {
                faculty.email = recipientEmail;
                if (typeof updateFacultyAPI === 'function') {
                    updateFacultyAPI(faculty).catch(() => { });
                }
            }

            const bodyHtml = buildHtmlBody(notes);
            const attachments = [];
            const sanitizedProf = profName.replace(/[^a-zA-Z0-9_-]/g, '_');
            const sanitizedTerm = `${sy}_${semesterLabel}`.replace(/[^a-zA-Z0-9_-]/g, '_');
            const attachmentFilename = `Faculty_Workload_${sanitizedProf}_${sanitizedTerm}.xlsx`;

            const submitBtn = document.getElementById('global-modal-submit');
            const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = `<span class="inline-flex items-center gap-1.5"><svg class="animate-spin h-3.5 w-3.5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path></svg><span>Sending Email...</span></span>`;
            }

            try {
                if (typeof window.buildFacultyWorkloadWorkbookBuffer === 'function') {
                    const b64Data = await window.buildFacultyWorkloadWorkbookBuffer(profName);
                    if (b64Data) {
                        attachments.push({
                            filename: attachmentFilename,
                            content: b64Data,
                            encoding: 'base64',
                            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                        });
                    }
                }
            } catch (excelJsErr) {
                console.warn('Could not generate ExcelJS formatted attachment:', excelJsErr);
            }

            try {
                const res = await apiFetch('/api/emails', {
                    method: 'POST',
                    body: JSON.stringify({
                        recipient: recipientEmail,
                        recipient_email: recipientEmail,
                        recipient_name: profName,
                        subject: subject,
                        body: bodyHtml,
                        status: 'sent',
                        attachments
                    })
                });
                if (typeof recordEmailDispatched === 'function') {
                    recordEmailDispatched(res?.email || {
                        id: res?.id || Date.now(),
                        recipient: recipientEmail,
                        recipient_email: recipientEmail,
                        recipient_name: profName,
                        subject: subject,
                        body: bodyHtml,
                        status: res?.delivery?.delivered ? 'sent' : 'logged',
                        created_at: new Date().toISOString()
                    });
                }
                if (res?.delivery?.delivered) {
                    closeModal();
                    const via = res?.delivery?.provider ? ` via ${res.delivery.provider.toUpperCase()}` : '';
                    showBanner(`Workload assignment & official Excel schedule delivered to ${recipientEmail}${via}!`, 'success');
                } else {
                    if (submitBtn) {
                        submitBtn.disabled = false;
                        submitBtn.innerHTML = originalBtnHtml;
                    }
                    const errorMsg = res?.delivery?.error || 'System email provider could not deliver this message.';
                    showBanner(`Email was NOT sent directly: ${errorMsg}`, 'error', 8000);
                }
            } catch (err) {
                console.error('Failed to dispatch workload email:', err);
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = originalBtnHtml;
                }
                showBanner(`Could not complete email dispatch: ${err.message || 'Server error'}. Try the 1-Click PUP Outlook or Gmail buttons.`, 'error', 7000);
            }
        }
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
    renderEmailServerStatusNotice('workload-email-server-status');
}
window.openEmailWorkloadModal = openEmailWorkloadModal;

function openEmailAllFacultyWorkloadsModal() {
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || 'Academic Year';
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const semesterLabel = semester === '1' ? '1st Semester' : semester === '2' ? '2nd Semester' : semester === '3' ? 'Summer Term' : 'All Semesters';
    const programFilter = document.getElementById('workload-program-filter')?.value || 'All';

    const allFaculty = facultyRegistry.filter(f => {
        if (!f.name) return false;
        if (programFilter !== 'All') {
            if (typeof matchesProgram === 'function') return matchesProgram(f.program, programFilter);
            if (f.program) {
                return f.program.split(',').map(p => p.trim().toLowerCase()).includes(programFilter.toLowerCase());
            }
            return false;
        }
        return true;
    });

    if (allFaculty.length === 0) {
        return openModal({
            title: 'Batch Email Faculty Workloads',
            submitLabel: null,
            cancelLabel: 'Close',
            body: `<div class="space-y-4 p-4 text-center"><h3 class="text-sm font-bold text-slate-800">No Faculty Members Found</h3><p class="text-xs text-slate-500">No faculty members match program: <strong>${escapeHtml(programFilter)}</strong>.</p></div>`
        });
    }

    const isEmailValid = (email) => Boolean(email && String(email).trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim()));

    const facultyList = allFaculty.map(f => {
        const loads = (State.db.loads || []).filter(l =>
            l.prof === f.name &&
            l.sy === sy &&
            (programFilter === 'All' || l.program === programFilter) &&
            matchesSemester(l, semester)
        );
        const totalUnits = loads.reduce((sum, l) => sum + (Number(l.units) || 0), 0);
        return {
            id: f.id,
            name: f.name,
            email: String(f.email || '').trim(),
            hasEmail: isEmailValid(f.email),
            program: f.program || 'General Education',
            designation: f.baseDesignation || 'Instructor',
            employmentType: f.employmentType || 'Regular',
            loads,
            totalUnits
        };
    });

    facultyList.sort((a, b) => {
        if (a.hasEmail !== b.hasEmail) return b.hasEmail ? 1 : -1;
        if ((a.loads.length > 0) !== (b.loads.length > 0)) return b.loads.length - a.loads.length;
        return a.name.localeCompare(b.name);
    });

    const defaultSubjectTemplate = `[PUP-PQ] Official Teaching Workload Assignment - AY ${sy}, ${semesterLabel}`;

    const facultyRowsHtml = facultyList.map(item => `
        <tr class="border-b border-slate-100 text-xs hover:bg-slate-50 transition" id="batch-row-${escapeHtml(item.id)}">
            <td class="p-3 text-center">
                ${item.hasEmail ? `
                    <input type="checkbox" class="batch-faculty-checkbox rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer" data-id="${escapeHtml(item.id)}" ${item.loads.length > 0 ? 'checked' : ''} onchange="updateBatchSelectedCount()" />
                ` : `
                    <input type="checkbox" class="batch-faculty-checkbox rounded border-slate-200 bg-slate-100 text-slate-300 w-4 h-4 cursor-not-allowed opacity-35" data-id="${escapeHtml(item.id)}" disabled onchange="updateBatchSelectedCount()" />
                `}
            </td>
            <td class="p-3">
                <div class="font-bold text-slate-900">${escapeHtml(item.name)}</div>
                <div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(item.designation)} &bull; ${escapeHtml(item.employmentType)}</div>
            </td>
            <td class="p-3" id="batch-email-cell-${escapeHtml(item.id)}">
                ${item.hasEmail ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 font-mono">${escapeHtml(item.email)}</span>` : `
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">No Email</span>
                        <button type="button" onclick="promptInlineSetFacultyEmail('${escapeHtml(item.id)}')" class="text-[10px] font-bold text-blue-600 hover:underline">+ Add Email</button>
                    </div>
                `}
            </td>
            <td class="p-3">${item.loads.length > 0 ? `<span class="font-semibold text-slate-800">${item.loads.length} classes <span class="text-slate-400 font-normal">(${item.totalUnits}u)</span></span>` : `<span class="text-slate-400 italic">0 classes</span>`}</td>
            <td class="p-3 text-right" id="batch-status-${escapeHtml(item.id)}">
                ${item.hasEmail ? `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-emerald-100 text-emerald-700">Ready</span>` : `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-slate-100 text-slate-400">Unselectable</span>`}
            </td>
        </tr>
    `).join('');

    window.toggleSelectAllBatchFaculty = (checked) => {
        document.querySelectorAll('.batch-faculty-checkbox:not(:disabled)').forEach(cb => { cb.checked = checked; });
        updateBatchSelectedCount();
    };

    window.updateBatchSelectedCount = () => {
        const checked = document.querySelectorAll('.batch-faculty-checkbox:checked').length;
        const totalEligible = facultyList.filter(f => f.hasEmail).length;
        const countEl = document.getElementById('batch-selected-count');
        if (countEl) countEl.innerText = `${checked} of ${totalEligible} eligible selected (${facultyList.length} total)`;
        const countHeader = document.getElementById('batch-header-eligible-count');
        if (countHeader) countHeader.innerText = `${totalEligible} of ${facultyList.length} Ready`;
        const submitBtn = document.getElementById('btn-batch-send-now');
        if (submitBtn) {
            submitBtn.innerText = `Send via System Email (${checked})`;
            submitBtn.disabled = checked === 0;
            submitBtn.className = checked === 0
                ? 'px-5 py-2.5 rounded-xl bg-slate-300 text-slate-500 text-xs font-bold cursor-not-allowed transition'
                : 'px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow transition flex items-center gap-1.5 cursor-pointer';
        }
    };

    window.promptInlineSetFacultyEmail = async (facultyId) => {
        const faculty = facultyRegistry.find(f => String(f.id) === String(facultyId));
        if (!faculty) return showBanner('Faculty member not found.', 'error');
        const newEmail = prompt(`Enter profile email address for ${faculty.name}:`, faculty.email || '');
        if (newEmail === null) return;
        const cleanEmail = String(newEmail).trim();
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return showBanner('Please enter a valid email address.', 'error');
        }
        faculty.email = cleanEmail;
        if (typeof updateFacultyAPI === 'function') updateFacultyAPI(faculty).catch(() => { });
        if (typeof persistState === 'function') persistState();
        const listItem = facultyList.find(f => String(f.id) === String(facultyId));
        if (listItem) { listItem.email = cleanEmail; listItem.hasEmail = true; }
        const row = document.getElementById(`batch-row-${facultyId}`);
        if (row) {
            const cb = row.querySelector('.batch-faculty-checkbox');
            if (cb) { cb.disabled = false; cb.checked = true; cb.classList.remove('opacity-35', 'cursor-not-allowed'); }
            const emailCell = document.getElementById(`batch-email-cell-${facultyId}`);
            if (emailCell) emailCell.innerHTML = `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 font-mono">${escapeHtml(cleanEmail)}</span>`;
            const statusCell = document.getElementById(`batch-status-${facultyId}`);
            if (statusCell) statusCell.innerHTML = `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-emerald-100 text-emerald-700">Ready</span>`;
        }
        updateBatchSelectedCount();
        showBanner(`Email saved for ${faculty.name}!`, 'success');
    };

    window.dispatchBatchWebmailBcc = (service) => {
        const selectedIds = Array.from(document.querySelectorAll('.batch-faculty-checkbox:checked')).map(cb => cb.dataset.id);
        const selectedFaculty = facultyList.filter(f => selectedIds.includes(String(f.id)) && f.hasEmail);
        if (!selectedFaculty.length) return showBanner('Please select at least one faculty member with a valid email.', 'error');
        const bccList = selectedFaculty.map(f => f.email).join(',');
        const subject = document.getElementById('batch-email-subject')?.value.trim() || defaultSubjectTemplate;
        const notes = document.getElementById('batch-email-notes')?.value.trim() || '';
        const genericBody = `Dear Faculty Members,\n\nOfficial Teaching Workload Assignments for Academic Year ${sy}, ${semesterLabel} have been finalized.\n\n${notes ? `Additional Instructions:\n${notes}\n\n` : ''}Please check your individual timetable or coordinate with the Academic Head office if you have any questions.\n\nWarm regards,\nAcademic Administration\nPolytechnic University of the Philippines - Parañaque City Campus`;

        let opened = true;
        if (service === 'outlook') {
            opened = Boolean(window.open(`https://outlook.office.com/mail/deeplink/compose?bcc=${encodeURIComponent(bccList)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(genericBody)}`, '_blank', 'noopener,noreferrer'));
        } else if (service === 'gmail') {
            opened = Boolean(window.open(`https://mail.google.com/mail/?view=cm&fs=1&bcc=${encodeURIComponent(bccList)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(genericBody)}`, '_blank', 'noopener,noreferrer'));
        } else {
            const mailLink = document.createElement('a');
            mailLink.href = `mailto:?bcc=${encodeURIComponent(bccList)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(genericBody)}`;
            mailLink.click();
        }
        if (!opened) showBanner('Browser blocked the pop-up window. Allow pop-ups for this site and retry.', 'error', 6000);
        else showBanner(`Opened ${service.toUpperCase()} with ${selectedFaculty.length} recipients in BCC!`, 'success');
    };

    const generateFacultyHtml = (fItem, customNotes) => {
        const loads = [...fItem.loads].sort((a, b) => {
            const dayOrder = Days.indexOf(a.day) - Days.indexOf(b.day);
            if (dayOrder !== 0) return dayOrder;
            return parseTimeStr(String(a.time || '').split(' - ')[0]) - parseTimeStr(String(b.time || '').split(' - ')[0]);
        });
        return `
            <div style="font-family: Arial, sans-serif; color: #333; max-width: 650px; line-height: 1.5; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
                <div style="background-color: #7f0000; color: #ffffff; padding: 18px 24px;">
                    <h2 style="margin: 0; font-size: 18px; font-weight: bold;">Polytechnic University of the Philippines</h2>
                    <p style="margin: 4px 0 0 0; font-size: 13px; opacity: 0.9;">Parañaque City Campus &bull; Official Teaching Workload Assignment</p>
                </div>
                <div style="padding: 24px;">
                    <p style="margin-top: 0;">Dear <strong>${escapeHtml(fItem.name)}</strong>,</p>
                    <p>Below is your official teaching workload assignment for <strong>AY ${escapeHtml(sy)}, ${escapeHtml(semesterLabel)}</strong>:</p>
                    <table style="width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 12px;">
                        <thead>
                            <tr style="background-color: #f1f5f9; text-align: left; color: #475569;">
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Subject</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Section</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Day & Time</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Room</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Type</th>
                                <th style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center;">Units</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${loads.map(l => `
                                <tr>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: 600; color: #1e293b;">${escapeHtml(l.sub)}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.sec)}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(formatBuildingRoom(l))}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.component_type || 'Lec')}</td>
                                    <td style="padding: 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: bold; color: #1e293b;">${Number(l.units) || 0}</td>
                                </tr>
                            `).join('')}
                            <tr style="background-color: #f8fafc; font-weight: bold;">
                                <td colspan="5" style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: right; color: #1e293b;">Total Cumulative Units:</td>
                                <td style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center; color: #7f0000; font-size: 13px;">${fItem.totalUnits} Units</td>
                            </tr>
                        </tbody>
                    </table>
                    ${customNotes ? `<div style="background-color: #fef2f2; border-left: 4px solid #7f0000; padding: 12px 14px; margin: 18px 0; font-size: 13px; color: #991b1b; border-radius: 4px;"><strong>Important Note:</strong> ${escapeHtml(customNotes)}</div>` : ''}
                    <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin-top: 24px;">
                        Please review your schedule and confirm your availability.<br/><br/>
                        <em>Polytechnic University of the Philippines &bull; Parañaque City Campus</em>
                    </p>
                </div>
            </div>
        `;
    };

    const initialEligibleCount = facultyList.filter(f => f.hasEmail).length;
    openModal({
        title: 'Batch Email Faculty Workloads',
        submitLabel: null,
        cancelLabel: 'Close',
        body: `
            <div class="space-y-4">
                <div id="batch-email-server-status" class="hidden"></div>
                <div class="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-start justify-between gap-3">
                    <div>
                        <div class="text-xs font-bold text-emerald-950 flex items-center gap-2">
                            <span>Email Workloads to Faculty Members</span>
                            <span id="batch-header-eligible-count" class="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-900">${initialEligibleCount} of ${facultyList.length} Ready</span>
                        </div>
                        <div class="text-[11px] text-emerald-800 mt-1">Select professors for <strong>AY ${escapeHtml(sy)}, ${escapeHtml(semesterLabel)}</strong>.</div>
                    </div>
                    <span id="batch-selected-count" class="flex-shrink-0 text-[11px] font-bold px-2.5 py-1 bg-white text-emerald-800 rounded-full border border-emerald-300"></span>
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Email Subject Line</label>
                    <input type="text" id="batch-email-subject" value="${escapeHtml(defaultSubjectTemplate)}" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none" />
                </div>
                <div>
                    <div class="flex items-center justify-between mb-1.5">
                        <label class="text-xs font-bold text-slate-600 uppercase">Select Faculty Recipients</label>
                        <div class="flex items-center gap-2">
                            <button type="button" onclick="toggleSelectAllBatchFaculty(true)" class="text-[11px] font-bold text-emerald-700 hover:underline">Select All Eligible</button>
                            <span class="text-slate-300">|</span>
                            <button type="button" onclick="toggleSelectAllBatchFaculty(false)" class="text-[11px] font-bold text-slate-500 hover:underline">Deselect All</button>
                        </div>
                    </div>
                    <div class="border border-slate-200 rounded-2xl overflow-hidden max-h-60 overflow-y-auto bg-white">
                        <table class="w-full text-left border-collapse">
                            <thead class="bg-slate-50 border-b border-slate-200 text-[10px] uppercase font-bold text-slate-500 sticky top-0">
                                <tr><th class="p-3 text-center w-10">Pick</th><th class="p-3">Professor</th><th class="p-3">Email</th><th class="p-3">Workload</th><th class="p-3 text-right">Status</th></tr>
                            </thead>
                            <tbody>${facultyRowsHtml}</tbody>
                        </table>
                    </div>
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Additional Notes (Optional)</label>
                    <textarea id="batch-email-notes" rows="2" class="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-700 outline-none"></textarea>
                </div>
                <div id="batch-progress-container" class="hidden p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                    <div class="flex items-center justify-between text-xs font-semibold text-slate-700">
                        <span id="batch-progress-label">Preparing...</span>
                        <span id="batch-progress-percent">0%</span>
                    </div>
                    <div class="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                        <div id="batch-progress-bar" class="h-full bg-emerald-600 transition-all duration-300" style="width: 0%"></div>
                    </div>
                </div>
                <div class="border-t border-slate-200 pt-3 flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-1.5">
                        <button type="button" onclick="dispatchBatchWebmailBcc('outlook')" class="px-3 py-2 rounded-xl bg-[#0078d4] hover:bg-[#0060aa] text-white text-[11px] font-semibold">Outlook BCC</button>
                        <button type="button" onclick="dispatchBatchWebmailBcc('gmail')" class="px-3 py-2 rounded-xl bg-[#ea4335] hover:bg-[#d93025] text-white text-[11px] font-semibold">Gmail BCC</button>
                        <button type="button" onclick="dispatchBatchWebmailBcc('mailto')" class="px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-[11px] font-semibold">Mail App</button>
                    </div>
                    <button type="button" id="btn-batch-send-now" onclick="sendBatchEmailsNow()" class="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow cursor-pointer"></button>
                </div>
            </div>
        `
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
    renderEmailServerStatusNotice('batch-email-server-status');
    updateBatchSelectedCount();

    window.sendBatchEmailsNow = async () => {
        const selectedIds = Array.from(document.querySelectorAll('.batch-faculty-checkbox:checked')).map(cb => cb.dataset.id);
        const targets = facultyList.filter(f => selectedIds.includes(String(f.id)) && f.hasEmail);
        if (!targets.length) return showBanner('Please select at least one eligible faculty member first.', 'error');

        const subject = document.getElementById('batch-email-subject')?.value.trim() || defaultSubjectTemplate;
        const notes = document.getElementById('batch-email-notes')?.value.trim() || '';
        const progressContainer = document.getElementById('batch-progress-container');
        const progressLabel = document.getElementById('batch-progress-label');
        const progressPercent = document.getElementById('batch-progress-percent');
        const progressBar = document.getElementById('batch-progress-bar');
        const sendBtn = document.getElementById('btn-batch-send-now');

        if (progressContainer) progressContainer.classList.remove('hidden');
        if (sendBtn) { sendBtn.disabled = true; sendBtn.innerText = 'Sending...'; }

        let sentSuccessCount = 0;
        let failedCount = 0;
        let lastDeliveryError = '';

        for (let i = 0; i < targets.length; i++) {
            const fItem = targets[i];
            const pct = Math.round((i / targets.length) * 100);
            if (progressLabel) progressLabel.innerText = `Sending to ${fItem.name} (${i + 1}/${targets.length})...`;
            if (progressPercent) progressPercent.innerText = `${pct}%`;
            if (progressBar) progressBar.style.width = `${pct}%`;

            const statusCell = document.getElementById(`batch-status-${fItem.id}`);
            if (statusCell) statusCell.innerHTML = `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-blue-100 text-blue-700 animate-pulse">Sending...</span>`;

            try {
                const bodyHtml = generateFacultyHtml(fItem, notes);
                const attachments = [];
                try {
                    if (typeof window.buildFacultyWorkloadWorkbookBuffer === 'function') {
                        const b64Data = await window.buildFacultyWorkloadWorkbookBuffer(fItem.name);
                        if (b64Data) {
                            const safeProf = fItem.name.replace(/[^a-zA-Z0-9_-]/g, '_');
                            attachments.push({
                                filename: `Faculty_Workload_${safeProf}.xlsx`,
                                content: b64Data,
                                encoding: 'base64',
                                contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                            });
                        }
                    }
                } catch (_) { }

                const res = await apiFetch('/api/emails', {
                    method: 'POST',
                    body: JSON.stringify({
                        recipient: fItem.email,
                        recipient_email: fItem.email,
                        recipient_name: fItem.name,
                        subject: `${subject} - ${fItem.name}`,
                        body: bodyHtml,
                        status: 'sent',
                        attachments
                    })
                });
                if (typeof recordEmailDispatched === 'function') {
                    recordEmailDispatched(res?.email || {
                        id: res?.id || Date.now(),
                        recipient: fItem.email,
                        recipient_email: fItem.email,
                        recipient_name: fItem.name,
                        subject: `${subject} - ${fItem.name}`,
                        body: bodyHtml,
                        status: res?.delivery?.delivered ? 'sent' : 'logged',
                        created_at: new Date().toISOString()
                    });
                }
                if (res?.delivery?.delivered) {
                    sentSuccessCount++;
                    if (statusCell) statusCell.innerHTML = `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-emerald-100 text-emerald-700">Sent</span>`;
                } else {
                    failedCount++;
                    lastDeliveryError = res?.delivery?.error || 'Server email provider not configured.';
                    if (statusCell) statusCell.innerHTML = `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-rose-100 text-rose-700" title="${escapeHtml(lastDeliveryError)}">Not Sent</span>`;
                }
            } catch (err) {
                failedCount++;
                lastDeliveryError = err.message || 'Send failed';
                if (statusCell) statusCell.innerHTML = `<span class="inline-flex items-center text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-rose-100 text-rose-700" title="${escapeHtml(lastDeliveryError)}">Failed</span>`;
            }
        }

        if (progressLabel) {
            progressLabel.innerText = failedCount > 0
                ? `Completed: ${sentSuccessCount} delivered, ${failedCount} not delivered.${lastDeliveryError ? ` (${lastDeliveryError})` : ''}`
                : `All ${sentSuccessCount} workload email(s) delivered successfully!`;
        }
        if (progressPercent) progressPercent.innerText = '100%';
        if (progressBar) progressBar.style.width = '100%';
        if (sendBtn) { sendBtn.disabled = false; sendBtn.innerText = 'Done'; }
        showBanner(
            failedCount > 0
                ? `Batch email finished: ${sentSuccessCount} delivered, ${failedCount} not delivered. ${lastDeliveryError}`
                : `Successfully emailed workloads to ${sentSuccessCount} faculty member(s)!`,
            failedCount > 0 ? 'error' : 'success',
            failedCount > 0 ? 8000 : 4000
        );
    };
}
window.openEmailAllFacultyWorkloadsModal = openEmailAllFacultyWorkloadsModal;

function openEmailSectionModal() {
    const sec = document.getElementById('view-section-select')?.value;
    if (!sec) {
        return showBanner('Please select a section first.', 'error');
    }
    const sy = document.getElementById('sy-selector')?.value || State.db.schoolYears?.[0] || 'Academic Year';
    const semester = document.getElementById('semester-selector')?.value || 'All';
    const semesterLabel = semester === '1' ? '1st Semester' : semester === '2' ? '2nd Semester' : semester === '3' ? 'Summer Term' : 'All Semesters';
    const loads = (State.db.loads || []).filter(l => l.sec === sec && l.sy === sy && matchesSemester(l, semester));

    if (!loads.length) {
        return showBanner(`No timetable records found for section ${sec} in this term.`, 'error');
    }

    const totalUnits = loads.reduce((sum, l) => sum + (Number(l.units) || 0), 0);
    loads.sort((a, b) => {
        const dayOrder = Days.indexOf(a.day) - Days.indexOf(b.day);
        if (dayOrder !== 0) return dayOrder;
        return parseTimeStr(String(a.time || '').split(' - ')[0]) - parseTimeStr(String(b.time || '').split(' - ')[0]);
    });

    const subjectRowsHtml = loads.map(l => `
        <tr class="border-b border-slate-100 text-xs hover:bg-slate-50">
            <td class="p-2 font-medium text-slate-800">${escapeHtml(l.sub)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.prof || 'TBA')}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
            <td class="p-2 text-slate-600">${escapeHtml(formatBuildingRoom(l))}</td>
            <td class="p-2 text-slate-600">${escapeHtml(l.component_type || 'Lec')}</td>
            <td class="p-2 font-bold text-slate-800 text-center">${Number(l.units) || 0}u</td>
        </tr>
    `).join('');

    const defaultSubject = `[PUP-PQ] Official Class Timetable - ${sec} (AY ${sy}, ${semesterLabel})`;
    const savedPresName = localStorage.getItem(`pup_class_pres_name_${sec}`) || '';
    const savedPresEmail = localStorage.getItem(`pup_class_pres_email_${sec}`) || '';

    const buildPlainTextBody = (presName = '', customNotes = '') => {
        const recipientGreeting = presName ? `Dear ${presName},` : `Dear Class President & Section Officers of ${sec},`;
        const scheduleLines = loads.map((l, i) =>
            `  ${i + 1}. ${l.sub}\n     Instructor: ${l.prof || 'TBA'} | Schedule: ${l.day} ${l.time}\n     Room: ${formatBuildingRoom(l)} | Type: ${l.component_type || 'Lec'} | Units: ${Number(l.units) || 0}u`
        ).join('\n\n');

        return `${recipientGreeting}

Here is the official class schedule timetable for Section ${sec} for AY ${sy}, ${semesterLabel}:

=======================================================
OFFICIAL SECTION CLASS TIMETABLE
=======================================================
Section: ${sec}
Academic Term: AY ${sy}, ${semesterLabel}
Total Subjects: ${loads.length}
Total Cumulative Units: ${totalUnits} Units
=======================================================

CLASS SCHEDULE:
${scheduleLines}

=======================================================
Total Units: ${totalUnits} Units
=======================================================
${customNotes ? `\nAdditional Notes / Room Updates:\n${customNotes}\n` : ''}
Please disseminate this official schedule to all students in your section.

Warm regards,
Academic Administration
Polytechnic University of the Philippines - Parañaque City Campus`;
    };

    const buildHtmlBody = (presName = '', customNotes = '') => {
        const recipientGreeting = presName ? `Dear <strong>${escapeHtml(presName)}</strong>,` : `Dear <strong>Class President & Section Officers of ${escapeHtml(sec)}</strong>,`;
        return `
        <div style="font-family: Arial, sans-serif; color: #333; max-width: 650px; line-height: 1.5; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
            <div style="background-color: #7f0000; color: #ffffff; padding: 18px 24px;">
                <h2 style="margin: 0; font-size: 18px; font-weight: bold;">Polytechnic University of the Philippines</h2>
                <p style="margin: 4px 0 0 0; font-size: 13px; opacity: 0.9;">Parañaque City Campus &bull; Official Section Timetable</p>
            </div>
            <div style="padding: 24px;">
                <p style="margin-top: 0;">${recipientGreeting}</p>
                <p>Below is the official class schedule timetable for <strong>Section ${escapeHtml(sec)}</strong> for <strong>AY ${escapeHtml(sy)}, ${escapeHtml(semesterLabel)}</strong>:</p>
                <table style="width: 100%; border-collapse: collapse; margin: 18px 0; font-size: 12px;">
                    <thead>
                        <tr style="background-color: #f1f5f9; text-align: left; color: #475569;">
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Subject</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Instructor</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Day & Time</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Room</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0;">Type</th>
                            <th style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center;">Units</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${loads.map(l => `
                            <tr>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: 600; color: #1e293b;">${escapeHtml(l.sub)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.prof || 'TBA')}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.day)} ${escapeHtml(l.time)}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(formatBuildingRoom(l))}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; color: #475569;">${escapeHtml(l.component_type || 'Lec')}</td>
                                <td style="padding: 8px; border: 1px solid #e2e8f0; text-align: center; font-weight: bold; color: #1e293b;">${Number(l.units) || 0}</td>
                            </tr>
                        `).join('')}
                        <tr style="background-color: #f8fafc; font-weight: bold;">
                            <td colspan="5" style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: right; color: #1e293b;">Total Cumulative Units:</td>
                            <td style="padding: 10px 8px; border: 1px solid #e2e8f0; text-align: center; color: #7f0000; font-size: 13px;">${totalUnits} Units</td>
                        </tr>
                    </tbody>
                </table>
                ${customNotes ? `<div style="background-color: #fef2f2; border-left: 4px solid #7f0000; padding: 12px 14px; margin: 18px 0; font-size: 13px; color: #991b1b; border-radius: 4px;"><strong>Important Note / Room Advisory:</strong> ${escapeHtml(customNotes)}</div>` : ''}
                <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin-top: 24px;">
                    Please disseminate this schedule to your classmates.<br/><br/>
                    <em>Polytechnic University of the Philippines &bull; Parañaque City Campus</em>
                </p>
            </div>
        </div>
        `;
    };

    window.dispatchSection1Click = (service) => {
        const presName = document.getElementById('email-section-recipient-name')?.value.trim() || '';
        const recipientEmail = document.getElementById('email-section-recipient-email')?.value.trim();
        const subject = document.getElementById('email-section-subject')?.value.trim();
        const notes = document.getElementById('email-section-notes')?.value.trim() || '';

        if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
            return showBanner('Please provide a valid recipient email address.', 'error');
        }
        if (!subject) {
            return showBanner('Please provide an email subject line.', 'error');
        }

        if (presName) localStorage.setItem(`pup_class_pres_name_${sec}`, presName);
        if (recipientEmail) localStorage.setItem(`pup_class_pres_email_${sec}`, recipientEmail);

        const plainBody = buildPlainTextBody(presName, notes);
        const htmlBody = buildHtmlBody(presName, notes);

        let openedWindow = true;
        if (service === 'outlook') {
            const outlookUrl = `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(recipientEmail)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            openedWindow = Boolean(window.open(outlookUrl, '_blank', 'noopener,noreferrer'));
        } else if (service === 'gmail') {
            const gmailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(recipientEmail)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            openedWindow = Boolean(window.open(gmailUrl, '_blank', 'noopener,noreferrer'));
        } else if (service === 'mailto') {
            const mailtoUrl = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainBody)}`;
            const mailLink = document.createElement('a');
            mailLink.href = mailtoUrl;
            mailLink.click();
        }

        apiFetch('/api/emails', {
            method: 'POST',
            body: JSON.stringify({
                recipient: recipientEmail,
                recipient_email: recipientEmail,
                recipient_name: presName || `Class President (${sec})`,
                subject: subject,
                body: htmlBody,
                status: 'sent',
                logOnly: true,
                channel: service
            })
        }).then(emailRes => {
            if (typeof recordEmailDispatched === 'function') {
                recordEmailDispatched(emailRes?.email || {
                    id: emailRes?.id || Date.now(),
                    recipient: recipientEmail,
                    recipient_email: recipientEmail,
                    recipient_name: presName || `Class President (${sec})`,
                    subject: subject,
                    body: htmlBody,
                    status: 'sent',
                    created_at: new Date().toISOString()
                });
            }
        }).catch(e => {
            console.warn('Logging section timetable dispatch to backend returned:', e);
        });

        closeModal();
        if (!openedWindow) {
            showBanner('Browser blocked the pop-up window. Please allow pop-ups for this site and click again.', 'error', 6000);
        } else if (service === 'outlook') {
            showBanner('Opened 1-Click PUP Outlook Webmail & logged to Manage Emails!', 'success');
        } else if (service === 'gmail') {
            showBanner('Opened 1-Click Gmail & logged to Manage Emails!', 'success');
        } else {
            showBanner('Opened default mail client & logged to Manage Emails!', 'info');
        }
    };

    window.setSectionEmailDomainShortcut = (domain) => {
        const input = document.getElementById('email-section-recipient-email');
        if (!input) return;
        let val = input.value.trim();
        if (!val) {
            const nameInput = document.getElementById('email-section-recipient-name')?.value.trim();
            const clean = (nameInput || sec).toLowerCase().replace(/[^a-z0-9]/g, '.').replace(/\.+/g, '.').replace(/^\.|\.$/g, '');
            input.value = `${clean}@${domain}`;
        } else if (val.includes('@')) {
            input.value = `${val.split('@')[0]}@${domain}`;
        } else {
            input.value = `${val}@${domain}`;
        }
        input.focus();
    };

    openModal({
        title: `Email Section Timetable (${sec})`,
        submitLabel: 'Send via System (Direct Email)',
        body: `
            <div class="space-y-4">
                <div id="section-email-server-status" class="hidden"></div>
                <div class="p-3 bg-blue-50 border border-blue-200 rounded-2xl flex items-start gap-3">
                    <div class="text-blue-600 mt-0.5"><i data-lucide="mail" class="w-5 h-5"></i></div>
                    <div class="text-xs text-blue-900 leading-relaxed">
                        Send the official class schedule for <strong>${escapeHtml(sec)}</strong> directly to the <strong>Class President</strong> or section officers. All dispatches are saved in <strong>Academic Head &gt; Manage Emails</strong>.
                    </div>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Recipient Name (e.g. Class President) <span class="text-red-500">*</span></label>
                        <input type="text" id="email-section-recipient-name" value="${escapeHtml(savedPresName)}" placeholder="e.g. Juan Dela Cruz (Class President)" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" required />
                    </div>
                    <div>
                        <div class="flex items-center justify-between mb-1">
                            <label class="text-xs font-bold text-slate-600 uppercase">Recipient Email <span class="text-red-500">*</span></label>
                            <div class="flex items-center gap-1">
                                <button type="button" onclick="setSectionEmailDomainShortcut('pup.edu.ph')" class="text-[10px] bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold px-1.5 py-0.5 rounded border border-amber-200">@pup.edu.ph</button>
                                <button type="button" onclick="setSectionEmailDomainShortcut('gmail.com')" class="text-[10px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-1.5 py-0.5 rounded border border-slate-300">@gmail.com</button>
                            </div>
                        </div>
                        <input type="email" id="email-section-recipient-email" value="${escapeHtml(savedPresEmail)}" placeholder="e.g. classpresident@pup.edu.ph" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" required />
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Subject</label>
                    <input type="text" id="email-section-subject" value="${escapeHtml(defaultSubject)}" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-[#7f0000]" />
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Timetable Preview (${loads.length} subjects &middot; ${totalUnits} units)</label>
                    <div class="border border-slate-200 rounded-xl overflow-hidden max-h-40 overflow-y-auto">
                        <table class="w-full text-left">
                            <thead class="bg-slate-100 text-[10px] uppercase font-bold text-slate-500 border-b border-slate-200">
                                <tr><th class="p-2">Subject</th><th class="p-2">Instructor</th><th class="p-2">Schedule</th><th class="p-2">Room</th><th class="p-2">Type</th><th class="p-2 text-center">Units</th></tr>
                            </thead>
                            <tbody>${subjectRowsHtml}</tbody>
                        </table>
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-bold text-slate-600 uppercase mb-1">Additional Notes / Room Advisories (Optional)</label>
                    <textarea id="email-section-notes" rows="2" placeholder="e.g. Please take note of room assignments and inform your classmates accordingly." class="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs text-slate-700 outline-none focus:ring-2 focus:ring-[#7f0000]"></textarea>
                </div>

                <div class="p-3 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5">
                        <div class="p-2 bg-amber-100 text-amber-800 rounded-xl"><i data-lucide="file-spreadsheet" class="w-4 h-4"></i></div>
                        <div>
                            <div class="text-xs font-bold text-amber-950">Attach Official Excel Timetable (.xlsx)</div>
                            <div class="text-[11px] text-amber-800">The section officer will receive the formatted spreadsheet file directly with the email.</div>
                        </div>
                    </div>
                    <button type="button" onclick="exportSectionTimetable('${escapeHtml(sec)}')" class="px-3 py-1.5 bg-white border border-amber-300 text-amber-900 rounded-xl text-xs font-bold hover:bg-amber-100 shadow-sm transition flex items-center gap-1.5 flex-shrink-0">
                        <i data-lucide="download" class="w-3.5 h-3.5"></i><span>Download Now</span>
                    </button>
                </div>

                <div class="border-t border-slate-200 pt-3">
                    <label class="block text-xs font-bold text-slate-700 uppercase mb-2 flex items-center gap-1.5">
                        <i data-lucide="zap" class="w-4 h-4 text-amber-500"></i>
                        1-Click Instant Dispatch (Pre-filled &amp; Logged)
                    </label>
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button type="button" onclick="dispatchSection1Click('outlook')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#0078d4] hover:bg-[#0060aa] text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95">
                            <i data-lucide="mail" class="w-4 h-4"></i><span>PUP Outlook Web</span>
                        </button>
                        <button type="button" onclick="dispatchSection1Click('gmail')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#ea4335] hover:bg-[#d93025] text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95">
                            <i data-lucide="send" class="w-4 h-4"></i><span>Gmail Web</span>
                        </button>
                        <button type="button" onclick="dispatchSection1Click('mailto')" class="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold shadow-sm transition-all transform active:scale-95">
                            <i data-lucide="external-link" class="w-4 h-4"></i><span>Mail App</span>
                        </button>
                    </div>
                </div>
            </div>
        `,
        onSubmit: async () => {
            const presName = document.getElementById('email-section-recipient-name')?.value.trim() || '';
            const recipientEmail = document.getElementById('email-section-recipient-email')?.value.trim();
            const subject = document.getElementById('email-section-subject')?.value.trim();
            const notes = document.getElementById('email-section-notes')?.value.trim() || '';

            if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
                return showBanner('Please provide a valid recipient email address.', 'error');
            }
            if (!subject) {
                return showBanner('Please provide an email subject line.', 'error');
            }

            if (presName) localStorage.setItem(`pup_class_pres_name_${sec}`, presName);
            if (recipientEmail) localStorage.setItem(`pup_class_pres_email_${sec}`, recipientEmail);

            const bodyHtml = buildHtmlBody(presName, notes);
            const attachments = [];
            const sanitizedSec = sec.replace(/[^a-zA-Z0-9_-]/g, '_');
            const sanitizedTerm = `${sy}_${semesterLabel}`.replace(/[^a-zA-Z0-9_-]/g, '_');
            const attachmentFilename = `Section_Timetable_${sanitizedSec}_${sanitizedTerm}.xlsx`;

            const submitBtn = document.getElementById('global-modal-submit');
            const originalBtnHtml = submitBtn ? submitBtn.innerHTML : '';
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = `<span class="inline-flex items-center gap-1.5"><svg class="animate-spin h-3.5 w-3.5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path></svg><span>Sending Email...</span></span>`;
            }

            try {
                if (typeof window.buildSectionTimetableWorkbookBuffer === 'function') {
                    const b64Data = await window.buildSectionTimetableWorkbookBuffer(sec);
                    if (b64Data) {
                        attachments.push({
                            filename: attachmentFilename,
                            content: b64Data,
                            encoding: 'base64',
                            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                        });
                    }
                }
            } catch (excelJsErr) {
                console.warn('Could not generate ExcelJS formatted attachment for section timetable:', excelJsErr);
            }

            try {
                const res = await apiFetch('/api/emails', {
                    method: 'POST',
                    body: JSON.stringify({
                        recipient: recipientEmail,
                        recipient_email: recipientEmail,
                        recipient_name: presName || `Class President (${sec})`,
                        subject: subject,
                        body: bodyHtml,
                        status: 'sent',
                        attachments
                    })
                });
                if (typeof recordEmailDispatched === 'function') {
                    recordEmailDispatched(res?.email || {
                        id: res?.id || Date.now(),
                        recipient: recipientEmail,
                        recipient_email: recipientEmail,
                        recipient_name: presName || `Class President (${sec})`,
                        subject: subject,
                        body: bodyHtml,
                        status: res?.delivery?.delivered ? 'sent' : 'logged',
                        created_at: new Date().toISOString()
                    });
                }
                if (res?.delivery?.delivered) {
                    closeModal();
                    const via = res?.delivery?.provider ? ` via ${res.delivery.provider.toUpperCase()}` : '';
                    showBanner(`Section timetable & Excel file delivered to ${recipientEmail}${via}!`, 'success');
                } else {
                    if (submitBtn) {
                        submitBtn.disabled = false;
                        submitBtn.innerHTML = originalBtnHtml;
                    }
                    const errorMsg = res?.delivery?.error || 'System email provider could not deliver this message.';
                    showBanner(`Email was NOT sent directly: ${errorMsg}`, 'error', 8000);
                }
            } catch (err) {
                console.error('Failed to dispatch section timetable email:', err);
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = originalBtnHtml;
                }
                showBanner(`Could not complete email dispatch: ${err.message || 'Server error'}. Try the 1-Click PUP Outlook or Gmail buttons.`, 'error', 7000);
            }
        }
    });

    if (typeof lucide !== 'undefined') lucide.createIcons();
    renderEmailServerStatusNotice('section-email-server-status');
}
window.openEmailSectionModal = openEmailSectionModal;
