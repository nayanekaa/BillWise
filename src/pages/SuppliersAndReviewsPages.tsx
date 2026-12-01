import { Check, GitMerge, Plus } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatCurrency, normalizeEntityName, tokenSetRatio } from '../lib/intelligence';
import {
  logReviewAction,
  makeId,
  mergeSuppliersManual,
  saveSupplierRecord,
  updateBusinessEventRecord,
} from '../lib/store';
import type { Supplier } from '../types/billwise';

export function SupplierDirectoryPage({
  onSelectTransaction,
}: {
  onSelectTransaction: (txId: string) => void;
}) {
  const { business, firebaseUser, suppliers, transactions } = useWorkspace();
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [gstin, setGstin] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const currency = business?.currency || 'INR';

  // Compute live spend and transaction count per supplier
  const spendBySupplier = useMemo(() => {
    const map = new Map<string, { spend: number; count: number; latestTxId?: string }>();
    for (const tx of transactions) {
      if (tx.reviewStatus === 'rejected') continue;
      const key = tx.supplierId || normalizeEntityName(tx.supplierName);
      const cur = map.get(key) || { spend: 0, count: 0 };
      cur.spend += tx.totalAmount || 0;
      cur.count += 1;
      if (!cur.latestTxId) cur.latestTxId = tx.id;
      map.set(key, cur);
    }
    return map;
  }, [transactions]);

  // Fuzzy entity resolution candidate pairs (never auto-merged without confirmation)
  const fuzzyPairs = useMemo(() => {
    const pairs: Array<{ a: Supplier; b: Supplier; score: number }> = [];
    for (let i = 0; i < suppliers.length; i++) {
      for (let j = i + 1; j < suppliers.length; j++) {
        const a = suppliers[i];
        const b = suppliers[j];
        const sameGstin = a.gstin && b.gstin && a.gstin.toUpperCase() === b.gstin.toUpperCase();
        const sim = sameGstin ? 1 : tokenSetRatio(a.canonicalName, b.canonicalName);
        if (sim >= 0.65) {
          pairs.push({ a, b, score: Number(sim.toFixed(2)) });
        }
      }
    }
    return pairs.sort((x, y) => y.score - x.score);
  }, [suppliers]);

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !firebaseUser || !name.trim()) return;
    setBusy(true);
    try {
      await saveSupplierRecord(business.id, firebaseUser.uid, {
        id: makeId('sup'),
        businessId: business.id,
        ownerUid: firebaseUser.uid,
        canonicalName: name.trim(),
        normalizedName: normalizeEntityName(name.trim()) || 'supplier',
        aliases: [],
        gstin: gstin.trim().toUpperCase(),
        phone: phone.trim(),
        address: address.trim(),
        email: '',
        isDemo: false,
      });
      setName('');
      setGstin('');
      setPhone('');
      setAddress('');
      setShowAdd(false);
      setNotice('Supplier added to canonical directory.');
    } finally {
      setBusy(false);
    }
  };

  const handleMerge = async (primary: Supplier, duplicate: Supplier) => {
    if (!business || !firebaseUser) return;
    setBusy(true);
    setNotice(null);
    try {
      await mergeSuppliersManual({
        businessId: business.id,
        ownerUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        primary,
        duplicate,
        transactions,
      });
      setNotice(
        `Merged "${duplicate.canonicalName}" into "${primary.canonicalName}" and retained it as a searchable alias.`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            Canonical Supplier Directory
          </h2>
          <p className="text-xs text-slate-500">
            Entity resolution tracks canonical vendor records, GSTIN matches, and confirmed aliases.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
        >
          <Plus className="w-4 h-4" />
          <span>Add Supplier</span>
        </button>
      </div>

      {notice && (
        <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {showAdd && (
        <form
          onSubmit={handleAddSupplier}
          className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <input
            type="text"
            required
            placeholder="Canonical Supplier Name *"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            placeholder="GSTIN / Tax ID"
            value={gstin}
            onChange={(e) => setGstin(e.target.value)}
            className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            placeholder="Phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
            >
              Save
            </button>
          </div>
        </form>
      )}

      {/* Fuzzy Entity Resolution Candidates */}
      {fuzzyPairs.length > 0 && (
        <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Ambiguous Supplier Entity Matches ({fuzzyPairs.length})
            </h3>
            <p className="text-xs text-slate-600">
              BillWise detected similar supplier names using normalized token-set fuzzy matching.
              Confirm below to merge aliases—similar names are never merged automatically.
            </p>
          </div>

          <div className="divide-y divide-slate-100">
            {fuzzyPairs.map((pair) => (
              <div
                key={`${pair.a.id}-${pair.b.id}`}
                className="py-3 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-0.5">
                  <p className="text-sm font-medium text-slate-900">
                    {pair.a.canonicalName}{' '}
                    <span className="text-slate-400 font-normal">↔</span> {pair.b.canonicalName}
                  </p>
                  <p className="text-xs text-slate-500">
                    Similarity score:{' '}
                    <span className="font-mono-num font-semibold text-amber-700">
                      {Math.round(pair.score * 100)}%
                    </span>
                    {pair.a.gstin ? ` · Primary GSTIN: ${pair.a.gstin}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleMerge(pair.a, pair.b)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  <GitMerge className="w-3.5 h-3.5" />
                  <span>Confirm Merge into {pair.a.canonicalName}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Directory Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {suppliers.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-500">
            No suppliers recorded yet. Suppliers are automatically catalogued when documents are
            extracted.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-3">Canonical Supplier</th>
                  <th className="px-4 py-3">GSTIN</th>
                  <th className="px-4 py-3">Known Aliases</th>
                  <th className="px-4 py-3 text-right">Transactions</th>
                  <th className="px-4 py-3 text-right">Total Expenditure</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.map((sup) => {
                  const stats =
                    spendBySupplier.get(sup.id) ||
                    spendBySupplier.get(sup.normalizedName) || { spend: 0, count: 0 };
                  return (
                    <tr key={sup.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{sup.canonicalName}</p>
                        <p className="text-xs text-slate-500 truncate max-w-[240px]">
                          {sup.address || 'No address on file'}
                          {sup.isDemo ? ' · Demo' : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono-num text-xs text-slate-700 whitespace-nowrap">
                        {sup.gstin || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 max-w-[240px] truncate">
                        {sup.aliases.length > 0 ? sup.aliases.join(' · ') : 'None'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-xs text-slate-800">
                        {stats.count}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(stats.spend, currency)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {stats.latestTxId ? (
                          <button
                            type="button"
                            onClick={() => onSelectTransaction(stats.latestTxId!)}
                            className="text-xs font-medium text-teal-700 hover:text-teal-800"
                          >
                            Latest Order
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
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

export function ReviewCentrePage({
  onSelectDocument,
  onSelectTransaction,
  onGoSuppliers,
}: {
  onSelectDocument: (docId: string) => void;
  onSelectTransaction: (txId: string) => void;
  onGoSuppliers: () => void;
}) {
  const { business, firebaseUser, documents, transactions, businessEvents, suppliers } =
    useWorkspace();
  const [tab, setTab] = useState<'documents' | 'audio' | 'transactions'>('documents');

  const docsNeedingReview = useMemo(
    () => documents.filter((d) => d.status === 'review_required' || d.status === 'failed'),
    [documents]
  );

  const unconfirmedEvents = useMemo(
    () => businessEvents.filter((e) => !e.confirmed),
    [businessEvents]
  );

  const flaggedTransactions = useMemo(
    () => transactions.filter((t) => t.reviewStatus === 'pending_review' || t.reviewStatus === 'flagged'),
    [transactions]
  );

  const fuzzySupplierCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < suppliers.length; i++) {
      for (let j = i + 1; j < suppliers.length; j++) {
        if (tokenSetRatio(suppliers[i].canonicalName, suppliers[j].canonicalName) >= 0.65) count++;
      }
    }
    return count;
  }, [suppliers]);

  const confirmAudioEvent = async (eventId: string) => {
    if (!business || !firebaseUser) return;
    await updateBusinessEventRecord(business.id, eventId, { confirmed: true });
    await logReviewAction(
      business.id,
      firebaseUser.uid,
      firebaseUser.email || '',
      'event',
      eventId,
      'audio_event_confirmed',
      'Confirmed extracted audio business event in Review Centre.'
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('documents')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'documents'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Documents ({docsNeedingReview.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('audio')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'audio'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Audio Events ({unconfirmedEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('transactions')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              tab === 'transactions'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Transactions ({flaggedTransactions.length})
          </button>
        </div>

        {fuzzySupplierCount > 0 && (
          <button
            type="button"
            onClick={onGoSuppliers}
            className="text-xs font-medium text-amber-700 hover:text-amber-900"
          >
            {fuzzySupplierCount} ambiguous supplier match(es) awaiting merge confirmation →
          </button>
        )}
      </div>

      {tab === 'documents' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {docsNeedingReview.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">
              All extracted documents have been reviewed.
            </p>
          ) : (
            docsNeedingReview.map((d) => (
              <div key={d.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">{d.fileName}</p>
                  <p className="text-xs text-slate-500">
                    {d.mediaType} · {d.docCategory.replace(/_/g, ' ')} ·{' '}
                    <span className="font-mono-num">
                      {Math.round(d.overallConfidence * 100)}% confidence
                    </span>
                    {d.duplicateType ? ` · Duplicate (${d.duplicateType.replace(/_/g, ' ')})` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectDocument(d.id)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  Open Review Workbench
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'audio' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {unconfirmedEvents.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">
              No unconfirmed audio voice note events in queue.
            </p>
          ) : (
            unconfirmedEvents.map((ev) => (
              <div key={ev.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 capitalize">
                      {ev.eventType.replace(/_/g, ' ')} — {ev.supplierName || 'Unspecified Supplier'}
                    </p>
                    <p className="text-xs text-slate-500">
                      Language: {ev.language || 'English'} · Confidence:{' '}
                      <span className="font-mono-num">{Math.round(ev.confidence * 100)}%</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {ev.transactionId && (
                      <button
                        type="button"
                        onClick={() => onSelectTransaction(ev.transactionId!)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                      >
                        View Linked Transaction
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => confirmAudioEvent(ev.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Confirm Audio Event</span>
                    </button>
                  </div>
                </div>
                <p className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 italic">
                  &ldquo;{ev.transcript}&rdquo;
                </p>
                <div className="flex flex-wrap gap-4 text-xs font-mono-num text-slate-700">
                  {ev.product && <span>Product: {ev.product}</span>}
                  {typeof ev.quantityReceived === 'number' && ev.quantityReceived > 0 && (
                    <span>Quantity Received: {ev.quantityReceived}</span>
                  )}
                  {typeof ev.damagedQuantity === 'number' && ev.damagedQuantity > 0 && (
                    <span className="text-rose-700 font-semibold">
                      Damaged Quantity: {ev.damagedQuantity}
                    </span>
                  )}
                  {ev.paymentStatus && <span>Payment Status: {ev.paymentStatus}</span>}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'transactions' && (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {flaggedTransactions.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">
              All canonical transactions are approved.
            </p>
          ) : (
            flaggedTransactions.map((tx) => (
              <div key={tx.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-slate-900">
                    {tx.transactionCode} — {tx.supplierName}
                  </p>
                  <p className="text-xs text-slate-500">
                    {tx.transactionDate} · Invoice {tx.invoiceNumber || 'Missing'} ·{' '}
                    <span className="font-mono-num">
                      {formatCurrency(tx.totalAmount, tx.currency)}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectTransaction(tx.id)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                >
                  Inspect & Approve
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
