import type { Request, Response } from 'express'
import { ApplicantApplicationStatus, ApprovalAction, type CaseStatus } from '@prisma/client'
import { prisma } from '../utils/prisma.js'
import { HttpError } from '../utils/httpError.js'
import { ACTIVE_APPROVAL_STATUSES, APPROVAL_STAGE_META } from '../types/caseTypes.js'
import { findCaseWithDetails, getApprovalSettings } from '../queries/caseQueries.js'
import { updateStatusSchema, cancelCaseSchema, markReadyForReleaseSchema } from '../schemas/caseSchemas.js'
import { paramId, assertCaseReadable, assertEditableCase, canReturnApprovedCase, normalizeWorkflowStatus, caseStatusToStep, userCanRelease, allowedCaseTypesForUser } from '../services/caseService.js'
import {
  resolveApprovalAssignees,
  statusToApprovalStage,
  isApprovalProgressTransition,
  approvalActorTitle,
  requiredApprovalLevel,
  parseApprovalLevels,
  assertTransitionPermission,
  normalizeApprovalNotes,
  resolveResubmitStage,
} from '../services/approvalService.js'
import { sendPortalStatusNotifications, sendReadyForReleaseSms } from '../services/portalStatusNotifications.js'
import { auditLog } from '../utils/auditLog.js'
import { logAdminAudit } from '../services/adminAuditService.js'
import { assessCaseWorkflow } from '../services/caseWorkflowService.js'

// APPROVAL_STAGE_META's `label` is phrased for "Approved by: {label}" display, not for
// naming the stage itself, so audit-log wording about which stage a resumed case landed
// on uses this instead.
const RESUME_STAGE_DESCRIPTION: Record<string, string> = {
  for_review: 'Reviewer',
  recommending_approval: 'Recommender',
  for_approval: 'Final Approver',
}

