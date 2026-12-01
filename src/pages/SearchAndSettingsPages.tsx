import { Database, Download, Loader2, Search, Trash2 } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { runNaturalLanguageSearch } from '../lib/api';
import { formatCurrency } from '../lib/intelligence';
import { deleteDemoData, updateBusinessWorkspace } from '../lib/store';
import { loadSyntheticWholesaleDataset } from '../lib/syntheticDataset';

const EXAMPLE_NL_QUERIES = [
  'Which supplier had the highest purchase value?',
  'Show invoices with duplicate numbers or open discrepancies.',
  'Which product experienced the largest price increase?',
  'How much did we spend on Refined Sunflower Oil?',
];

export function SearchPage({
  onSelectTransaction,
}: {
  onSelectTransaction: (txId: string) => void;
}) {
  const { business, transactions, suppliers, products, discrepancies } = useWorkspace();
  const currency = business?.currency || 'INR';

  // Structured Multi-Facet Search State
  const [supplierQ, setSupplierQ] = useState('');
  const [refQ, setRefQ] = useState('');
  const [productQ, setProductQ] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');

  // Grounded Natural-Language Query State
  const [nlQuestion, setNlQuestion] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlError, setNlError] = useState<string | null>(null);
  const [nlAnswer, setNlAnswer] = useState<{
    answer: string;
    matchedTransactionIds: string[];
    matchedSupplierNames: string[];
    methodologyNote: string;
  } | null>(null);

  const structuredResults = useMemo(() => {
    return transactions.filter((tx) => {
      if (supplierQ && !tx.supplierName.toLowerCase().includes(supplierQ.toLowerCase())) {
        return false;
      }
      if (refQ) {
        const q = refQ.toLowerCase();
        const hit =
          tx.transactionCode.toLowerCase().includes(q) ||
          (tx.invoiceNumber || '').toLowerCase().includes(q) ||
          (tx.poReference || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (productQ) {
        const q = productQ.toLowerCase();
        if (!(tx.lineItems || []).some((li) => li.productName.toLowerCase().includes(q))) {
          return false;
        }
      }
      if (dateFrom && tx.transactionDate < dateFrom) return false;
      if (dateTo && tx.transactionDate > dateTo) return false;
      if (minAmount && tx.totalAmount < Number(minAmount)) return false;
      if (maxAmount && tx.totalAmount > Number(maxAmount)) return false;
      return true;
    });
  }, [transactions, supplierQ, refQ, productQ, dateFrom, dateTo, minAmount, maxAmount]);

  const executeNlQuery = async (questionText: string) => {
    if (!business || !questionText.trim()) return;
    setNlQuestion(questionText);
    setNlLoading(true);
    setNlError(null);
    try {
      const totalSpend = transactions
        .filter((t) => t.reviewStatus !== 'rejected')
        .reduce((s, t) => s + t.totalAmount, 0);

      const context = {
        businessName: business.name,
        currency,
        summaryStats: {
          totalTransactions: transactions.length,
          totalSpend: Number(totalSpend.toFixed(2)),
          openDiscrepancies: discrepancies.filter((d) => d.status === 'open').length,
        },
        suppliers: suppliers.map((s) => ({
          id: s.id,
          name: s.canonicalName,
          gstin: s.gstin,
          aliases: s.aliases,
        })),
        products: products.map((p) => ({
          name: p.canonicalName,
          unit: p.unit,
          avgUnitPrice: p.avgUnitPrice,
          lastUnitPrice: p.lastUnitPrice,
          priceSamples: p.priceSamples,
        })),
        transactions: transactions.map((t) => ({
          id: t.id,
          code: t.transactionCode,
          supplier: t.supplierName,
          invoiceNumber: t.invoiceNumber,
          poReference: t.poReference,
          date: t.transactionDate,
          totalAmount: t.totalAmount,
          reviewStatus: t.reviewStatus,
          lineItems: t.lineItems.map((li) => ({
            product: li.productName,
            qty: li.quantity,
            unitPrice: li.unitPrice,
            lineTotal: li.lineTotal,
          })),
        })),
        discrepancies: discrepancies.map((d) => ({
          transactionId: d.transactionId,
          type: d.type,
          severity: d.severity,
          status: d.status,
          description: d.description,
        })),
      };

      const res = await runNaturalLanguageSearch(questionText, context);
      setNlAnswer(res);
    } catch (err) {
      setNlError(err instanceof Error ? err.message : 'Query failed.');
    } finally {
      setNlLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Grounded Natural-Language Query */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Natural-Language Business Query
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Answers are computed strictly from your authorized workspace database records.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            executeNlQuery(nlQuestion);
          }}
          className="flex flex-wrap gap-3"
        >
          <input
            type="text"
            value={nlQuestion}
            onChange={(e) => setNlQuestion(e.target.value)}
            placeholder="Ask a question about suppliers, spending, duplicates, or product prices..."
            className="flex-1 min-w-[260px] px-4 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
          />
          <button
            type="submit"
            disabled={nlLoading || !nlQuestion.trim()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
          >
            {nlLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            <span>Ask BillWise</span>
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {EXAMPLE_NL_QUERIES.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => executeNlQuery(q)}
              className="px-3 py-1.5 text-xs text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors text-left"
            >
              {q}
            </button>
          ))}
        </div>

        {nlError && <p className="text-xs text-rose-700">{nlError}</p>}

        {nlAnswer && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <p className="text-sm text-slate-900 leading-relaxed whitespace-pre-line">
              {nlAnswer.answer}
            </p>
            <p className="text-xs text-slate-500">{nlAnswer.methodologyNote}</p>
            {nlAnswer.matchedTransactionIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-medium text-slate-600">Cited records:</span>
                {nlAnswer.matchedTransactionIds.map((id) => {
                  const tx = transactions.find((t) => t.id === id || t.transactionCode === id);
                  if (!tx) return null;
                  return (
                    <button
                      key={tx.id}
                      type="button"
                      onClick={() => onSelectTransaction(tx.id)}
                      className="text-xs font-mono-num font-semibold text-teal-700 hover:underline"
                    >
                      {tx.transactionCode} ({tx.supplierName})
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Structured Multi-Facet Filter Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Structured Multi-Facet Record Search
            </h2>
            <p className="text-xs text-slate-500">
              Filter canonical transactions by supplier, invoice/PO reference, product, date, and
              amount range.
            </p>
          </div>
          <span className="font-mono-num text-xs text-slate-500">
            {structuredResults.length} match(es)
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <input
            type="text"
            placeholder="Supplier name"
            value={supplierQ}
            onChange={(e) => setSupplierQ(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            placeholder="Invoice #, PO #, or TX ID"
            value={refQ}
            onChange={(e) => setRefQ(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            placeholder="Product name"
            value={productQ}
            onChange={(e) => setProductQ(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              placeholder="Min amt"
              value={minAmount}
              onChange={(e) => setMinAmount(e.target.value)}
              className="px-2.5 py-2 text-xs font-mono-num border border-slate-300 rounded-lg"
            />
            <input
              type="number"
              placeholder="Max amt"
              value={maxAmount}
              onChange={(e) => setMaxAmount(e.target.value)}
              className="px-2.5 py-2 text-xs font-mono-num border border-slate-300 rounded-lg"
            />
          </div>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="px-3 py-2 text-xs font-mono-num border border-slate-300 rounded-lg"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="px-3 py-2 text-xs font-mono-num border border-slate-300 rounded-lg"
          />
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="px-3 py-2.5 font-medium">Code</th>
                <th className="px-3 py-2.5 font-medium">Supplier</th>
                <th className="px-3 py-2.5 font-medium">Invoice / PO</th>
                <th className="px-3 py-2.5 font-medium">Date</th>
                <th className="px-3 py-2.5 font-medium text-right">Total</th>
                <th className="px-3 py-2.5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {structuredResults.map((tx) => (
                <tr key={tx.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5 font-mono-num font-semibold text-slate-900">
                    {tx.transactionCode}
                  </td>
                  <td className="px-3 py-2.5 text-slate-800">{tx.supplierName}</td>
                  <td className="px-3 py-2.5 font-mono-num text-slate-600">
                    {tx.invoiceNumber || '—'} {tx.poReference ? `/ ${tx.poReference}` : ''}
                  </td>
                  <td className="px-3 py-2.5 font-mono-num text-slate-600">{tx.transactionDate}</td>
                  <td className="px-3 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                    {formatCurrency(tx.totalAmount, tx.currency)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onSelectTransaction(tx.id)}
                      className="text-teal-700 hover:text-teal-800 font-medium"
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const {
    business,
    firebaseUser,
    documents,
    transactions,
    suppliers,
    products,
    businessEvents,
    discrepancies,
  } = useWorkspace();

  const [name, setName] = useState(business?.name || '');
  const [industry, setIndustry] = useState(business?.industry || '');
  const [gstin, setGstin] = useState(business?.gstin || '');
  const [currency, setCurrency] = useState(business?.currency || 'INR');
  const [address, setAddress] = useState(business?.address || '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const demoCount = useMemo(
    () =>
      documents.filter((d) => d.isDemo).length +
      transactions.filter((t) => t.isDemo).length +
      suppliers.filter((s) => s.isDemo).length,
    [documents, transactions, suppliers]
  );

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business) return;
    setBusy(true);
    setNotice(null);
    try {
      await updateBusinessWorkspace(business.id, { name, industry, gstin, currency, address });
      setNotice('Business workspace settings saved.');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDemo = async () => {
    if (!business || !firebaseUser) return;
    setBusy(true);
    setNotice(null);
    try {
      await loadSyntheticWholesaleDataset(business, firebaseUser.uid, firebaseUser.email || '');
      setNotice('Synthetic Wholesale Evaluation Dataset loaded (clearly labelled as Demo).');
    } finally {
      setBusy(false);
    }
  };

  const handleClearDemo = async () => {
    if (!business) return;
    setBusy(true);
    setNotice(null);
    try {
      await deleteDemoData(business.id, {
        documents,
        transactions,
        suppliers,
        products,
        events: businessEvents,
        discrepancies,
      });
      setNotice('All synthetic demo records have been removed; your uploaded records remain intact.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'TransactionCode',
      'Date',
      'Supplier',
      'GSTIN',
      'InvoiceNumber',
      'POReference',
      'Currency',
      'Subtotal',
      'TaxAmount',
      'TotalAmount',
      'ReviewStatus',
      'LinkedDocs',
      'IsDemo',
    ];
    const rows = transactions.map((t) => [
      t.transactionCode,
      t.transactionDate,
      `"${(t.supplierName || '').replace(/"/g, '""')}"`,
      t.supplierGstin || '',
      t.invoiceNumber || '',
      t.poReference || '',
      t.currency,
      t.subtotal,
      t.taxAmount,
      t.totalAmount,
      t.reviewStatus,
      t.linkedDocumentIds.length,
      t.isDemo,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `billwise_transactions_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-3xl space-y-6">
      {notice && (
        <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
          {notice}
        </div>
      )}

      <form
        onSubmit={handleSaveProfile}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <h2 className="font-display text-base font-semibold text-slate-900">
          Business Profile Settings
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Business Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
            <input
              type="text"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN / Tax ID</label>
            <input
              type="text"
              value={gstin}
              onChange={(e) => setGstin(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default Currency
            </label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="INR">INR</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
              <option value="GBP">GBP</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
        >
          Save Profile
        </button>
      </form>

      {/* Synthetic Dataset & Data Export */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Evaluation Dataset & Ledger Export
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Load the clearly labelled Synthetic Wholesale Dataset to evaluate 4-modality transaction
            association, fuzzy supplier matching, and cross-document discrepancies—or export your
            canonical ledger to CSV.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleLoadDemo}
            disabled={busy}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-60"
          >
            <Database className="w-3.5 h-3.5" />
            <span>Load Synthetic Wholesale Dataset (Demo)</span>
          </button>

          {demoCount > 0 && (
            <button
              type="button"
              onClick={handleClearDemo}
              disabled={busy}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg disabled:opacity-60"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Synthetic Demo Records</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={transactions.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Transactions CSV</span>
          </button>
        </div>
      </div>
    </div>
  );
}
