import { ArrowRight, Database, Upload } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatCurrency } from '../lib/intelligence';
import { loadSyntheticWholesaleDataset } from '../lib/syntheticDataset';
import type { AppPage } from '../types/billwise';

interface DashboardPageProps {
  onNavigate: (page: AppPage) => void;
  onSelectTransaction: (txId: string) => void;
  onSelectDocument: (docId: string) => void;
}

export function DashboardPage({
  onNavigate,
  onSelectTransaction,
  onSelectDocument,
}: DashboardPageProps) {
  const {
    business,
    firebaseUser,
    documents,
    transactions,
    discrepancies,
    businessEvents,
    reviewActions,
  } = useWorkspace();

  const [loadingDemo, setLoadingDemo] = useState(false);
  const [demoNotice, setDemoNotice] = useState<string | null>(null);

  const currency = business?.currency || 'INR';
  const hasDemoData = useMemo(
    () => transactions.some((t) => t.isDemo) || documents.some((d) => d.isDemo),
    [transactions, documents]
  );

  // All metrics calculated strictly from live Firestore records
  const totalSpend = useMemo(
    () =>
      transactions
        .filter((t) => t.reviewStatus !== 'rejected')
        .reduce((acc, t) => acc + (t.totalAmount || 0), 0),
    [transactions]
  );

  const pendingReviews = useMemo(
    () =>
      documents.filter((d) => d.status === 'review_required').length +
      businessEvents.filter((e) => !e.confirmed).length,
    [documents, businessEvents]
  );

  const openDiscrepancies = useMemo(
    () => discrepancies.filter((d) => d.status === 'open'),
    [discrepancies]
  );

  const monthlySpending = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of transactions) {
      if (tx.reviewStatus === 'rejected') continue;
      const month = (tx.transactionDate || '').slice(0, 7) || 'Unknown';
      map.set(month, (map.get(month) || 0) + (tx.totalAmount || 0));
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, amount]) => ({ month, amount: Number(amount.toFixed(2)) }));
  }, [transactions]);

  const supplierBreakdown = useMemo(() => {
    const map = new Map<string, { name: string; total: number; count: number }>();
    for (const tx of transactions) {
      if (tx.reviewStatus === 'rejected') continue;
      const key = tx.supplierName || 'Unspecified Supplier';
      const cur = map.get(key) || { name: key, total: 0, count: 0 };
      cur.total += tx.totalAmount || 0;
      cur.count += 1;
      map.set(key, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 6);
  }, [transactions]);

  const handleLoadSyntheticDataset = async () => {
    if (!business || !firebaseUser) return;
    setLoadingDemo(true);
    setDemoNotice(null);
    try {
      await loadSyntheticWholesaleDataset(business, firebaseUser.uid, firebaseUser.email || '');
      setDemoNotice(
        'Synthetic wholesale dataset loaded. All demo records are clearly marked as Synthetic Demo and can be cleared anytime in Settings.'
      );
    } catch (err) {
      setDemoNotice(err instanceof Error ? err.message : 'Failed to load synthetic dataset.');
    } finally {
      setLoadingDemo(false);
    }
  };

  if (documents.length === 0 && transactions.length === 0) {
    return (
      <div className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-2xl mx-auto mt-8 space-y-5">
          <h2 className="font-display text-2xl font-bold text-slate-900">
            Your business ledger is ready
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed max-w-lg mx-auto">
            Upload invoices, receipts, purchase orders (PDF/DOCX), supplier audio voice notes, or
            Excel/CSV purchase registers to begin multimodal extraction and analytics. No hardcoded
            sample figures are shown until real or explicitly loaded evaluation records exist.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('upload')}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>Upload First Record</span>
            </button>
            <button
              type="button"
              onClick={handleLoadSyntheticDataset}
              disabled={loadingDemo}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-60"
            >
              <Database className="w-4 h-4 text-slate-500" />
              <span>
                {loadingDemo ? 'Loading Dataset...' : 'Load Synthetic Wholesale Dataset (Demo)'}
              </span>
            </button>
          </div>
          {demoNotice && <p className="text-xs text-slate-600 pt-2">{demoNotice}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {hasDemoData && (
        <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
          <span>
            Workspace includes clearly labelled <strong>Synthetic Wholesale Demo</strong> records for
            capstone evaluation alongside any uploaded documents.
          </span>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="font-medium underline hover:text-amber-950 whitespace-nowrap"
          >
            Manage in Settings
          </button>
        </div>
      )}

      {/* KPI Strip — Computed strictly from Firestore */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Purchase Expenditure</p>
          <p className="font-mono-num text-2xl font-bold text-slate-900 mt-1.5">
            {formatCurrency(totalSpend, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Across {transactions.filter((t) => t.reviewStatus !== 'rejected').length} active
            transactions
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Ingested Documents</p>
          <p className="font-mono-num text-2xl font-bold text-slate-900 mt-1.5">
            {documents.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {documents.filter((d) => d.mediaType === 'image').length} img ·{' '}
            {documents.filter((d) => d.mediaType === 'document').length} pdf/doc ·{' '}
            {documents.filter((d) => d.mediaType === 'audio').length} audio ·{' '}
            {documents.filter((d) => d.mediaType === 'spreadsheet').length} sheet
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Pending Human Review</p>
          <p className="font-mono-num text-2xl font-bold text-amber-700 mt-1.5">
            {pendingReviews}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('reviews')}
            className="text-xs font-medium text-teal-700 hover:text-teal-800 mt-1 inline-flex items-center gap-1"
          >
            <span>Open Review Centre</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Open Discrepancies</p>
          <p className="font-mono-num text-2xl font-bold text-rose-700 mt-1.5">
            {openDiscrepancies.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('discrepancies')}
            className="text-xs font-medium text-teal-700 hover:text-teal-800 mt-1 inline-flex items-center gap-1"
          >
            <span>Inspect Findings</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      </section>

      {/* Primary Chart + Supplier Breakdown */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Monthly Purchase Expenditure
              </h2>
              <p className="text-xs text-slate-500">Aggregated from persisted transaction totals</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap"
            >
              Full Analytics
            </button>
          </div>
          <div className="h-64 w-full">
            {monthlySpending.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlySpending} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#64748B' }} width={72} />
                  <Tooltip
                    formatter={(val: unknown) => [formatCurrency(Number(val), currency), 'Spend']}
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #E2E8F0',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="amount" fill="#0F766E" radius={[4, 4, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-400">
                No dated transactions yet.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Supplier Spend Breakdown
              </h2>
              <p className="text-xs text-slate-500">Top suppliers by canonical transaction total</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('suppliers')}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap"
            >
              Directory
            </button>
          </div>
          <div className="space-y-3.5 flex-1">
            {supplierBreakdown.map((sup) => {
              const pct = totalSpend > 0 ? Math.min(100, (sup.total / totalSpend) * 100) : 0;
              return (
                <div key={sup.name} className="space-y-1">
                  <div className="flex items-center justify-between text-sm gap-3">
                    <span className="font-medium text-slate-800 truncate">{sup.name}</span>
                    <span className="font-mono-num text-xs font-semibold text-slate-900 shrink-0">
                      {formatCurrency(sup.total, currency)}
                    </span>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-slate-800 rounded-full"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="text-xs text-slate-500">
                    {sup.count} transaction{sup.count === 1 ? '' : 's'} · {pct.toFixed(1)}% of spend
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Open Discrepancies + Recent Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Recent Discrepancies Requiring Attention
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('discrepancies')}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap"
            >
              View All ({openDiscrepancies.length})
            </button>
          </div>

          {openDiscrepancies.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              No open data inconsistencies detected across current records.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {openDiscrepancies.slice(0, 5).map((disc) => (
                <div key={disc.id} className="py-3 flex items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={`font-semibold uppercase tracking-wide ${
                          disc.severity === 'high'
                            ? 'text-rose-700'
                            : disc.severity === 'medium'
                              ? 'text-amber-700'
                              : 'text-slate-600'
                        }`}
                      >
                        {disc.severity} severity
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-slate-500">{disc.type.replace(/_/g, ' ')}</span>
                    </div>
                    <p className="text-sm text-slate-800 leading-snug">{disc.description}</p>
                  </div>
                  {disc.transactionId && (
                    <button
                      type="button"
                      onClick={() => onSelectTransaction(disc.transactionId!)}
                      className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0 mt-1"
                    >
                      Inspect
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Recent Activity & Audit Log
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('documents')}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap"
            >
              Library
            </button>
          </div>
          {reviewActions.length === 0 ? (
            <div className="divide-y divide-slate-100">
              {documents.slice(0, 5).map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800 truncate">{d.fileName}</p>
                    <p className="text-xs text-slate-500">
                      {d.mediaType} · {d.status.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectDocument(d.id)}
                    className="text-xs font-medium text-teal-700 hover:text-teal-800 shrink-0"
                  >
                    Review
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {reviewActions.slice(0, 6).map((act) => (
                <div key={act.id} className="py-2.5 space-y-0.5">
                  <p className="text-sm text-slate-800 leading-snug">{act.summary}</p>
                  <p className="text-xs text-slate-500">
                    {act.action.replace(/_/g, ' ')} · {act.actorEmail}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