export async function updateStatus(req: Request, res: Response) {
  const caseId = paramId(req.params.id)
  const { status: requestedStatus, notes, preserveApprovals } = updateStatusSchema.parse(req.body)
  const normalizedNotes = normalizeApprovalNotes(notes)

  const caseData = await findCaseWithDetails(caseId)
  if (!caseData) throw new HttpError(404, 'Case not found')
  assertCaseReadable(caseData, req.user, 'Case status')

  if (caseData.status === requestedStatus) {
    return res.json({ id: caseData.id, status: caseData.status })
  }

  // Cancelled/voided is terminal — it never re-enters the normal workflow, and it's not
  // reachable through this generic endpoint in the first place (see cancelCase below).
  if (caseData.status === 'cancelled') {
    throw new HttpError(400, 'This case has been cancelled and cannot be modified.')
  }

  const currentStatus = normalizeWorkflowStatus(caseData.status)

  // The client always requests 'for_review' when resubmitting from encoding, but if an
  // earlier "minor fix" kickback preserved prior-stage approvals (see preserveApprovals
  // below), the case should resume at the stage that sent it back rather than restarting
  // the whole review -> recommend -> approve chain from scratch.
  let nextStatus: CaseStatus = requestedStatus as CaseStatus
  let isResumeWithPreservedApprovals = false
  if (currentStatus === 'encoding' && requestedStatus === 'for_review') {
    const resumeStage = resolveResubmitStage(caseData.approvals ?? [])
    if (resumeStage !== 'for_review') {
      nextStatus = resumeStage
      isResumeWithPreservedApprovals = true
    }
  }

  const currentStep = caseStatusToStep(currentStatus)
  const nextStep = caseStatusToStep(nextStatus)
  const isReject = nextStatus === 'rejected'
  const isForward = nextStep === currentStep + 1
  const isApprovedReturn = currentStatus === 'approved' && nextStatus === 'encoding'
  const isAllowedBackward =
    isApprovedReturn ||
    (currentStatus === 'encoding' && nextStatus === 'intake') ||
    (['for_review', 'recommending_approval', 'for_approval'].includes(currentStatus) && nextStatus === 'encoding') ||
    (currentStatus === 'rejected' && nextStatus === 'encoding')

  if (!isReject && !isResumeWithPreservedApprovals && !(isForward || isAllowedBackward)) {
    throw new HttpError(400, 'Invalid status transition')
  }

  if (currentStatus === 'encoding' && requestedStatus === 'for_review') {
    assertEditableCase(caseData, req.user, 'Case status')
    const settings = await getApprovalSettings()
    const assigneesByStage = await resolveApprovalAssignees(settings)
    const workflow = assessCaseWorkflow(caseData, assigneesByStage)
    if (!workflow.readyForReview && !normalizedNotes) {
      throw new HttpError(400, `Case is not ready for review. Resolve blockers first or provide an override reason. Blockers: ${workflow.blockers.join('; ')}`)
    }
  }

  if (
    (currentStatus === 'intake' && nextStatus === 'encoding') ||
    (currentStatus === 'encoding' && nextStatus === 'intake') ||
    (ACTIVE_APPROVAL_STATUSES.has(currentStatus) && nextStatus === 'encoding') ||
    (currentStatus === 'rejected' && nextStatus === 'encoding')
  ) {
    assertEditableCase(caseData, req.user, 'Case status')
  }

  if (isApprovedReturn) {
    if (!canReturnApprovedCase(caseData, req.user)) {
      throw new HttpError(403, 'Only a reviewer, recommender, approver, or admin can return an approved case to encoding.')
    }
    if (!normalizedNotes) throw new HttpError(400, 'A reason is required when returning a case to encoding.')
  }

  assertTransitionPermission(currentStatus, nextStatus, req.user, normalizedNotes ?? undefined)

  const currentStage = statusToApprovalStage(caseData.status)
  const shouldCaptureStageAction = !!currentStage && (isApprovalProgressTransition(caseData.status, nextStatus as CaseStatus) || isReject)
  let stageAssignee = null

  if (shouldCaptureStageAction && currentStage) {
    const settings = await getApprovalSettings()
    const stageAssignees = await resolveApprovalAssignees(settings)
    const expectedLevel = requiredApprovalLevel(currentStage)
    stageAssignee = stageAssignees[currentStage]

    const actingUser = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { id: true, name: true, approvalLevel: true, isActive: true, eSignatureUrl: true, position: true },
    })
    if (!actingUser || !actingUser.isActive) throw new HttpError(403, 'Your account is inactive.')
    const actorLevels = parseApprovalLevels(actingUser.approvalLevel)
    if (!actorLevels.includes(expectedLevel)) {
      throw new HttpError(403, `Only users with ${expectedLevel} approval level can perform this action.`)
    }

    if (stageAssignee) {
      if (!stageAssignee.isActive) {
        throw new HttpError(400, `Assigned ${APPROVAL_STAGE_META[currentStage].label.toLowerCase()} user must be active.`)
      }
      const assigneeLevels = parseApprovalLevels(stageAssignee.approvalLevel)
      if (!assigneeLevels.includes(expectedLevel)) {
        throw new HttpError(403, `Assigned approver must have ${expectedLevel} approval level.`)
      }
      if (actingUser.id !== stageAssignee.id) {
        throw new HttpError(403, `Only the assigned ${APPROVAL_STAGE_META[currentStage].label.toLowerCase()} may perform this action.`)
      }
    }

    stageAssignee = {
      ...(stageAssignee ?? {}),
      id: actingUser.id,
      name: actingUser.name,
      approvalLevel: actingUser.approvalLevel,
      isActive: actingUser.isActive,
      position: actingUser.position,
      eSignatureUrl: actingUser.eSignatureUrl,
      signatureParam: stageAssignee?.signatureParam ?? null,
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (isApprovedReturn) {
      // Guards against the case being released while the return was being submitted.
      const claimed = await tx.case.updateMany({
        where: { id: caseData.id, status: 'approved' },
        data: { status: 'encoding', readyForReleaseAt: null, readyForReleaseByName: null },
      })
      if (claimed.count === 0) throw new HttpError(409, 'This case is no longer approved. Refresh and try again.')

      // The signed guarantee letter shows the old details, so it no longer counts.
      // Unlinking OpenSign keeps a late signature from attaching the old letter again.
      const where = { caseId: caseData.id }
      const data = {
        signedGlUrl: null,
        glUploadedAt: null,
        openSignDocumentId: null,
        openSignStatus: null,
        openSignSignUrl: null,
        openSignSentAt: null,
        openSignSignedAt: null,
      }
      await tx.burialDetail.updateMany({ where, data })
      await tx.hospitalDetail.updateMany({ where, data })
      await tx.medicalDetail.updateMany({ where, data })
      await tx.eyeglassDetail.updateMany({ where, data })
      await tx.applicantApplication.updateMany({
        where: { caseId: caseData.id, status: ApplicantApplicationStatus.approved },
        data: { status: ApplicantApplicationStatus.under_review },
      })
    }
    const next = await tx.case.update({ where: { id: caseData.id }, data: { status: nextStatus } })

    const isBackwardToEncoding =
      isApprovedReturn ||
      (ACTIVE_APPROVAL_STATUSES.has(currentStatus) && nextStatus === 'encoding') ||
      (currentStatus === 'rejected' && nextStatus === 'encoding')
    // A disapproval reopen (rejected -> encoding) always fully resets the trail — it's an
    // explicit "start over" signal with its own required reason. A soft "Return to
    // Encoding" kickback only preserves earlier-stage approvals when the person who sent
    // it back said this was a minor fix (preserveApprovals); otherwise it behaves exactly
    // as before.
    // Returning an approved case also always resets: every signatory must sign the
    // corrected case again.
    const keepApprovals = preserveApprovals && currentStatus !== 'rejected' && !isApprovedReturn
    const shouldWipeApprovals = isBackwardToEncoding && !keepApprovals
    if (shouldWipeApprovals) {
      await tx.caseApproval.deleteMany({ where: { caseId: caseData.id } })
    }

    if (shouldCaptureStageAction && currentStage && stageAssignee) {
      const action: ApprovalAction = isReject ? 'rejected' : 'approved'
      const actedAt = new Date()
      await tx.caseApproval.upsert({
        where: { caseId_stage: { caseId: caseData.id, stage: currentStage } },
        create: {
          caseId: caseData.id,
          stage: currentStage,
          actedByUserId: stageAssignee.id,
          actedByName: stageAssignee.name,
          actedByTitle: stageAssignee.position ?? approvalActorTitle(currentStage),
          signatureUrlSnapshot: stageAssignee.eSignatureUrl,
          actedAt,
          action,
          notes: normalizedNotes,
        },
        update: {
          actedByUserId: stageAssignee.id,
          actedByName: stageAssignee.name,
          actedByTitle: stageAssignee.position ?? approvalActorTitle(currentStage),
          signatureUrlSnapshot: stageAssignee.eSignatureUrl,
          actedAt,
          action,
          notes: normalizedNotes,
        },
      })
    }

    const auditNotes = isResumeWithPreservedApprovals
      ? [normalizedNotes, `Resumed at the ${RESUME_STAGE_DESCRIPTION[nextStatus as keyof typeof RESUME_STAGE_DESCRIPTION] ?? nextStatus} stage — earlier-stage approvals were preserved from a prior "minor fix" kickback.`]
          .filter(Boolean)
          .join(' ')
      : isBackwardToEncoding && keepApprovals
        ? [normalizedNotes, 'Returned as a minor fix — earlier-stage approvals preserved.'].filter(Boolean).join(' ')
        : normalizedNotes

    await auditLog(tx, {
      caseId: caseData.id,
      changedById: req.user?.id,
      fromStatus: caseData.status,
      toStatus: nextStatus,
      notes: auditNotes,
    })

    const portalApplicationStatus =
      nextStatus === 'released'
        ? ApplicantApplicationStatus.released
        : nextStatus === 'approved'
          ? ApplicantApplicationStatus.approved
          : nextStatus === 'rejected'
            ? ApplicantApplicationStatus.disapproved
            : null

    if (portalApplicationStatus) {
      await tx.applicantApplication.updateMany({
        where: { caseId: caseData.id },
        data: {
          status: portalApplicationStatus,
          reviewedAt: new Date(),
          ...(normalizedNotes ? { adminNotes: normalizedNotes } : {}),
        },
      })
    }

    return next
  })

  if (['for_review', 'recommending_approval', 'for_approval', 'approved', 'released', 'rejected'].includes(nextStatus)) {
    const linkedApplication = await prisma.applicantApplication.findFirst({
      where: { caseId: caseData.id },
      include: { applicant: { select: { firstName: true, email: true, mobileNumber: true } } },
    })
    if (linkedApplication) {
      sendPortalStatusNotifications({ ...linkedApplication, status: nextStatus, adminNotes: normalizedNotes }).catch(console.error)
    }
  }

  res.json({ id: updated.id, status: updated.status })
}

