import { ArrowRightIcon, CheckCircleIcon, XIcon } from '../../../components/ui/Icons'
import { formatDate, formatDateTime } from '../../../lib/utils'

const APPROVAL_FLOW = ['for_review', 'recommending_approval', 'for_approval']
const APPROVAL_BUTTON_LABEL = {
  for_review: 'Approve Review',
  recommending_approval: 'Recommend Approval',
  for_approval: 'Final Approve',
}

export default function CaseActionBar({
  caseData,
  canManageWorkflow,
  actionLoading,
  onTransition,
  onReject,
  onSubmitForReview,
  onApprovalStage,
  onReturnToEncoding,
  onCancelCase,
}) {
  const { status } = caseData
  const blockerCount = caseData.blockers?.length || 0
  const canRelease = !!caseData.permissions?.canRelease
  // Admin-only and destructive, so it is outlined rather than solid red, which
  // would make it look like the Disapproved decision next to it.
  const cancelButton = caseData.permissions?.canCancel && onCancelCase ? (
    <button
      onClick={onCancelCase}
      disabled={actionLoading}
      className="portal-button-secondary border-red-300 text-sm text-red-700 hover:bg-red-50"
    >
      Cancel / Void
    </button>
  ) : null
  const rejectionApproval = Object.values(caseData.approvals ?? {}).find((approval) => approval?.action === 'rejected')

  if (status === 'released') {
    if (!caseData.releasedAt) return null
    return (
      <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm">
        <CheckCircleIcon className="h-4 w-4 shrink-0 text-emerald-600" />
        <span className="font-semibold text-emerald-800">Released</span>
        <span className="text-slate-700">{formatDateTime(caseData.releasedAt)}</span>
        {caseData.releasedByName && <span className="text-slate-500">by {caseData.releasedByName}</span>}
        {cancelButton && (
          <button
            onClick={onCancelCase}
            disabled={actionLoading}
            className="ml-auto text-xs font-medium text-red-700 underline-offset-2 hover:underline disabled:opacity-50"
          >
            Cancel / Void
          </button>
        )}
      </div>
    )
  }

  if (status === 'cancelled') {
    return (
      <div className="card mb-4 flex items-center gap-3 border-l-4 border-red-600">
        <div className="text-sm">
          <p className="font-semibold text-slate-800">
            Cancelled{caseData.cancelledAt ? ` on ${formatDateTime(caseData.cancelledAt)}` : ''}
            {caseData.cancelledByName ? ` by ${caseData.cancelledByName}` : ''}
          </p>
          <p className="mt-1 whitespace-pre-wrap text-slate-600">
            Reason: {caseData.cancelReason || 'No reason was recorded.'}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            This case number stays retired — it will not be reused for a new case.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="card mb-4 flex flex-wrap items-center gap-2">
      {status === 'rejected' && (
        <>
          <div className="w-full text-sm">
            <p className="text-slate-600">This case was disapproved. Re-open it to return to encoding and correct any issues.</p>
            {rejectionApproval && (
              <div className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
                <p className="font-semibold text-red-800">
                  Disapproval findings
                  {rejectionApproval.actedByName ? ` — ${rejectionApproval.actedByName}` : ''}
                  {rejectionApproval.actedAt ? ` (${formatDate(rejectionApproval.actedAt)})` : ''}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-red-700">{rejectionApproval.notes || 'No reason was provided.'}</p>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canManageWorkflow && (
              <button
                onClick={() => onTransition('encoding')}
                disabled={actionLoading}
                className="portal-button-secondary text-sm"
              >
                {actionLoading ? 'Reopening...' : 'Re-open Case'}
              </button>
            )}
            {cancelButton}
          </div>
        </>
      )}
      {canManageWorkflow && status === 'intake' && (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => onTransition('encoding')}
              disabled={actionLoading}
              className="portal-button-primary text-sm"
            >
              {actionLoading ? 'Saving...' : 'Continue to Case Study'}
              <ArrowRightIcon className="h-4 w-4" />
            </button>
            {cancelButton}
          </div>
        </>
      )}

      {canManageWorkflow && status === 'encoding' && (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={onSubmitForReview}
              disabled={actionLoading}
              className="portal-button-primary text-sm"
              title={caseData.readyForReview ? undefined : `${blockerCount} blocker${blockerCount === 1 ? '' : 's'} not resolved; an override reason is required.`}
            >
              {actionLoading ? 'Submitting...' : caseData.readyForReview ? 'Submit for Review' : 'Submit with Override'}
              <ArrowRightIcon className="h-4 w-4" />
            </button>
            <button
              onClick={() => onTransition('intake')}
              disabled={actionLoading}
              className="portal-button-secondary text-sm"
            >
              Back to Client Profile
            </button>
            {cancelButton}
          </div>
        </>
      )}

      {canManageWorkflow && APPROVAL_FLOW.includes(status) && (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={onApprovalStage}
              disabled={actionLoading}
              className="portal-button-primary text-sm"
            >
              {actionLoading ? 'Approving...' : (APPROVAL_BUTTON_LABEL[status] || 'Approve')}
              <ArrowRightIcon className="h-4 w-4" />
            </button>
            <button
              onClick={onReject}
              disabled={actionLoading}
              className="portal-button-red text-sm"
            >
              <XIcon className="h-4 w-4" />
              Disapproved
            </button>
            <button
              onClick={onReturnToEncoding}
              disabled={actionLoading}
              className="portal-button-secondary text-sm"
            >
              Return to Encoding
            </button>
            {cancelButton}
          </div>
        </>
      )}

      {status === 'approved' && (
        <>
          {!canRelease && (
            <p className="text-sm text-slate-600">Awaiting release by an administrative employee.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {canRelease && (
              <button
                onClick={() => onTransition('released')}
                disabled={actionLoading}
                className="portal-button-primary text-sm"
              >
                {actionLoading ? 'Releasing...' : 'Mark as Released'}
                <ArrowRightIcon className="h-4 w-4" />
              </button>
            )}
            {caseData.permissions?.canReturnApproved && (
              <button
                onClick={onReturnToEncoding}
                disabled={actionLoading}
                className="portal-button-secondary text-sm"
              >
                Return to Encoding
              </button>
            )}
            {cancelButton}
          </div>
        </>
      )}
    </div>
  )
}
