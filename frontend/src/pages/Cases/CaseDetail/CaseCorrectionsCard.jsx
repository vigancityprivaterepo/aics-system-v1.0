import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../../../lib/api'
import { formatCurrency, formatDateTime } from '../../../lib/utils'
import { ChevronDownIcon, ChevronUpIcon, DownloadIcon, EditIcon, EyeIcon, TrashIcon, UploadIcon, XIcon } from '../../../components/ui/Icons'

const ACCEPT = '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg'

function fileSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function money(value) {
  return value == null ? 'none' : formatCurrency(Number(value))
}

async function fetchAttachmentBlob(caseId, attachment, download) {
  const res = await api.get(`/cases/${caseId}/attachments/${attachment.id}`, {
    params: download ? { download: 1 } : undefined,
    responseType: 'blob',
  })
  return new Blob([res.data], { type: attachment.mimeType })
}

function AmountCorrectionModal({ caseData, attachments, onClose, onSaved }) {
  const [amount, setAmount] = useState(caseData.amount ?? '')
  const [reason, setReason] = useState('')
  const [linked, setLinked] = useState([])
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)

  const oldAmount = caseData.amount == null ? null : Number(caseData.amount)
  const newAmount = Number(String(amount).replace(/,/g, ''))
  const amountValid = Number.isFinite(newAmount) && newAmount > 0
  const changed = amountValid && (oldAmount == null || Math.abs(newAmount - oldAmount) >= 0.005)
  const canContinue = changed && reason.trim().length >= 5
  const linkedDocs = attachments.filter((doc) => linked.includes(doc.id))

  const toggle = (id) => setLinked((ids) => (ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]))

  const save = async () => {
    setSaving(true)
    try {
      await api.patch(`/cases/${caseData.id}/amount`, { amount: newAmount, reason: reason.trim(), attachmentIds: linked })
      toast.success('Amount corrected.')
      onSaved()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to correct the amount.')
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={() => !saving && onClose()} aria-hidden="true" />
      <div className="relative w-full max-w-lg rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">{confirming ? 'Confirm amount correction' : 'Correct amount'}</h2>
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-600" title="Close">
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        {!confirming ? (
          <div className="space-y-4 px-6 py-5">
            <p className="text-sm text-slate-600">
              Current amount: <span className="font-semibold text-slate-900">{money(oldAmount)}</span>
            </p>
            <div>
              <label htmlFor="correct-amount" className="portal-label">New amount *</label>
              <input id="correct-amount" type="number" min="0.01" step="0.01" className="portal-input" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
              {amount !== '' && !amountValid && <p className="mt-1 text-xs text-red-600">Enter an amount greater than zero.</p>}
              {amountValid && !changed && <p className="mt-1 text-xs text-slate-500">This is the same as the current amount.</p>}
            </div>
            <div>
              <label htmlFor="correct-reason" className="portal-label">Reason *</label>
              <textarea id="correct-reason" rows={3} className="portal-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What was wrong and where the correct amount comes from" />
            </div>
            <div>
              <p className="portal-label">Supporting documents</p>
              {attachments.length === 0 ? (
                <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  No supporting document has been uploaded for this case. Ask the case maker to upload the receipt first, or continue without one.
                </p>
              ) : (
                <ul className="max-h-40 space-y-1 overflow-y-auto">
                  {attachments.map((doc) => (
                    <li key={doc.id}>
                      <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-50">
                        <input type="checkbox" className="accent-emerald-600" checked={linked.includes(doc.id)} onChange={() => toggle(doc.id)} />
                        <span className="truncate text-slate-800">{doc.originalName}</span>
                        <span className="shrink-0 text-xs text-slate-500">{formatDateTime(doc.uploadedAt)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3 px-6 py-5 text-sm">
            <p className="text-lg font-semibold text-slate-900">
              {money(oldAmount)} <span className="text-slate-500">→</span> {money(newAmount)}
            </p>
            <p className="text-slate-700"><span className="font-medium">Reason:</span> {reason.trim()}</p>
            <p className="text-slate-700">
              <span className="font-medium">Documents:</span>{' '}
              {linkedDocs.length ? linkedDocs.map((doc) => doc.originalName).join(', ') : 'none linked'}
            </p>
            {!linkedDocs.length && attachments.length > 0 && (
              <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
                This case has supporting documents, but none is linked to this correction.
              </p>
            )}
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-600">
              The case stays <span className="font-medium">{(caseData.status || '').replace(/_/g, ' ')}</span>. Signatures and the repeat-assistance cooldown are not changed. The change is recorded with your name.
            </p>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-4">
          {confirming ? (
            <>
              <button type="button" onClick={() => setConfirming(false)} disabled={saving} className="portal-button-secondary text-sm">Back</button>
              <button type="button" onClick={onClose} disabled={saving} className="portal-button-secondary text-sm">Cancel</button>
              <button type="button" onClick={save} disabled={saving} className="portal-button-primary text-sm">
                {saving ? 'Saving...' : 'Save correction'}
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={onClose} className="portal-button-secondary text-sm">Cancel</button>
              <button type="button" onClick={() => setConfirming(true)} disabled={!canContinue} className="portal-button-primary text-sm">Review</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

// One compact row: amount (with an admin "Correct" link), documents and upload.
// The document list and correction history open below it only when asked for.
export default function CaseCorrectionsCard({ caseData, onCaseChanged }) {
  const [data, setData] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [pendingFiles, setPendingFiles] = useState([])
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(false)
  // null = automatic: the list is shown whenever the case has documents.
  const [openChoice, setOpenChoice] = useState(null)
  const fileInput = useRef(null)
  const caseId = caseData?.id

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/cases/${caseId}/corrections`)
      setData(res.data)
    } catch {
      setData(null)
    }
  }, [caseId])

  useEffect(() => { if (caseId) load() }, [caseId, load])

  if (!data) return null
  const { attachments, corrections, permissions, limits } = data
  if (!attachments.length && !corrections.length && !permissions.canUpload && !permissions.canEditAmount) return null

  const docName = (id) => attachments.find((doc) => doc.id === id)?.originalName || 'removed document'
  const latestCorrection = corrections.find((row) => row.field === 'amount')
  const hasDetails = attachments.length > 0 || corrections.length > 0
  const open = openChoice ?? attachments.length > 0
  const uploadHint = `PDF, JPG or PNG, up to ${fileSize(limits.maxFileBytes)} each, ${limits.maxFilesPerUpload} files at a time`

  const resetPicker = () => {
    setPendingFiles([])
    setNote('')
    if (fileInput.current) fileInput.current.value = ''
  }

  const pickFiles = (fileList) => {
    const files = Array.from(fileList || [])
    if (!files.length) return
    if (files.length > limits.maxFilesPerUpload) {
      toast.error(`Upload at most ${limits.maxFilesPerUpload} files at a time.`)
      resetPicker()
      return
    }
    const tooBig = files.find((file) => file.size > limits.maxFileBytes)
    if (tooBig) {
      toast.error(`${tooBig.name} is larger than ${fileSize(limits.maxFileBytes)}.`)
      resetPicker()
      return
    }
    setPendingFiles(files)
  }

  const upload = async () => {
    const form = new FormData()
    pendingFiles.forEach((file) => form.append('files', file))
    if (note.trim()) form.append('note', note.trim())
    setUploading(true)
    try {
      await api.post(`/cases/${caseId}/attachments`, form, { timeout: 120000 })
      toast.success(pendingFiles.length === 1 ? 'Document uploaded.' : `${pendingFiles.length} documents uploaded.`)
      resetPicker()
      setOpenChoice(true)
      await load()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Upload failed.')
    } finally {
      setUploading(false)
    }
  }

  const view = async (doc) => {
    const tab = window.open('', '_blank')
    try {
      const url = URL.createObjectURL(await fetchAttachmentBlob(caseId, doc, false))
      if (tab) tab.location.href = url
      else window.open(url, '_blank')
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch {
      tab?.close()
      toast.error('Could not open the document.')
    }
  }

  const download = async (doc) => {
    try {
      const url = URL.createObjectURL(await fetchAttachmentBlob(caseId, doc, true))
      const link = document.createElement('a')
      link.href = url
      link.download = doc.originalName
      link.click()
      URL.revokeObjectURL(url)
    } catch {
      toast.error('Could not download the document.')
    }
  }

  const remove = async (doc) => {
    if (!window.confirm(`Remove "${doc.originalName}" from this case?\n\nIt stays in the correction history if a correction cited it.`)) return
    try {
      await api.delete(`/cases/${caseId}/attachments/${doc.id}`)
      toast.success('Document removed.')
      await load()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to remove the document.')
    }
  }

  return (
    <div className="card mb-4 py-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <div className="flex items-center gap-2">
          <span className="text-slate-500">Amount</span>
          <span className="font-semibold text-slate-900">{money(caseData.amount)}</span>
          {latestCorrection && (
            <span
              className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800"
              title={`Was ${money(latestCorrection.oldValue)}. Corrected by ${latestCorrection.changedByName || 'an administrator'} on ${formatDateTime(latestCorrection.changedAt)}.`}
            >
              corrected
            </span>
          )}
          {permissions.canEditAmount && (
            <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm hover:bg-red-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-1">
              <EditIcon className="h-3.5 w-3.5" />
              Correct amount
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          {hasDetails ? (
            <button type="button" onClick={() => setOpenChoice(!open)} aria-expanded={open} className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900">
              Documents ({attachments.length}){corrections.length ? ` · History (${corrections.length})` : ''}
              {open ? <ChevronUpIcon className="h-4 w-4" /> : <ChevronDownIcon className="h-4 w-4" />}
            </button>
          ) : (
            <span className="text-slate-500">Documents (0)</span>
          )}
          {permissions.canUpload && (
            <>
              <input ref={fileInput} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => pickFiles(e.target.files)} />
              <button type="button" onClick={() => fileInput.current?.click()} disabled={uploading} title={uploadHint} className="inline-flex items-center gap-1 rounded-md bg-brand-green px-2.5 py-1 text-xs font-semibold text-white shadow-sm hover:bg-brand-teal focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-1 disabled:opacity-50">
                <UploadIcon className="h-3.5 w-3.5" />
                Upload documents
              </button>
            </>
          )}
        </div>
      </div>

      {pendingFiles.length > 0 && (
        <div className="mt-3 flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 sm:flex-row sm:items-center">
          <p className="truncate text-xs text-slate-600 sm:max-w-xs" title={pendingFiles.map((file) => file.name).join(', ')}>
            {pendingFiles.length === 1 ? pendingFiles[0].name : `${pendingFiles.length} files`}
          </p>
          <input
            type="text"
            maxLength={500}
            className="portal-input py-1.5 text-sm sm:flex-1"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a note (optional)"
            autoFocus
          />
          <div className="flex gap-2">
            <button type="button" onClick={resetPicker} disabled={uploading} className="portal-button-secondary px-3 py-1.5 text-xs">Cancel</button>
            <button type="button" onClick={upload} disabled={uploading} className="portal-button-primary px-3 py-1.5 text-xs">{uploading ? 'Uploading...' : 'Upload'}</button>
          </div>
        </div>
      )}

      {data.signedGlPredatesCorrection && (
        <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          The signed guarantee letter on file was uploaded before the latest amount correction and shows the old amount.
        </p>
      )}

      {open && hasDetails && (
        <div className="mt-3 border-t border-slate-200 pt-2">
          {attachments.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {attachments.map((doc) => (
                <li key={doc.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-800">{doc.originalName}</p>
                    <p className="text-xs text-slate-500">
                      {fileSize(doc.sizeBytes)} · {doc.uploadedByName || 'Unknown'} · {formatDateTime(doc.uploadedAt)}
                      {doc.note ? ` · ${doc.note}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button type="button" onClick={() => view(doc)} title="View" className="flex h-8 w-8 items-center justify-center rounded text-sky-700 hover:bg-sky-50"><EyeIcon className="h-4 w-4" /></button>
                    <button type="button" onClick={() => download(doc)} title="Download" className="flex h-8 w-8 items-center justify-center rounded text-emerald-700 hover:bg-emerald-50"><DownloadIcon className="h-4 w-4" /></button>
                    {permissions.canDelete && (
                      <button type="button" onClick={() => remove(doc)} title="Remove" className="flex h-8 w-8 items-center justify-center rounded text-red-600 hover:bg-red-50"><TrashIcon className="h-4 w-4" /></button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {corrections.length > 0 && (
            <div className={attachments.length ? 'mt-2 border-t border-slate-100 pt-2' : ''}>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Correction history</p>
              <ul className="divide-y divide-slate-100">
                {corrections.map((row) => (
                  <li key={row.id} className="py-1.5 text-sm">
                    <p className="text-slate-900">
                      {money(row.oldValue)} → <span className="font-semibold">{money(row.newValue)}</span>
                      <span className="text-slate-600"> · {row.reason}</span>
                    </p>
                    <p className="text-xs text-slate-500">
                      {row.changedByName || 'Administrator'} · {formatDateTime(row.changedAt)} · while {row.caseStatus.replace(/_/g, ' ')}
                      {row.attachmentIds.length ? ` · ${row.attachmentIds.map(docName).join(', ')}` : ' · no document linked'}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {editing && (
        <AmountCorrectionModal
          caseData={caseData}
          attachments={attachments}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false)
            await load()
            onCaseChanged?.()
          }}
        />
      )}
    </div>
  )
}