// Cancelling/voiding a case is terminal and admin-only. The case row (and its
// caseNumber) is never deleted or reused — generateCaseCaseNumber() always picks the
// next number after the highest one on record, so a voided number simply stays
// retired instead of being freed up for a future case.
export async function cancelCase(req: Request, res: Response) {
  const caseId = paramId(req.params.id)
  const { reason } = cancelCaseSchema.parse(req.body)

  const caseData = await findCaseWithDetails(caseId)
  if (!caseData) throw new HttpError(404, 'Case not found')
  if (caseData.status === 'cancelled') throw new HttpError(400, 'Case is already cancelled')

  const cancelledAt = new Date()

  const updated = await prisma.$transaction(async (tx) => {
    const next = await tx.case.update({
      where: { id: caseData.id },
      data: {
        status: 'cancelled',
        cancelledAt,
        cancelReason: reason,
        cancelledByUserId: req.user?.id,
      },
    })

    await auditLog(tx, {
      caseId: caseData.id,
      changedById: req.user?.id,
      fromStatus: caseData.status,
      toStatus: 'cancelled',
      notes: reason,
    })

    await logAdminAudit(tx, {
      actorId: req.user?.id,
      action: 'case.cancel',
      targetType: 'case',
      targetId: caseData.id,
      summary: `Cancelled case ${caseData.caseNumber ?? caseData.id}`,
      details: { reason, fromStatus: caseData.status },
    })

    await tx.applicantApplication.updateMany({
      where: { caseId: caseData.id },
      data: {
        status: ApplicantApplicationStatus.disapproved,
        reviewedAt: cancelledAt,
        adminNotes: reason,
      },
    })

    return next
  })

  const linkedApplication = await prisma.applicantApplication.findFirst({
    where: { caseId: caseData.id },
    include: { applicant: { select: { firstName: true, email: true, mobileNumber: true } } },
  })
  if (linkedApplication) {
    sendPortalStatusNotifications({ ...linkedApplication, status: 'rejected', adminNotes: reason }).catch(console.error)
  }

  res.json({ id: updated.id, status: updated.status, cancelledAt: updated.cancelledAt, cancelReason: updated.cancelReason })
}

