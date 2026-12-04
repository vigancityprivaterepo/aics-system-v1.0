import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { NextFunction, Request, Response } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { prisma } from '../utils/prisma.js'
import { HttpError } from '../utils/httpError.js'
import { currencyFromDb, parseCurrencyAmount, roundCurrency } from '../utils/currency.js'
import { assertCaseReadable, paramId } from '../services/caseService.js'
import { removeStoredUpload, validateStoredUpload } from '../services/uploadValidation.js'
import { caseAttachmentAbsolutePath, caseAttachmentDirectory } from '../services/storageService.js'
import { logAdminAudit } from '../services/adminAuditService.js'

const MAX_FILE_BYTES = 10 * 1024 * 1024
const MAX_FILES_PER_UPLOAD = 5
const EXTENSION_BY_MIME: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
}

const attachmentUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, caseAttachmentDirectory()),
    // Random names: the original name is kept in the database only.
    filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.upload`),
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES_PER_UPLOAD },
})

// multer reports a too-large file or too many files as its own error type,
// which would otherwise surface as a generic 500.
export function receiveCaseAttachments(req: Request, res: Response, next: NextFunction) {
  attachmentUpload.array('files', MAX_FILES_PER_UPLOAD)(req, res, (err: unknown) => {
    if (!err) return next()
    if (err instanceof multer.MulterError) {
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? 'Each file must be 10 MB or smaller.'
        : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE'
          ? `Upload at most ${MAX_FILES_PER_UPLOAD} files at a time.`
          : 'The upload could not be read.'
      return next(new HttpError(400, message))
    }
    next(err)
  })
}

type CaseAccessRow = { id: string; caseNumber: string | null; status: any; socialWorkerId: string | null; assistanceType: any }

async function loadCase(caseId: string): Promise<CaseAccessRow> {
  const row = await prisma.case.findUnique({
    where: { id: caseId },
    select: { id: true, caseNumber: true, status: true, socialWorkerId: true, assistanceType: true },
  })
  if (!row) throw new HttpError(404, 'Case not found')
  return row
}

function isAdmin(user: Express.AuthUser | undefined) {
  return user?.role === 'admin'
}

// Supporting documents are uploaded by the case's own case maker (admins too).
function canUploadAttachments(caseRow: CaseAccessRow, user: Express.AuthUser | undefined) {
  if (!user || caseRow.status === 'cancelled') return false
  return isAdmin(user) || (!!caseRow.socialWorkerId && caseRow.socialWorkerId === user.id)
}

function canEditAmount(caseRow: CaseAccessRow, user: Express.AuthUser | undefined) {
  return isAdmin(user) && caseRow.status !== 'cancelled'
}

function serializeAttachment(row: any) {
  return {
    id: row.id,
    originalName: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    note: row.note ?? null,
    uploadedByName: row.uploadedByName ?? null,
    uploadedAt: row.uploadedAt.toISOString(),
  }
}

function serializeCorrection(row: any) {
  return {
    id: row.id,
    field: row.field,
    oldValue: row.oldValue,
    newValue: row.newValue,
    reason: row.reason,
    attachmentIds: row.attachmentIds ?? [],
    caseStatus: row.caseStatus,
    changedByName: row.changedByName ?? null,
    changedAt: row.changedAt.toISOString(),
  }
}

export async function getCaseCorrections(req: Request, res: Response) {
  const caseRow = await loadCase(paramId(req.params.id))
  assertCaseReadable(caseRow, req.user, 'Supporting documents')

  const [attachments, corrections, signedGl] = await Promise.all([
    prisma.caseAttachment.findMany({ where: { caseId: caseRow.id, deletedAt: null }, orderBy: { uploadedAt: 'desc' } }),
    prisma.caseFieldCorrection.findMany({ where: { caseId: caseRow.id }, orderBy: { changedAt: 'desc' } }),
    prisma.case.findUnique({
      where: { id: caseRow.id },
      select: {
        burialDetails: { select: { glUploadedAt: true } },
        hospitalDetails: { select: { glUploadedAt: true } },
        medicalDetails: { select: { glUploadedAt: true } },
        eyeglassDetails: { select: { glUploadedAt: true } },
      },
    }),
  ])

  // A signed guarantee letter uploaded before the latest amount correction shows
  // the old amount; it is kept as the record of what was signed.
  const glUploadedAt = signedGl?.burialDetails?.glUploadedAt ?? signedGl?.hospitalDetails?.glUploadedAt
    ?? signedGl?.medicalDetails?.glUploadedAt ?? signedGl?.eyeglassDetails?.glUploadedAt ?? null
  const latestAmountCorrection = corrections.find((row) => row.field === 'amount')
  const signedGlPredatesCorrection = !!glUploadedAt && !!latestAmountCorrection && glUploadedAt < latestAmountCorrection.changedAt

  res.json({
    attachments: attachments.map(serializeAttachment),
    corrections: corrections.map(serializeCorrection),
    signedGlPredatesCorrection,
    permissions: {
      canUpload: canUploadAttachments(caseRow, req.user),
      canDelete: isAdmin(req.user),
      canEditAmount: canEditAmount(caseRow, req.user),
    },
    limits: { maxFileBytes: MAX_FILE_BYTES, maxFilesPerUpload: MAX_FILES_PER_UPLOAD },
  })
}

export async function uploadCaseAttachments(req: Request, res: Response) {
  const files = (req.files as Express.Multer.File[] | undefined) ?? []
  const removeAll = () => Promise.all(files.map((file) => removeStoredUpload(file)))

  try {
    if (files.length === 0) throw new HttpError(400, 'Choose at least one file to upload.')
    const caseRow = await loadCase(paramId(req.params.id))
    assertCaseReadable(caseRow, req.user, 'Supporting documents')
    if (!canUploadAttachments(caseRow, req.user)) {
      throw new HttpError(403, caseRow.status === 'cancelled'
        ? 'Documents cannot be added to a cancelled case.'
        : 'Only the case maker of this case or an administrator can upload supporting documents.')
    }
    const note = z.string().trim().max(500).optional().parse(req.body?.note) || null

    const prepared: Array<{ file: Express.Multer.File; mimeType: string; storedName: string; sha256: string }> = []
    for (const file of files) {
      const { detectedMimeType } = await validateStoredUpload(file, 'caseAttachment')
      const storedName = `${path.basename(file.filename, '.upload')}${EXTENSION_BY_MIME[detectedMimeType] ?? ''}`
      const sha256 = crypto.createHash('sha256').update(await fs.promises.readFile(file.path)).digest('hex')
      prepared.push({ file, mimeType: detectedMimeType, storedName, sha256 })
    }
    for (const item of prepared) {
      await fs.promises.rename(item.file.path, caseAttachmentAbsolutePath(item.storedName))
      item.file.path = caseAttachmentAbsolutePath(item.storedName)
    }

    const created = await prisma.$transaction(async (tx) => {
      const rows = []
      for (const item of prepared) {
        rows.push(await tx.caseAttachment.create({
          data: {
            caseId: caseRow.id,
            originalName: item.file.originalname.slice(0, 255),
            storedName: item.storedName,
            mimeType: item.mimeType,
            sizeBytes: item.file.size,
            sha256: item.sha256,
            note,
            uploadedById: req.user?.id ?? null,
            uploadedByName: req.user?.name ?? null,
          },
        }))
      }
      await logAdminAudit(tx, {
        actorId: req.user?.id,
        action: 'case.attachment.upload',
        targetType: 'case',
        targetId: caseRow.id,
        summary: `Uploaded ${rows.length} supporting document(s) to ${caseRow.caseNumber ?? caseRow.id}`.slice(0, 255),
        details: { attachmentIds: rows.map((row) => row.id) },
      })
      return rows
    })

    res.status(201).json({ attachments: created.map(serializeAttachment) })
  } catch (error) {
    await removeAll()
    throw error
  }
}

export async function downloadCaseAttachment(req: Request, res: Response) {
  const caseRow = await loadCase(paramId(req.params.id))
  assertCaseReadable(caseRow, req.user, 'Supporting documents')
  const attachment = await prisma.caseAttachment.findFirst({
    where: { id: paramId(req.params.attachmentId), caseId: caseRow.id, deletedAt: null },
  })
  if (!attachment) throw new HttpError(404, 'Document not found')

  const filePath = caseAttachmentAbsolutePath(attachment.storedName)
  if (!fs.existsSync(filePath)) throw new HttpError(404, 'The stored file is missing.')

  const disposition = req.query.download === '1' ? 'attachment' : 'inline'
  const safeName = attachment.originalName.replace(/["\\\r\n]/g, '_')
  res.setHeader('Content-Type', attachment.mimeType)
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`)
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  fs.createReadStream(filePath).pipe(res)
}

