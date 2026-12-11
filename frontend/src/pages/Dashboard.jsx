import { useState, useEffect, useMemo, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer,
} from 'recharts'
import api from '../lib/api'
import { formatDate } from '../lib/utils'
import { launchModule, openCase, useModuleReturn } from '../lib/moduleLaunch'
import { useAuthStore } from '../store/authStore'
import StatusBadge from '../components/ui/StatusBadge'
import {
  FolderIcon,
  UsersIcon,
  PillIcon,
  CrossIcon,
  HospitalIcon,
  HeadstonIcon,
  GlassesIcon,
  FileTextIcon,
  ArrowRightIcon,
  ClockIcon,
} from '../components/ui/Icons'

const TYPE_META = {
  medicine: {
    label: 'Medicine',
    Icon: PillIcon,
    statColor: 'text-brand-green',
    badgeClass: 'badge-green',
    chartColor: '#10b981',
    gradientId: 'dashboard-medicine',
  },
  medical: {
    label: 'Medical',
    Icon: CrossIcon,
    statColor: 'text-blue-600',
    badgeClass: 'badge-blue',
    chartColor: '#2563eb',
    gradientId: 'dashboard-medical',
  },
  hospital: {
    label: 'Hospital',
    Icon: HospitalIcon,
    statColor: 'text-violet-600',
    badgeClass: 'badge-blue',
    chartColor: '#7c3aed',
    gradientId: 'dashboard-hospital',
  },
  burial: {
    label: 'Burial',
    Icon: HeadstonIcon,
    statColor: 'text-slate-600',
    badgeClass: 'badge-slate',
    chartColor: '#475569',
    gradientId: 'dashboard-burial',
  },
  eyeglass: {
    label: 'Eyeglass',
    Icon: GlassesIcon,
    statColor: 'text-amber-600',
    badgeClass: 'badge-amber',
    chartColor: '#d97706',
    gradientId: 'dashboard-eyeglass',
  },
  plain: {
    label: 'Plain AICS',
    Icon: FileTextIcon,
    statColor: 'text-teal-600',
    badgeClass: 'badge-teal',
    chartColor: '#0d9488',
    gradientId: 'dashboard-plain',
  },
}

const DASHBOARD_TYPE_ORDER = ['medicine', 'medical', 'hospital', 'burial', 'eyeglass', 'plain']
const PRIMARY_TYPE_CARDS = ['medicine', 'medical', 'hospital', 'burial', 'plain']

const MOCK_STATS = {
  todayCases: 12,
  weekCases: 47,
  monthCases: 183,
  pendingRequirements: 14,
  totalCases: 1249,
  byType: { medicine: 127, medical: 36, hospital: 24, burial: 56, eyeglass: 9 },
  byStatus: {
    intake: 14,
    encoding: 12,
    for_review: 6,
    recommending_approval: 2,
    for_approval: 1,
    approved: 31,
    released: 112,
    rejected: 4,
  },
}

const MOCK_CHARTS = {
  monthly: [
    { month: 'Nov', medicine: 28, medical: 7, hospital: 4, burial: 11, eyeglass: 1 },
    { month: 'Dec', medicine: 31, medical: 8, hospital: 5, burial: 14, eyeglass: 2 },
    { month: 'Jan', medicine: 35, medical: 9, hospital: 6, burial: 12, eyeglass: 2 },
    { month: 'Feb', medicine: 29, medical: 6, hospital: 5, burial: 16, eyeglass: 1 },
    { month: 'Mar', medicine: 42, medical: 10, hospital: 7, burial: 18, eyeglass: 2 },
    { month: 'Apr', medicine: 22, medical: 5, hospital: 4, burial: 8, eyeglass: 1 },
  ],
  topBarangays: [
    { name: 'Poblacion', cases: 28 },
    { name: 'Barangay 1', cases: 21 },
    { name: 'Barangay 2', cases: 19 },
    { name: 'Tamag', cases: 17 },
    { name: 'Barangay 5', cases: 14 },
  ],
}