// Bulk "ready for release": approval alone does not mean the assistance can be
// claimed (medicines may still need purchasing), so a case maker marks approved
// cases once they are actually available. That is when the client is texted.
export async function markReadyForRelease(req: Request, res: Response) {
  if (!req.user) throw new HttpError(401, 'Unauthorized')
  if (!userCanRelease(req.user)) throw new HttpError(403, 'Marking cases ready for release is not available for your account.')

  const { caseIds } = markReadyForReleaseSchema.parse(req.body)
  const uniqueIds = [...new Set(caseIds)]
  const allowedTypes = allowedCaseTypesForUser(req.user)
  const rows = await prisma.case.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true, caseNumber: true, status: true, assistanceType: true, isArchived: true, readyForReleaseAt: true },
  })
  const rowsById = new Map(rows.map((row) => [row.id, row]))

  const results: Array<{ id: string; caseNumber: string | null; outcome: string; sms: string | null }> = []
  for (const id of uniqueIds) {
    const row = rowsById.get(id)
    const base = { id, caseNumber: row?.caseNumber ?? null }
    if (!row || row.isArchived || (allowedTypes && !allowedTypes.includes(row.assistanceType))) {
      results.push({ ...base, outcome: 'not_found', sms: null })
      continue
    }
    if (row.status !== 'approved') {
      results.push({ ...base, outcome: 'not_approved', sms: null })
      continue
    }
    if (row.readyForReleaseAt) {
      // Already marked: never text the client twice for the same case.
      results.push({ ...base, outcome: 'already_marked', sms: null })
      continue
    }

    // Guarded update so two staff clicking at once cannot both send the text.
    const updated = await prisma.case.updateMany({
      where: { id, status: 'approved', readyForReleaseAt: null },
      data: { readyForReleaseAt: new Date(), readyForReleaseByName: req.user.name ?? null },
    })
    if (updated.count === 0) {
      results.push({ ...base, outcome: 'already_marked', sms: null })
      continue
    }
    const sms = await sendReadyForReleaseSms(id)
    results.push({ ...base, outcome: 'marked', sms })
  }

  const marked = results.filter((item) => item.outcome === 'marked')
  if (marked.length > 0) {
    await logAdminAudit(prisma, {
      actorId: req.user.id,
      action: 'case.ready_for_release',
      targetType: 'case',
      targetId: marked[0]!.id,
      summary: `Marked ${marked.length} case(s) ready for release`,
      details: { caseNumbers: marked.map((item) => item.caseNumber), smsSent: marked.filter((item) => item.sms === 'sent').length },
    })
  }

  res.json({
    marked: marked.length,
    smsSent: marked.filter((item) => item.sms === 'sent').length,
    smsSkipped: marked.filter((item) => item.sms !== 'sent').length,
    skipped: results.length - marked.length,
    results,
  })
}
