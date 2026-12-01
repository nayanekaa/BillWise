import { ArrowLeft, Check, Link2, Search, Unlink } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatCurrency } from '../lib/intelligence';
import {
  logReviewAction,
  updateBusinessEventRecord,
  updateDocumentRecord,
  updateTransactionRecord,
} from '../lib/store';
import type { ReviewStatus } from '../types/billwise';

export function TransactionExplorerPage({
  onSelectTransaction,
  onGoUpload,
}: {
  onSelectTransaction: (txId: string) => void;
  onGoUpload: () => void;
}) {
  const { transactions, documents, discrepancies } = useWorkspace();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReviewStatus>('all');

  const docMap = useMemo(() => new Map(documents.map((d) => [d.id, d])), [documents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (statusFilter !== 'all' && tx.reviewStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        tx.transactionCode.toLowerCase().includes(q) ||
        tx.supplierName.toLowerCase().includes(q) ||
        (tx.invoiceNumber || '').toLowerCase().includes(q) ||
        (tx.poReference || '').toLowerCase().includes(q) ||
        (tx.lineItems || []).some((li) => li.productName.toLowerCase().includes(q))
      );
    });
  }, [transactions, search, statusFilter]);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by transaction ID, supplier, invoice #, PO #, or product..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(['all', 'pending_review', 'approved', 'flagged', 'rejected'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === s
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {s === 'all' ? 'All' : s.replace(/_/g, ' ')}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-600">No canonical transactions match your filter.</p>
            <button
              type="button"
              onClick={onGoUpload}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              Ingest Business Records
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-3">Transaction</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Invoice / PO Ref</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Linked Media</th>
                  <th className="px-4 py-3 text-right">Total Amount</th>
                  <th className="px-4 py-3">Validation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((tx) => {
                  const openDiscCount = discrepancies.filter(
                    (d) => d.transactionId === tx.id && d.status === 'open'
                  ).length;
                  const mediaLabels = Array.from(
                    new Set(
                      (tx.linkedDocumentIds || [])
                        .map((id) => docMap.get(id)?.mediaType)
                        .filter(Boolean)
                    )
                  );
                  return (
                    <tr
                      key={tx.id}
                      onClick={() => onSelectTransaction(tx.id)}
                      className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-mono-num text-xs font-semibold text-slate-900">
                          {tx.transactionCode}
                        </span>
                        <p className="text-xs text-slate-500 capitalize">
                          {tx.transactionType}
                          {tx.isDemo ? ' · Demo' : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900 truncate max-w-[220px]">
                          {tx.supplierName}
                        </p>
                        {tx.supplierGstin && (
                          <p className="font-mono-num text-[11px] text-slate-500">
                            {tx.supplierGstin}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono-num text-slate-700 whitespace-nowrap">
                        <div>{tx.invoiceNumber || <span className="text-amber-700">Missing Inv #</span>}</div>
                        {tx.poReference && <div className="text-slate-400">{tx.poReference}</div>}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                        {tx.transactionDate}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                        {tx.linkedDocumentIds.length > 0 ? (
                          <span>
                            <strong className="font-mono-num text-slate-900">
                              {tx.linkedDocumentIds.length}
                            </strong>{' '}
                            ({mediaLabels.join(' · ')})
                          </span>
                        ) : (
                          <span className="text-slate-400">Register entry</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-sm font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(tx.totalAmount, tx.currency)}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <span
                          className={`font-medium capitalize ${
                            tx.reviewStatus === 'approved'
                              ? 'text-emerald-700'
                              : tx.reviewStatus === 'flagged' || tx.reviewStatus === 'rejected'
                                ? 'text-rose-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {tx.reviewStatus.replace(/_/g, ' ')}
                        </span>
                        {openDiscCount > 0 && (
                          <p className="text-rose-700 font-medium">
                            {openDiscCount} discrepanc{openDiscCount === 1 ? 'y' : 'ies'}
                          </p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function TransactionDetailsPage({
  transactionId,
  onBack,
  onSelectDocument,
  onGoDiscrepancies,
}: {
  transactionId: string;
  onBack: () => void;
  onSelectDocument: (docId: string) => void;
  onGoDiscrepancies: () => void;
}) {
  const { business, firebaseUser, transactions, documents, businessEvents, discrepancies } =
    useWorkspace();
  const tx = useMemo(
    () => transactions.find((t) => t.id === transactionId),
    [transactions, transactionId]
  );

  const [invoiceNumber, setInvoiceNumber] = useState(tx?.invoiceNumber || '');
  const [poReference, setPoReference] = useState(tx?.poReference || '');
  const [subtotal, setSubtotal] = useState(String(tx?.subtotal ?? 0));
  const [taxAmount, setTaxAmount] = useState(String(tx?.taxAmount ?? 0));
  const [totalAmount, setTotalAmount] = useState(String(tx?.totalAmount ?? 0));
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>(
    tx?.reviewStatus || 'pending_review'
  );
  const [docToAttach, setDocToAttach] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  if (!tx || !business || !firebaseUser) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
        <p className="text-sm text-slate-600">Transaction not found.</p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
        >
          Back to Explorer
        </button>
      </div>
    );
  }

  const linkedEvents = businessEvents.filter((e) => e.transactionId === tx.id);
  const linkedDiscrepancies = discrepancies.filter((d) => d.transactionId === tx.id);
  const unlinkedDocs = documents.filter((d) => !tx.linkedDocumentIds.includes(d.id));

  const expectedSum = Number((Number(subtotal || 0) + Number(taxAmount || 0)).toFixed(2));
  const mathDelta = Math.abs(expectedSum - Number(totalAmount || 0));

  const handleSaveChanges = async () => {
    setSaving(true);
    setNotice(null);
    try {
      await updateTransactionRecord(business.id, tx.id, {
        invoiceNumber: invoiceNumber.trim(),
        poReference: poReference.trim(),
        subtotal: Number(subtotal || 0),
        taxAmount: Number(taxAmount || 0),
        totalAmount: Number(totalAmount || 0),
        reviewStatus,
      });
      await logReviewAction(
        business.id,
        firebaseUser.uid,
        firebaseUser.email || '',
        'transaction',
        tx.id,
        'transaction_updated',
        `Updated ${tx.transactionCode} (status: ${reviewStatus}, total: ${tx.currency} ${totalAmount}).`
      );
      setNotice('Transaction changes saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleAttachDocument = async () => {
    const doc = documents.find((d) => d.id === docToAttach);
    if (!doc) return;
    setSaving(true);
    try {
      await updateTransactionRecord(business.id, tx.id, {
        linkedDocumentIds: Array.from(new Set([...tx.linkedDocumentIds, doc.id])),
        associationLinks: [
          ...tx.associationLinks,
          {
            documentId: doc.id,
            fileName: doc.fileName,
            mediaType: doc.mediaType,
            docCategory: doc.docCategory,
            matchScore: 1,
            linkMethod: 'manual',
          },
        ],
      });
      await updateDocumentRecord(business.id, doc.id, { linkedTransactionId: tx.id });
      await logReviewAction(
        business.id,
        firebaseUser.uid,
        firebaseUser.email || '',
        'transaction',
        tx.id,
        'manual_association',
        `Manually linked "${doc.fileName}" to ${tx.transactionCode}.`
      );
      setDocToAttach('');
      setNotice(`Linked "${doc.fileName}" to ${tx.transactionCode}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleDisassociate = async (docId: string) => {
    setSaving(true);
    try {
      await updateTransactionRecord(business.id, tx.id, {
        linkedDocumentIds: tx.linkedDocumentIds.filter((id) => id !== docId),
        associationLinks: tx.associationLinks.filter((l) => l.documentId !== docId),
      });
      await updateDocumentRecord(business.id, docId, { linkedTransactionId: '' });
      await logReviewAction(
        business.id,
        firebaseUser.uid,
        firebaseUser.email || '',
        'transaction',
        tx.id,
        'manual_disassociation',
        `Disassociated document ${docId} from ${tx.transactionCode}.`
      );
      setNotice('Document disassociated from transaction.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmAudioEvent = async (eventId: string) => {
    await updateBusinessEventRecord(business.id, eventId, { confirmed: true });
    await logReviewAction(
      business.id,
      firebaseUser.uid,
      firebaseUser.email || '',
      'event',
      eventId,
      'audio_event_confirmed',
      `Confirmed audio event details on ${tx.transactionCode}.`
    );
    setNotice('Audio business event confirmed.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-2 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              {tx.transactionCode} — {tx.supplierName}
            </h2>
            <p className="text-xs text-slate-500">
              {tx.transactionDate} · {tx.linkedDocumentIds.length} associated record(s) ·{' '}
              <span className="font-mono-num">{Math.round(tx.confidence * 100)}% confidence</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSaveChanges}
          disabled={saving}
          className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
        >
          {saving ? 'Saving...' : 'Save Transaction Updates'}
        </button>
      </div>

      {notice && (
        <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Canonical Schema & Line Items */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Canonical Transaction Record
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Invoice Number
                </label>
                <input
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono-num bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  PO Reference
                </label>
                <input
                  type="text"
                  value={poReference}
                  onChange={(e) => setPoReference(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono-num bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Review Status
                </label>
                <select
                  value={reviewStatus}
                  onChange={(e) => setReviewStatus(e.target.value as ReviewStatus)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg capitalize"
                >
                  <option value="pending_review">Pending Review</option>
                  <option value="approved">Approved</option>
                  <option value="flagged">Flagged</option>
                  <option value="rejected">Rejected (Duplicate/Invalid)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Subtotal ({tx.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={subtotal}
                  onChange={(e) => setSubtotal(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono-num bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Tax ({tx.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={taxAmount}
                  onChange={(e) => setTaxAmount(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono-num bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Grand Total ({tx.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={totalAmount}
                  onChange={(e) => setTotalAmount(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono-num font-semibold bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div
              className={`text-xs pt-2 border-t border-slate-100 ${
                mathDelta > 1 ? 'text-rose-700 font-medium' : 'text-emerald-700'
              }`}
            >
              {mathDelta > 1
                ? `Deterministic check failed: Subtotal + Tax = ${formatCurrency(expectedSum, tx.currency)}, delta of ${formatCurrency(mathDelta, tx.currency)} from recorded Grand Total.`
                : `Deterministic arithmetic check passed: Subtotal + Tax matches Grand Total (${formatCurrency(expectedSum, tx.currency)}).`}
            </div>
          </div>

          {/* Line Items */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Extracted Line Items ({tx.lineItems.length})
            </h3>
            {tx.lineItems.length === 0 ? (
              <p className="text-xs text-slate-500">No line items recorded for this transaction.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Product</th>
                      <th className="px-3 py-2 font-medium">Source</th>
                      <th className="px-3 py-2 font-medium text-right">Qty</th>
                      <th className="px-3 py-2 font-medium text-right">Unit Price</th>
                      <th className="px-3 py-2 font-medium text-right">Line Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tx.lineItems.map((li, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2.5 font-medium text-slate-900">{li.productName}</td>
                        <td className="px-3 py-2.5 text-slate-500 capitalize">
                          {(li.sourceCategory || 'invoice').replace(/_/g, ' ')}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-slate-700">
                          {li.quantity} {li.unit}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-slate-700">
                          {formatCurrency(li.unitPrice, tx.currency)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                          {formatCurrency(li.lineTotal, tx.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Linked Audio Business Events */}
          {linkedEvents.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Associated Audio & Operational Events
              </h3>
              {linkedEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-slate-900 capitalize">
                      {ev.eventType.replace(/_/g, ' ')} · {ev.language || 'English'}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        ev.confirmed ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {ev.confirmed ? 'Confirmed by user' : 'Awaiting confirmation'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 italic">&ldquo;{ev.transcript}&rdquo;</p>
                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono-num text-slate-700">
                    {ev.product && <span>Product: {ev.product}</span>}
                    {typeof ev.quantityReceived === 'number' && ev.quantityReceived > 0 && (
                      <span>Received: {ev.quantityReceived}</span>
                    )}
                    {typeof ev.damagedQuantity === 'number' && ev.damagedQuantity > 0 && (
                      <span className="text-rose-700 font-semibold">
                        Damaged: {ev.damagedQuantity}
                      </span>
                    )}
                    {ev.paymentStatus && <span>Payment: {ev.paymentStatus}</span>}
                  </div>
                  {!ev.confirmed && (
                    <button
                      type="button"
                      onClick={() => handleConfirmAudioEvent(ev.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Confirm Extracted Audio Details</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Associated Multimodal Documents & Discrepancies */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Associated Multimodal Documents
            </h3>

            {tx.associationLinks.length === 0 ? (
              <p className="text-xs text-slate-500">No source files attached to this transaction.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {tx.associationLinks.map((link) => (
                  <div key={link.documentId} className="py-3 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectDocument(link.documentId)}
                        className="text-left text-xs font-semibold text-teal-700 hover:text-teal-800 truncate"
                      >
                        {link.fileName}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDisassociate(link.documentId)}
                        title="Disassociate document"
                        className="text-slate-400 hover:text-rose-600 shrink-0"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-500">
                      <span className="capitalize">{link.mediaType}</span> ·{' '}
                      <span className="capitalize">{link.docCategory.replace(/_/g, ' ')}</span> ·{' '}
                      <span className="font-mono-num">
                        S = {link.matchScore.toFixed(2)} ({link.linkMethod.replace(/_/g, ' ')})
                      </span>
                    </p>
                    {link.breakdown && (
                      <p className="text-[11px] font-mono-num text-slate-400">
                        Inv:{link.breakdown.invoiceScore} · PO:{link.breakdown.poScore} · Sup:
                        {link.breakdown.supplierScore} · Amt:{link.breakdown.amountScore} · Date:
                        {link.breakdown.dateScore} · Prod:{link.breakdown.productScore}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {unlinkedDocs.length > 0 && (
              <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
                <select
                  value={docToAttach}
                  onChange={(e) => setDocToAttach(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">Attach another document manually...</option>
                  {unlinkedDocs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.fileName} ({d.mediaType})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAttachDocument}
                  disabled={!docToAttach || saving}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Link</span>
                </button>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Detected Discrepancies ({linkedDiscrepancies.length})
              </h3>
              <button
                type="button"
                onClick={onGoDiscrepancies}
                className="text-xs font-medium text-teal-700 hover:text-teal-800"
              >
                Discrepancy Centre
              </button>
            </div>
            {linkedDiscrepancies.length === 0 ? (
              <p className="text-xs text-emerald-700">
                No discrepancies flagged on this transaction.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {linkedDiscrepancies.map((d) => (
                  <div key={d.id} className="py-2.5 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span
                        className={`font-semibold uppercase ${
                          d.severity === 'high' ? 'text-rose-700' : 'text-amber-700'
                        }`}
                      >
                        {d.severity} · {d.type.replace(/_/g, ' ')}
                      </span>
                      <span className="text-slate-500 capitalize">{d.status}</span>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">{d.description}</p>
                    <p className="text-[11px] text-slate-500">Suggested: {d.suggestedAction}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