const MOCK_RECENT_CASES = [
  { id: '1', caseNumber: 'AICS-2026-04-000183', clientName: 'Santos, Maria', assistanceType: 'medicine', status: 'encoding', dateOfAssessment: '2026-04-19' },
  { id: '2', caseNumber: 'AICS-2026-04-000182', clientName: 'Reyes, Jose', assistanceType: 'burial', status: 'for_review', dateOfAssessment: '2026-04-19' },
  { id: '3', caseNumber: 'AICS-2026-04-000181', clientName: 'Cruz, Ana', assistanceType: 'medical', status: 'approved', dateOfAssessment: '2026-04-18' },
  { id: '4', caseNumber: 'AICS-2026-04-000180', clientName: 'Garcia, Pedro', assistanceType: 'hospital', status: 'released', dateOfAssessment: '2026-04-18' },
  { id: '5', caseNumber: 'AICS-2026-04-000179', clientName: 'Dela Cruz, Rosa', assistanceType: 'medicine', status: 'encoding', dateOfAssessment: '2026-04-17' },
  { id: '6', caseNumber: 'AICS-2026-04-000178', clientName: 'Bautista, Carlos', assistanceType: 'eyeglass', status: 'released', dateOfAssessment: '2026-04-17' },
]

function normalizeTypeCounts(byType) {
  if (!byType) {
    return Object.fromEntries(DASHBOARD_TYPE_ORDER.map((type) => [type, 0]))
  }

  if (Array.isArray(byType)) {
    return DASHBOARD_TYPE_ORDER.reduce((acc, type) => {
      const row = byType.find((entry) => entry?.type === type || entry?.assistanceType === type)
      acc[type] = Number(row?.count ?? row?._count?._all ?? 0)
      return acc
    }, {})
  }

  return DASHBOARD_TYPE_ORDER.reduce((acc, type) => {
    acc[type] = Number(byType[type] ?? 0)
    return acc
  }, {})
}

function normalizeMonthlyData(monthly) {
  const rows = (monthly || []).map((row) => {
    const normalized = { month: row?.month ?? '' }
    for (const type of DASHBOARD_TYPE_ORDER) {
      normalized[type] = Number(row?.[type] ?? 0)
    }
    return normalized
  })
  // Drop leading months where every type is zero
  const firstDataIdx = rows.findIndex((row) => DASHBOARD_TYPE_ORDER.some((t) => row[t] > 0))
  return firstDataIdx >= 0 ? rows.slice(firstDataIdx) : rows
}

function getTypeMeta(type) {
  return TYPE_META[type] ?? {
    label: type || 'Unknown',
    Icon: FolderIcon,
    statColor: 'text-slate-600',
    badgeClass: 'badge-slate',
    chartColor: '#64748b',
    gradientId: `dashboard-${type || 'unknown'}`,
  }
}

const PERIOD_OPTIONS = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
]

const PERIOD_KICKER = {
  day: 'Daily Trend',
  week: 'Weekly Trend',
  month: 'Monthly Trend',
  year: 'Yearly Trend',
}

const QUEUE_META = {
  needs_intake: { label: 'Needs Intake', query: 'queue=needs_intake', fill: '#64748b', color: 'text-slate-700 bg-slate-50' },
  needs_encoding: { label: 'Needs Encoding', query: 'queue=needs_encoding', fill: '#2563eb', color: 'text-blue-700 bg-blue-50' },
  ready_for_review: { label: 'Ready for Review', query: 'queue=ready_for_review', fill: '#0e7490', color: 'text-[#0f2d52] bg-slate-100' },
  waiting_for_recommender: { label: 'Waiting for Recommender', query: 'queue=waiting_for_recommender', fill: '#4f46e5', color: 'text-indigo-700 bg-indigo-50' },
  waiting_for_approver: { label: 'Waiting for Approver', query: 'queue=waiting_for_approver', fill: '#7c3aed', color: 'text-violet-700 bg-violet-50' },
  approved_preparing: { label: 'Approved - Preparing', query: 'queue=approved_preparing', fill: '#0f766e', color: 'text-teal-700 bg-teal-50' },
  ready_for_release: { label: 'Ready for Release', query: 'queue=ready_for_release', fill: '#047857', color: 'text-emerald-700 bg-emerald-50' },
}