export async function deleteCaseAttachment(req: Request, res: Response) {
  if (!isAdmin(req.user)) throw new HttpError(403, 'Only an administrator can remove supporting documents.')
  const caseRow = await loadCase(paramId(req.params.id))
  const attachment = await prisma.caseAttachment.findFirst({
    where: { id: paramId(req.params.attachmentId), caseId: caseRow.id, deletedAt: null },
  })
  if (!attachment) throw new HttpError(404, 'Document not found')

  // Hidden, not erased: a correction may cite this file as its evidence.
  await prisma.$transaction(async (tx) => {
    await tx.caseAttachment.update({
      where: { id: attachment.id },
      data: { deletedAt: new Date(), deletedById: req.user?.id ?? null, deletedByName: req.user?.name ?? null },
    })
    await logAdminAudit(tx, {
      actorId: req.user?.id,
      action: 'case.attachment.remove',
      targetType: 'case',
      targetId: caseRow.id,
      summary: `Removed supporting document "${attachment.originalName}" from ${caseRow.caseNumber ?? caseRow.id}`.slice(0, 255),
      details: { attachmentId: attachment.id },
    })
  })
  res.status(204).send()
}

const amountCorrectionSchema = z.object({
  amount: z.union([z.number(), z.string()]),
  reason: z.string().trim().min(5, 'Give a reason of at least 5 characters.').max(2000),
  attachmentIds: z.array(z.guid()).max(20).default([]),
})

