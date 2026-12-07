import { useEffect, useState } from 'react'
import { Outlet, useLocation, useNavigate, useParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../../../lib/api'
import { formatClientName, formatDateTime } from '../../../lib/utils'
import CaseStepper from '../../../components/CaseStepper'
import StatusBadge from '../../../components/ui/StatusBadge'
import { AlertTriangleIcon, ChevronLeftIcon, ClockIcon, FileTextIcon } from '../../../components/ui/Icons'
import CaseActionBar from './CaseActionBar'
import ReturnToEncodingModal from './ReturnToEncodingModal'
import ReviewerNotesCard from './ReviewerNotesCard'
import CaseCorrectionsCard from './CaseCorrectionsCard'
import ReassignCaseModal from './ReassignCaseModal'

const APPROVAL_NEXT = {
  for_review: 'recommending_approval',
  recommending_approval: 'for_approval',
  for_approval: 'approved',
}

const BASE_TABS = [
  { key: 'profile', label: 'Client Profile' },
  { key: 'case-study', label: 'Case Study' },
  { key: 'case-edit', label: 'Case Edit' },
  { key: 'reports', label: 'Reports' },
]

const TYPE_LABELS = {
  medicine: 'Medicine',
  hospital: 'Hospital',
  medical: 'Medical',
  eyeglass: 'Eyeglass',
  plain: 'Plain AICS',
  burial: 'Burial',
}

const TYPE_BADGE_CLASS = {
  medicine: 'badge-green',
  hospital: 'badge-blue',
  medical: 'badge-blue',
  eyeglass: 'badge-amber',
  plain: 'badge-slate',
  burial: 'badge-slate',
}

function statusLabel(status) {
  return (status || '').replace(/_/g, ' ')
}

export default function CaseDetailLayout() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()

  const [caseData, setCaseData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [returnToEncodingOpen, setReturnToEncodingOpen] = useState(false)
  const [reassignOpen, setReassignOpen] = useState(false)
  const [reassignLoading, setReassignLoading] = useState(false)
  const [syncingPreparer, setSyncingPreparer] = useState(false)
  const [employees, setEmployees] = useState([])
  const [employeesLoading, setEmployeesLoading] = useState(false)
  const permissions = caseData?.permissions ?? {}
  const canEdit = !!permissions.canEdit
  const canManageWorkflow = !!permissions.canManageWorkflow
  const readOnlyAccess = !!caseData && !canEdit
  const tabs = canEdit ? BASE_TABS : BASE_TABS.filter((tab) => tab.key === 'reports')

  useEffect(() => {
    let cancelled = false

    ;(async () => {
      try {
        const res = await api.get(`/cases/${id}`)
        if (!cancelled) {
          setCaseData(res.data)
        }
      } catch (err) {
        if (cancelled) return
        toast.error(err.response?.data?.message || 'Unable to access case')
        navigate('/cases')
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [id, navigate])

  useEffect(() => {
    if (location.pathname.endsWith('/requirements')) {
      navigate(`/cases/${id}/case-study`, { replace: true })
    }
  }, [id, location.pathname, navigate])

  useEffect(() => {
    if (!caseData) return

    const allowedTabKeys = new Set(tabs.map((tab) => tab.key))
    const currentTabKey = BASE_TABS.find((tab) => location.pathname.includes(`/cases/${id}/${tab.key}`))?.key

    if (!currentTabKey) return
    if (allowedTabKeys.has(currentTabKey)) return

    navigate(`/cases/${id}/reports`, { replace: true })
  }, [caseData, id, location.pathname, navigate, tabs])

  const workingSteps = ['intake', 'encoding']

  const transitionStatus = async (nextStatus, notes, preserveApprovals) => {
    if (!caseData) return
    setActionLoading(true)
    try {
      await api.patch(`/cases/${id}/status`, { status: nextStatus, notes, preserveApprovals })
      const refreshed = await api.get(`/cases/${id}`)
      setCaseData(refreshed.data)
      toast.success(`Case moved to ${statusLabel(nextStatus)}`)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update status')
    } finally {
      setActionLoading(false)
    }
  }

  const handleReturnToEncoding = async (reason, preserveApprovals) => {
    await transitionStatus('encoding', reason, preserveApprovals)
    setReturnToEncodingOpen(false)
  }

  const handleReject = async () => {
    const reason = window.prompt('Enter disapproval reason:')
    if (reason == null) return
    if (!reason.trim()) {
      toast.error('Disapproval reason is required')
      return
    }
    await transitionStatus('rejected', reason.trim())
  }

  const handleCancelCase = async () => {
    if (!caseData) return
    const reason = window.prompt('Enter reason for cancelling/voiding this case:')
    if (reason == null) return
    if (!reason.trim()) {
      toast.error('A cancellation reason is required')
      return
    }
    const confirmed = window.confirm(
      `Cancel case ${caseData.caseNumber}? This cannot be undone, and the case number will not be reused.`,
    )
    if (!confirmed) return
    setActionLoading(true)
    try {
      await api.patch(`/cases/${id}/cancel`, { reason: reason.trim() })
      const refreshed = await api.get(`/cases/${id}`)
      setCaseData(refreshed.data)
      toast.success('Case cancelled')
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to cancel case')
    } finally {
      setActionLoading(false)
    }
  }

  const handleSyncPreparerName = async () => {
    if (!window.confirm(`Print "${caseData.socialWorkerAccountName}" as the prepared-by name on this case? Use Transfer instead if "${caseData.socialWorkerName}" really prepared it.`)) return
    setSyncingPreparer(true)
    try {
      await api.patch(`/cases/${id}/sync-preparer-name`)
      const refreshed = await api.get(`/cases/${id}`)
      setCaseData(refreshed.data)
      toast.success('Prepared-by name now matches the case maker account.')
    } catch (err) {
      toast.error(err.response?.data?.message ?? 'Failed to update the prepared-by name')
    } finally {
      setSyncingPreparer(false)
    }
  }

  const openReassign = async () => {
    setReassignOpen(true)
    setEmployeesLoading(true)
    try {
      const { data } = await api.get('/users')
      const eligible = (data.users || []).filter((u) => u.isActive && (u.role === 'admin' || u.role === 'employee'))
      setEmployees(eligible)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load employees')
    } finally {
      setEmployeesLoading(false)
    }
  }

  const handleReassign = async (socialWorkerId) => {
    if (!caseData) return
    setReassignLoading(true)
    try {
      await api.patch(`/cases/${id}/reassign`, { socialWorkerId })
      const refreshed = await api.get(`/cases/${id}`)
      setCaseData(refreshed.data)
      toast.success('Case transferred')
      setReassignOpen(false)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to transfer case')
    } finally {
      setReassignLoading(false)
    }
  }

  const handleApprovalStage = async () => {
    if (!caseData) return
    const next = APPROVAL_NEXT[caseData.status]
    if (!next) return
    await transitionStatus(next)
  }

  const handleSubmitForReview = async () => {
    if (!caseData) return
    if (!caseData.readyForReview) {
      const blockerSummary = (caseData.blockers || []).map((blocker) => `- ${blocker}`).join('\n')
      const overrideReason = window.prompt(
        `This case is not ready for review.\n\n${blockerSummary}\n\nEnter an override reason to continue:`,
      )
      if (!overrideReason?.trim()) return
      await transitionStatus('for_review', overrideReason.trim())
      return
    }

    const confirmed = window.confirm(
      'Before submitting for review, please double-check all case study details, amounts, and attached information.\n\nProceed to submit this case for review?',
    )
    if (!confirmed) return
    await transitionStatus('for_review')
  }

  const handleUpdateCase = (updates) => {
    setCaseData((prev) => ({ ...prev, ...updates }))
  }

  const goToTab = (tabKey) => {
    navigate(`/cases/${id}/${tabKey}`)
  }

  const canClickStepperStep = (stepKey) => {
    if (!caseData || actionLoading || !canManageWorkflow) return false
    const currentIndex = workingSteps.indexOf(caseData.status)
    const targetIndex = workingSteps.indexOf(stepKey)
    if (currentIndex < 0 || targetIndex < 0) return false
    return targetIndex <= currentIndex
  }

  const handleStepperClick = async (targetStatus) => {
    if (!caseData || !canClickStepperStep(targetStatus) || targetStatus === caseData.status) return
    const currentIndex = workingSteps.indexOf(caseData.status)
    const targetIndex = workingSteps.indexOf(targetStatus)
    setActionLoading(true)
    try {
      for (let i = currentIndex - 1; i >= targetIndex; i -= 1) {
        await api.patch(`/cases/${id}/status`, {
          status: workingSteps[i],
          notes: 'Returned via workflow step navigation',
        })
      }
      const refreshed = await api.get(`/cases/${id}`)
      setCaseData(refreshed.data)
      toast.success(`Moved to ${statusLabel(targetStatus)}`)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to change step')
    } finally {
      setActionLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-32">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-brand-green border-t-transparent" />
      </div>
    )
  }

  if (!caseData) return null
  const activeTabKey = tabs.find((t) => location.pathname.includes(`/cases/${id}/${t.key}`))?.key ?? tabs[0]?.key ?? 'reports'

  return (
    <div className="animate-fade-in">
      <div className="mb-6">
        <div className="mb-4 flex items-center justify-between">
          <button onClick={() => navigate('/cases')} className="btn-ghost text-sm min-h-[44px]">
            <ChevronLeftIcon className="h-4 w-4" />
            Back to Cases
          </button>
        </div>
        <div>
          <p className="portal-kicker">Case File</p>
          <h1 className="font-mono text-2xl font-bold text-brand-primary">{caseData.caseNumber}</h1>
          {caseData.assistanceType === 'burial' && (
            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
              <p className="font-semibold text-slate-800">Beneficiary: {caseData.beneficiaryName || 'No deceased name recorded'}</p>
              <p className="mt-1 text-slate-500">
                Proxy / Requestor: {caseData.burialDetails?.conformeName || caseData.proxyName || formatClientName(caseData.client) || 'Not recorded'}
                {(caseData.burialDetails?.conformeRelationship || caseData.proxyRelationship) ? ` (${caseData.burialDetails?.conformeRelationship || caseData.proxyRelationship})` : ''}
              </p>
            </div>
          )}
          {caseData.assistanceType !== 'burial' && caseData.beneficiaryName && (
            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
              <p className="font-semibold text-slate-800">Beneficiary: {caseData.beneficiaryName}</p>
              <p className="mt-1 text-slate-500">
                Filed under {formatClientName(caseData.client)}'s profile
                {caseData.beneficiaryRequestorName ? ` by ${caseData.beneficiaryRequestorName}` : ''}
                {caseData.beneficiaryRequestorRelationship ? ` (${caseData.beneficiaryRequestorRelationship})` : ''}
              </p>
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusBadge status={caseData.status} />
            <span className={`badge ${TYPE_BADGE_CLASS[caseData.assistanceType] || 'badge-slate'}`}>
              {TYPE_LABELS[caseData.assistanceType] || caseData.assistanceType}
            </span>
            <span className="text-xs text-slate-400">SW: {caseData.socialWorkerName}</span>
            {permissions.canReassign && (
              <button onClick={openReassign} className="text-xs font-medium text-brand-green underline underline-offset-2">
                Transfer
              </button>
            )}
            {readOnlyAccess ? (
              <span className="inline-flex items-center rounded border border-slate-300 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                Read-only access
              </span>
            ) : null}
          </div>
          {permissions.canReassign && caseData.preparerNameMismatch && (
            <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p>
                <span className="font-semibold">Prepared-by name does not match the case maker account.</span>{' '}
                Printed name: <span className="font-medium">{caseData.socialWorkerName}</span>. Account (whose signature prints): <span className="font-medium">{caseData.socialWorkerAccountName}</span>.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={openReassign} className="portal-button-secondary px-3 py-1.5 text-xs">
                  Transfer to the right person
                </button>
                <button type="button" onClick={handleSyncPreparerName} disabled={syncingPreparer} className="portal-button-secondary px-3 py-1.5 text-xs disabled:opacity-50">
                  {syncingPreparer ? 'Saving...' : `Use ${caseData.socialWorkerAccountName}'s name`}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {(() => {
        // Workflow guidance sits beside the stepper: the next action, due date,
        // blockers and portal documents. Keyed on status so it animates in again
        // whenever the case moves to another stage.
        const isClosed = ['released', 'cancelled'].includes(caseData.status)
        const showDue = !!caseData.dueAt && !isClosed
        const blockers = caseData.blockers ?? []
        const portalDocs = caseData.portalApplicationDocuments ?? []
        const showNextAction = !isClosed && !!caseData.nextAction
        const hasGuidance = showDue || blockers.length > 0 || portalDocs.length > 0 || showNextAction
        const due = showDue ? formatDateTime(caseData.dueAt) : null
        const lines = []
        if (showNextAction) {
          lines.push(
            <p key="next" className="text-sm font-medium text-slate-800">{caseData.nextAction}</p>
          )
        }
        if (showDue) {
          lines.push(
            <p key="due" className={`flex items-center gap-1.5 text-sm ${caseData.overdue ? 'font-medium text-red-700' : 'text-slate-600'}`}>
              {caseData.overdue
                ? <AlertTriangleIcon className="h-4 w-4 shrink-0 motion-safe:animate-pulse" />
                : <ClockIcon className="h-4 w-4 shrink-0" />}
              <span>{caseData.overdue ? `Overdue since ${due}` : `Due ${due}`}</span>
            </p>
          )
        }
        if (blockers.length > 0) {
          lines.push(
            <p key="blockers" className="flex items-start gap-1.5 text-sm text-amber-800" title={blockers.join(' · ')}>
              <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="line-clamp-2">
                <span className="font-medium">{blockers.length} blocker{blockers.length === 1 ? '' : 's'}:</span> {blockers.join(' · ')}
              </span>
            </p>
          )
        }
        if (portalDocs.length > 0) {
          lines.push(
            <p key="portal" className="flex items-start gap-1.5 text-sm text-slate-600" title="Uploaded in the portal before the staff case was created">
              <FileTextIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="line-clamp-2">
                <span className="font-medium">Portal documents:</span> {portalDocs.map((document) => document.documentType).join(', ')}
              </span>
            </p>
          )
        }
        return (
          <div className="card mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
            <div className="min-w-0 lg:flex-initial">
              <CaseStepper
                status={caseData.status}
                onStepClick={handleStepperClick}
                isStepClickable={canClickStepperStep}
                steps={[
                  { key: 'intake', label: 'Client Profile' },
                  { key: 'encoding', label: 'Case Study' },
                  { key: 'for_review', label: 'For Review' },
                  { key: 'recommending_approval', label: 'Recommending' },
                  { key: 'for_approval', label: 'For Approval' },
                  { key: 'approved', label: 'Approved' },
                  { key: 'released', label: 'Released' },
                ]}
              />
            </div>
            {hasGuidance && (
              <div
                key={caseData.status}
                className="min-w-0 space-y-1.5 border-t border-slate-200 pt-3 lg:flex-1 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0"
              >
                <p className="text-xs font-semibold text-slate-500 motion-safe:animate-guide-in">Next step</p>
                {lines.map((line, index) => (
                  <div key={line.key} className="motion-safe:animate-guide-in" style={{ animationDelay: `${(index + 1) * 80}ms` }}>
                    {line}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })()}

      <ReviewerNotesCard caseData={caseData} />

      {(canManageWorkflow || permissions.canRelease || permissions.canReturnApproved || permissions.canCancel || caseData?.status === 'released' || caseData?.status === 'cancelled') ? (
        <CaseActionBar
          caseData={caseData}
          canManageWorkflow={canManageWorkflow}
          actionLoading={actionLoading}
          onTransition={transitionStatus}
          onReject={handleReject}
          onSubmitForReview={handleSubmitForReview}
          onApprovalStage={handleApprovalStage}
          onReturnToEncoding={() => setReturnToEncodingOpen(true)}
          onCancelCase={handleCancelCase}
        />
      ) : null}

      <CaseCorrectionsCard
        caseData={caseData}
        onCaseChanged={() => api.get(`/cases/${id}`).then((res) => setCaseData(res.data)).catch(() => {})}
      />

      <ReturnToEncodingModal
        isOpen={returnToEncodingOpen}
        caseData={caseData ?? {}}
        loading={actionLoading}
        onCancel={() => setReturnToEncodingOpen(false)}
        onConfirm={handleReturnToEncoding}
      />

      <ReassignCaseModal
        isOpen={reassignOpen}
        caseData={caseData ?? {}}
        employees={employees}
        employeesLoading={employeesLoading}
        loading={reassignLoading}
        onCancel={() => setReassignOpen(false)}
        onConfirm={handleReassign}
      />

      <div className="mb-4 overflow-x-auto">
        <div className="flex min-w-max gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => navigate(`/cases/${id}/${tab.key}`)}
              className={`min-w-[100px] rounded-lg px-5 py-2.5 min-h-[44px] text-sm font-medium transition-colors ${
                activeTabKey === tab.key
                  ? 'bg-white text-brand-primary shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <Outlet context={{ caseData, onUpdate: handleUpdateCase, actionLoading, readOnlyAccess, goToTab }} />
    </div>
  )
}