export default function Dashboard() {
  const user = useAuthStore((state) => state.user)
  const [stats, setStats] = useState(null)
  const [charts, setCharts] = useState(null)
  const [recentCases, setRecentCases] = useState([])
  const [loading, setLoading] = useState(true)
  const [trendPeriod, setTrendPeriod] = useState('month')
  const [trendType, setTrendType] = useState('all')
  const navigate = useNavigate()
  const launchRootRef = useRef(null)
  // Reverses the card launch on browser Back, once the data has loaded.
  useModuleReturn(launchRootRef, !loading)

  useEffect(() => {
    Promise.all([
      api.get('/dashboard/stats'),
      api.get(`/dashboard/charts?period=${trendPeriod}`),
      api.get('/cases?limit=6&sort=created_at:desc'),
    ]).then(([s, c, r]) => {
      setStats(s.data)
      setCharts(c.data)
      setRecentCases(r.data.cases || [])
    }).catch(() => {
      setStats(MOCK_STATS)
      setCharts(MOCK_CHARTS)
      setRecentCases(MOCK_RECENT_CASES)
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (loading) return
    api.get(`/dashboard/charts?period=${trendPeriod}`)
      .then((c) => setCharts(c.data))
      .catch(() => setCharts(MOCK_CHARTS))
  }, [trendPeriod])

  const typeCounts = useMemo(() => normalizeTypeCounts(stats?.byType), [stats])
  const monthlyTrend = useMemo(() => normalizeMonthlyData(charts?.monthly), [charts])
  const activeChartTypes = useMemo(
    () => {
      const availableTypes = DASHBOARD_TYPE_ORDER.filter((type) => monthlyTrend.some((row) => Number(row[type] ?? 0) > 0))
      if (trendType === 'all') return availableTypes
      return availableTypes.includes(trendType) ? [trendType] : []
    },
    [monthlyTrend, trendType]
  )
  const pendingReviewCount =
    (stats?.byStatus?.for_review ?? 0) +
    (stats?.byStatus?.recommending_approval ?? 0) +
    (stats?.byStatus?.for_approval ?? 0) +
    (stats?.byStatus?.encoding ?? 0)
  const queueCards = Object.entries(QUEUE_META).map(([key, meta]) => ({
    key,
    ...meta,
    count: Number(stats?.workflowQueues?.[key] ?? 0),
  }))

  // Hero stat tiles: AdminLTE small boxes (solid colour, big number, faded icon).
  const heroTiles = [
    { label: "Today's Cases", value: stats?.todayCases ?? '—', Icon: FolderIcon, fill: '#0e7490' },
    { label: 'This Week', value: stats?.weekCases ?? '—', Icon: ClockIcon, fill: '#1d4ed8' },
    { label: 'This Month', value: stats?.monthCases ?? '—', Icon: FolderIcon, fill: '#0f766e' },
    { label: 'Pending Review', value: pendingReviewCount, Icon: ClockIcon, fill: '#ffc107', dark: true, alert: pendingReviewCount > 0 },
    { label: 'Beneficiaries', value: stats?.totalCases ?? '—', Icon: UsersIcon, fill: '#6d28d9' },
    { label: 'Released', value: stats?.byStatus?.released ?? '—', Icon: FileTextIcon, fill: '#047857' },
    ...(user?.role === 'admin'
      ? [{
          label: 'Cancelled',
          value: stats?.byStatus?.cancelled ?? '—',
          Icon: FileTextIcon,
          fill: '#b91c1c',
          to: '/cases?queue=cancelled',
        }]
      : []),
  ]

  const typeTiles = [
    ...PRIMARY_TYPE_CARDS.map((type) => {
      const meta = getTypeMeta(type)
      const fillMap = {
        medicine: '#047857',
        medical: '#1d4ed8',
        hospital: '#6d28d9',
        burial: '#475569',
        plain: '#0f766e',
      }
      return {
        label: `${meta.label} Cases`,
        value: typeCounts[type] ?? '—',
        Icon: meta.Icon,
        fill: fillMap[type] || '#64748b',
      }
    }),
    { label: 'Pending Intake', value: stats?.pendingRequirements ?? '—', Icon: FolderIcon, fill: '#64748b' },
  ]

  if (loading) {
    return (
      <div className="flex items-center justify-center py-32">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-brand-green border-t-transparent" />
      </div>
    )
  }

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const firstName = String(user?.name || '').split(/\s+/)[0] || 'there'
  const pendingIntakeCount = Number(stats?.pendingRequirements ?? 0)

  return (
    <div ref={launchRootRef} data-launch-root className="animate-fade-in">
      <div data-launch-fade className="mb-5 border-b border-slate-200 pb-4">
        <p className="portal-kicker">Case Management</p>
        <h1 className="portal-page-title">Case Overview</h1>
      </div>

      {/* Hero + stat tiles (V.1.2 design) */}
      <div className="mb-6 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(280px,1fr)_2fr]">
        {/* Greeting hero panel */}
        <div data-launch-fade className="relative flex min-h-[210px] min-w-0 flex-col justify-between overflow-hidden rounded-md bg-gradient-to-br from-[#064e3b] via-[#065f46] to-[#059669] p-[26px] shadow-[0_0_1px_rgba(0,0,0,0.125),0_1px_3px_rgba(0,0,0,0.2)]">
          <div className="absolute -right-10 -top-10 h-[180px] w-[180px] rounded-full bg-emerald-400/[0.18]" aria-hidden="true" />
          <div className="absolute -bottom-[60px] right-[30px] h-[140px] w-[140px] rounded-full bg-white/[0.06]" aria-hidden="true" />
          <div className="relative">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.14] px-2.5 py-[5px] text-[11px] font-semibold uppercase tracking-[0.04em] text-emerald-200">
              Fiscal Year {new Date().getFullYear()}
            </span>
            <h2 className="mt-3.5 max-w-[24ch] font-display text-[22px] font-bold leading-snug text-white [text-wrap:pretty]">
              {greeting}, {firstName}
            </h2>
            <p className="mt-2 max-w-[34ch] text-[13.5px] leading-relaxed text-white/[0.78] [text-wrap:pretty]">
              {pendingReviewCount > 0
                ? `${pendingReviewCount} ${pendingReviewCount === 1 ? 'case is' : 'cases are'} waiting on review or approval today`
                : 'No cases are waiting on review or approval right now'}
              {pendingIntakeCount > 0
                ? `, and ${pendingIntakeCount} ${pendingIntakeCount === 1 ? 'intake still needs' : 'intakes still need'} requirements.`
                : '.'}
            </p>
          </div>
          <div className="relative mt-[18px]">
            <Link
              to="/my-queue"
              className="inline-flex h-10 items-center gap-2 rounded-md bg-[#10b981] px-[18px] text-[13px] font-bold text-white shadow-[0_4px_12px_rgba(16,185,129,0.35)] transition-colors hover:bg-[#34d399]"
            >
              Review pending queue
              <ArrowRightIcon className="h-[15px] w-[15px]" />
            </Link>
          </div>
        </div>

        {/* Stat tiles */}
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-4">
          {heroTiles.map((s) => {
            const Tag = s.to ? Link : 'div'
            return (
              <Tag
                key={s.label}
                {...(s.to ? { to: s.to, 'data-launch-card': `tile:${s.label}`, onClick: (event) => launchModule(event, navigate, s.to) } : {})}
                className={`small-box ${s.dark ? 'text-[#1f2d3d]' : 'text-white'} ${s.to ? 'small-box-link' : ''}`}
                style={{ backgroundColor: s.fill }}
              >
                <div className="small-box-inner">
                  <p className="small-box-value">
                    {typeof s.value === 'number' ? s.value.toLocaleString() : s.value}
                    {s.alert ? <span className="inline-flex h-2 w-2 shrink-0 animate-ping rounded-full bg-red-600" /> : null}
                  </p>
                  <p className="small-box-label">{s.label}</p>
                </div>
                <s.Icon className="small-box-icon" />
                {s.to ? (
                  <span className="small-box-footer">
                    Open filtered list <ArrowRightIcon className="h-3.5 w-3.5" />
                  </span>
                ) : null}
              </Tag>
            )
          })}
        </div>
      </div>

      {/* Cases by assistance type */}
      <div data-launch-fade className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
        {typeTiles.map((s) => (
          <div key={s.label} className="info-box">
            <span className="info-box-icon" style={{ backgroundColor: s.fill }}>
              <s.Icon className="h-6 w-6" />
            </span>
            <div className="info-box-content">
              <p className="info-box-text">{s.label}</p>
              <p className="info-box-number">
                {typeof s.value === 'number' ? s.value.toLocaleString() : s.value}
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* Queue cards */}
      <div className="mb-6 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {queueCards.map((queue) => (
          <Link
            key={queue.key}
            to={`/cases?${queue.query}`}
            data-launch-card={`queue:${queue.key}`}
            onClick={(event) => launchModule(event, navigate, `/cases?${queue.query}`)}
            className="info-box info-box-link group"
          >
            <span className="info-box-icon w-16" style={{ backgroundColor: queue.fill }}>
              <span className="text-2xl font-bold leading-none">{queue.count}</span>
              <span className="mt-1 text-[9px] font-semibold uppercase tracking-wide opacity-80">cases</span>
            </span>
            <div className="info-box-content">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Operational Queue</p>
              <p className="mt-0.5 text-sm font-semibold text-[#212529] transition-colors group-hover:text-[#047857]">{queue.label}</p>
              <p className="mt-0.5 text-[11px] text-slate-400">Tap to open filtered list</p>
            </div>
          </Link>
        ))}
      </div>

      <div data-launch-fade className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="card card-outline lg:col-span-2">
          <div className="card-header flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-800">Cases by Type</h3>
              <p className="text-xs text-slate-400 mt-0.5">{PERIOD_KICKER[trendPeriod]}</p>
            </div>
            <div className="flex flex-col items-end gap-2">
              <select
                value={trendType}
                onChange={(event) => setTrendType(event.target.value)}
                className="min-w-[150px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 outline-none transition focus:border-brand-primary"
              >
                <option value="all">All Types</option>
                {DASHBOARD_TYPE_ORDER.map((type) => {
                  const meta = getTypeMeta(type)
                  return (
                    <option key={type} value={type}>
                      {meta.label}
                    </option>
                  )
                })}
              </select>
              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                {PERIOD_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => setTrendPeriod(opt.value)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      trendPeriod === opt.value
                        ? 'bg-brand-primary text-white shadow-sm'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-3 text-xs text-slate-500">
                {activeChartTypes.map((type) => {
                  const meta = getTypeMeta(type)
                  return (
                    <span key={type} className="flex items-center gap-1">
                      <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: meta.chartColor }} />
                      {meta.label}
                    </span>
                  )
                })}
              </div>
            </div>
          </div>
          <div className="relative transition-opacity">
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={monthlyTrend} barCategoryGap="20%" barGap={2}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11 }} axisLine={false} tickLine={false} width={28} />
              <Tooltip
                contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }}
                cursor={{ fill: 'rgba(0,0,0,0.04)' }}
              />
              {activeChartTypes.map((type) => {
                const meta = getTypeMeta(type)
                return (
                  <Bar
                    key={type}
                    dataKey={type}
                    name={meta.label}
                    fill={meta.chartColor}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={24}
                  />
                )
              })}
            </BarChart>
          </ResponsiveContainer>
          </div>
        </div>

        {/* Barangays — ranked bar list, all barangays with at least one case */}
        <div className="card card-outline flex flex-col">
          <div className="card-header">
            <h3 className="font-display text-base font-bold text-slate-800">Barangays</h3>
            <p className="text-xs text-slate-400 mt-0.5">All-time cases, every barangay served</p>
          </div>

          {(() => {
            const data = charts?.topBarangays || []
            const total = data.reduce((sum, d) => sum + (d.cases || 0), 0)
            const max = data.reduce((m, d) => Math.max(m, d.cases || 0), 0)
            const BAR_COLOR = '#10b981'

            if (data.length === 0) {
              return <p className="text-center text-xs text-slate-400 py-10">No data available</p>
            }

            return (
              <div className="max-h-[320px] space-y-3 overflow-y-auto pr-1">
                {data.map((entry) => {
                  const pct = total > 0 ? Math.round((entry.cases / total) * 100) : 0
                  const widthPct = max > 0 ? Math.max((entry.cases / max) * 100, 4) : 0
                  return (
                    <div key={entry.name}>
                      <div className="mb-1 flex items-baseline justify-between gap-2">
                        <span className="truncate text-xs text-slate-600">{entry.name}</span>
                        <span className="shrink-0 text-xs text-slate-500">
                          <span className="font-semibold text-slate-800">{entry.cases}</span> ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${widthPct}%`, backgroundColor: BAR_COLOR }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          })()}
        </div>
      </div>

      {/* Recent Cases */}
      <div data-launch-fade className="card card-outline">
        <div className="card-header flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-slate-800">Recent Cases</h3>
            <p className="text-xs text-slate-400 mt-0.5">Last 6 cases across all types</p>
          </div>
          <Link to="/cases" className="portal-button-secondary text-xs">
            View All <ArrowRightIcon className="h-3.5 w-3.5" />
          </Link>
        </div>
        <div className="overflow-x-auto -mx-6">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr>
                <th className="table-header text-left first:pl-6">Case Number</th>
                <th className="table-header text-left">Client</th>
                <th className="table-header text-left">Type</th>
                <th className="table-header text-left">Status</th>
                <th className="table-header text-left last:pr-6">Date</th>
              </tr>
            </thead>
            <tbody>
              {recentCases.map((c) => {
                const meta = getTypeMeta(c.assistanceType)
                return (
                  <tr key={c.id} className="table-row">
                    <td className="table-cell">
                      <Link to={`/cases/${c.id}`} data-launch-row onClick={(event) => openCase(event, navigate, c.id)} className="font-mono text-xs font-semibold text-brand-primary hover:underline">
                        {c.caseNumber}
                      </Link>
                    </td>
                    <td className="table-cell font-medium">
                      {c.beneficiaryName || c.clientName}
                      {c.beneficiaryName && (
                        <p className="mt-0.5 text-xs font-normal text-slate-400">
                          Filed under {c.clientName}
                        </p>
                      )}
                    </td>
                    <td className="table-cell">
                      <span className={`badge ${meta.badgeClass}`}>
                        {meta.label}
                      </span>
                    </td>
                    <td className="table-cell">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="table-cell text-xs text-slate-400">{formatDate(c.dateOfAssessment)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