function amountText(value: number | null) {
  return value == null ? null : value.toFixed(2)
}

// Corrects the amount without moving the case: status, signatures, release
// readiness and the assessment date (which drives the repeat-assistance
// cooldown) are left untouched.
export async function correctCaseAmount(req: Request, res: Response) {
  if (!isAdmin(req.user)) throw new HttpError(403, 'Only an administrator can correct the amount.')
  const body = amountCorrectionSchema.parse(req.body)
  const newAmount = parseCurrencyAmount(body.amount)
  if (!(newAmount > 0)) throw new HttpError(400, 'Amount must be greater than zero.')

  const current = await prisma.case.findUnique({
    where: { id: paramId(req.params.id) },
    include: { medicines: { select: { totalPrice: true } } },
  })
  if (!current) throw new HttpError(404, 'Case not found')
  if (current.status === 'cancelled') throw new HttpError(400, 'A cancelled case cannot be corrected.')

  const oldAmount = current.amount == null ? null : currencyFromDb(current.amount)
  if (oldAmount != null && Math.abs(oldAmount - newAmount) < 0.005) {
    throw new HttpError(400, 'The new amount is the same as the current amount.')
  }

  const attachmentIds = [...new Set(body.attachmentIds)]
  if (attachmentIds.length > 0) {
    const found = await prisma.caseAttachment.count({ where: { id: { in: attachmentIds }, caseId: current.id, deletedAt: null } })
    if (found !== attachmentIds.length) throw new HttpError(400, 'One of the linked documents does not belong to this case.')
  }

  const auditFlags = {
    ...(current.auditFlags && typeof current.auditFlags === 'object' && !Array.isArray(current.auditFlags)
      ? current.auditFlags as Record<string, unknown>
      : {}),
  }
  if (current.assistanceType === 'medicine') {
    // The medicine lines stay as encoded; only the total changes.
    const medicineTotal = roundCurrency(current.medicines.reduce((sum, item) => sum + currencyFromDb(item.totalPrice), 0))
    const mismatch = Math.abs(newAmount - medicineTotal) > 0.01
    auditFlags.manual_amount_override = mismatch
    auditFlags.computed_total = medicineTotal
    if (mismatch) {
      auditFlags.override_reason = body.reason
      auditFlags.override_by = req.user?.id ?? null
      auditFlags.override_at = new Date().toISOString()
    }
  }

  const correction = await prisma.$transaction(async (tx) => {
    // Matches on the old amount so two admins editing at once cannot overwrite
    // each other without seeing the first change.
    const updated = await tx.case.updateMany({
      where: { id: current.id, amount: current.amount, status: { not: 'cancelled' } },
      data: { amount: newAmount, auditFlags: auditFlags as any },
    })
    if (updated.count === 0) throw new HttpError(409, 'The case changed while you were editing. Refresh and try again.')

    const row = await tx.caseFieldCorrection.create({
      data: {
        caseId: current.id,
        field: 'amount',
        oldValue: amountText(oldAmount),
        newValue: amountText(newAmount),
        reason: body.reason,
        attachmentIds,
        caseStatus: current.status,
        changedById: req.user?.id ?? null,
        changedByName: req.user?.name ?? null,
      },
    })
    await logAdminAudit(tx, {
      actorId: req.user?.id,
      action: 'case.amount.correct',
      targetType: 'case',
      targetId: current.id,
      summary: `Corrected amount of ${current.caseNumber ?? current.id}: ${amountText(oldAmount) ?? 'none'} -> ${amountText(newAmount)}`.slice(0, 255),
      details: { correctionId: row.id, oldAmount, newAmount, reason: body.reason, attachmentIds, status: current.status },
    })
    return row
  })

  res.json({ amount: newAmount, correction: serializeCorrection(correction) })
}
