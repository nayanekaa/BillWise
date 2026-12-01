import { CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  logReviewAction,
  runFullWorkspaceAudit,
  updateDiscrepancyRecord,
} from '../lib/store';
import type { DiscrepancySeverity, DiscrepancyStatus } from '../types/billwise';

export function DiscrepancyCentrePage({
  onSelectTransaction,
  onSelectDocument,
}: {
  onSelectTransaction: (txId: string) => void;
  onSelectDocument: (docId: string) => void;
}) {
  const {
    business,
    firebaseUser,
    discrepancies,
    transactions,
    documents,
    businessEvents,
    products,
  } = useWorkspace();

  const [statusFilter, setStatusFilter] = useState<'all' | DiscrepancyStatus>('open');
  const [severityFilter, setSeverityFilter] = useState<'all' | DiscrepancySeverity>('all');
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [auditing, setAuditing] = useState(false);
  const [auditNotice, setAuditNotice] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return discrepancies.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (severityFilter !== 'all' && d.severity !== severityFilter) return false;
      return true;
    });
  }, [discrepancies, statusFilter, severityFilter]);

  const handleRunAudit = async () => {
    if (!business || !firebaseUser) return;
    setAuditing(true);
    setAuditNotice(null);
    try {
      const added = await runFullWorkspaceAudit({
        businessId: business.id,
        ownerUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        transactions,
        documents,
        events: businessEvents,
        products,
        existingDiscrepancies: discrepancies,
      });
      setAuditNotice(
        added > 0
          ? `Cross-document validation completed: ${added} new data inconsistency item(s) detected.`
          : 'Cross-document validation completed: no new discrepancies found.'
      );
    } finally {
      setAuditing(false);
    }
  };

  const handleUpdateStatus = async (id: string, status: 'resolved' | 'dismissed') => {
    if (!business || !firebaseUser) return;
    const note = (notesById[id] || '').trim();
    await updateDiscrepancyRecord(business.id, id, { status, resolutionNote: note });
    await logReviewAction(
      business.id,
      firebaseUser.uid,
      firebaseUser.email || '',
      'discrepancy',
      id,
      `discrepancy_${status}`,
      `Marked discrepancy ${status}${note ? `: ${note}` : ''}.`
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['open', 'resolved', 'dismissed', 'all'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                  statusFilter === s
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as 'all' | DiscrepancySeverity)}
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="all">All Severities</option>
            <option value="high">High Severity</option>
            <option value="medium">Medium Severity</option>
            <option value="low">Low Severity</option>
          </select>
        </div>

        <button
          type="button"
          onClick={handleRunAudit}
          disabled={auditing}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${auditing ? 'animate-spin' : ''}`} />
          <span>{auditing ? 'Running Validation...' : 'Run Cross-Document Audit'}</span>
        </button>
      </div>

      {auditNotice && (
        <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
          {auditNotice}
        </div>
      )}

      <p className="text-xs text-slate-500">
        BillWise flags deterministic arithmetic mismatches, cross-document quantity conflicts,
        audio-reported damages, duplicate invoices, and Z-score price deviations strictly as
        reconciliation items—never as accusations of fraud.
      </p>

      <div className="space-y-4">
        {filtered.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            No discrepancies match the selected filters.
          </div>
        ) : (
          filtered.map((d) => (
            <div key={d.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`font-semibold uppercase tracking-wide ${
                      d.severity === 'high'
                        ? 'text-rose-700'
                        : d.severity === 'medium'
                          ? 'text-amber-700'
                          : 'text-slate-600'
                    }`}
                  >
                    {d.severity} severity
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-semibold text-slate-800 capitalize">
                    {d.type.replace(/_/g, ' ')}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-500 capitalize">{d.status}</span>
                </div>

                <div className="flex items-center gap-3 text-xs font-medium">
                  {d.transactionId && (
                    <button
                      type="button"
                      onClick={() => onSelectTransaction(d.transactionId!)}
                      className="text-teal-700 hover:text-teal-800"
                    >
                      Inspect Transaction
                    </button>
                  )}
                  {d.documentIds[0] && (
                    <button
                      type="button"
                      onClick={() => onSelectDocument(d.documentIds[0])}
                      className="text-slate-600 hover:text-slate-900"
                    >
                      Source Document
                    </button>
                  )}
                </div>
              </div>

              <p className="text-sm text-slate-900 leading-relaxed">{d.description}</p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div>
                  <p className="font-semibold text-slate-700">Source Evidence</p>
                  <p className="text-slate-600 font-mono-num mt-0.5">{d.evidence}</p>
                </div>
                <div>
                  <p className="font-semibold text-slate-700">Suggested Action</p>
                  <p className="text-slate-600 mt-0.5">{d.suggestedAction}</p>
                </div>
              </div>

              {d.status === 'open' ? (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <input
                    type="text"
                    value={notesById[d.id] || ''}
                    onChange={(e) =>
                      setNotesById((prev) => ({ ...prev, [d.id]: e.target.value }))
                    }
                    placeholder="Optional resolution note (e.g., credit note requested)..."
                    className="flex-1 min-w-[220px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => handleUpdateStatus(d.id, 'resolved')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Mark Resolved</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateStatus(d.id, 'dismissed')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>Dismiss</span>
                  </button>
                </div>
              ) : (
                d.resolutionNote && (
                  <p className="text-xs text-slate-500">Resolution note: {d.resolutionNote}</p>
                )
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
