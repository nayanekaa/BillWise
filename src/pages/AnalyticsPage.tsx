import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatCurrency } from '../lib/intelligence';

export function AnalyticsPage() {
  const { business, transactions, documents, discrepancies, products } = useWorkspace();
  const currency = business?.currency || 'INR';

  const [selectedProductId, setSelectedProductId] = useState<string>('');

  const activeTxs = useMemo(
    () => transactions.filter((t) => t.reviewStatus !== 'rejected'),
    [transactions]
  );

  // 1. KPI summaries strictly derived from database
  const stats = useMemo(() => {
    const totalSpend = activeTxs.reduce((acc, t) => acc + (t.totalAmount || 0), 0);
    const avgTxValue = activeTxs.length > 0 ? totalSpend / activeTxs.length : 0;
    const duplicateDocs = documents.filter((d) => Boolean(d.duplicateType)).length;
    const processedDocs = documents.filter((d) => d.status !== 'failed').length;
    const processingSuccessRate =
      documents.length > 0 ? (processedDocs / documents.length) * 100 : 0;

    const allFields = documents.flatMap((d) => d.extractedFields || []);
    const correctedFields = allFields.filter(
      (f) => f.correctedValue && f.correctedValue !== f.normalizedValue
    ).length;
    const manualCorrectionRate =
      allFields.length > 0 ? (correctedFields / allFields.length) * 100 : 0;

    const avgConfidence =
      documents.length > 0
        ? (documents.reduce((acc, d) => acc + (d.overallConfidence || 0), 0) / documents.length) *
          100
        : 0;

    return {
      totalSpend,
      avgTxValue,
      duplicateDocs,
      processingSuccessRate,
      manualCorrectionRate,
      avgConfidence,
      totalFields: allFields.length,
      correctedFields,
    };
  }, [activeTxs, documents]);

  // 2. Monthly Purchase Expenditure
  const monthlyData = useMemo(() => {
    const map = new Map<string, { month: string; spend: number; count: number }>();
    for (const tx of activeTxs) {
      const m = (tx.transactionDate || '').slice(0, 7) || 'Unknown';
      const cur = map.get(m) || { month: m, spend: 0, count: 0 };
      cur.spend = Number((cur.spend + (tx.totalAmount || 0)).toFixed(2));
      cur.count += 1;
      map.set(m, cur);
    }
    return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
  }, [activeTxs]);

  // 3. Supplier-wise Expenditure
  const supplierData = useMemo(() => {
    const map = new Map<string, number>();
    for (const tx of activeTxs) {
      const k = tx.supplierName || 'Unspecified';
      map.set(k, Number(((map.get(k) || 0) + (tx.totalAmount || 0)).toFixed(2)));
    }
    return Array.from(map.entries())
      .map(([supplier, spend]) => ({
        supplier: supplier.length > 22 ? `${supplier.slice(0, 20)}…` : supplier,
        fullName: supplier,
        spend,
      }))
      .sort((a, b) => b.spend - a.spend)
      .slice(0, 8);
  }, [activeTxs]);

  // 4. Product-wise Purchasing Volume & Price Trends
  const productTotals = useMemo(() => {
    const map = new Map<string, { name: string; spend: number; qty: number; unit: string }>();
    for (const tx of activeTxs) {
      const items = (tx.lineItems || []).filter((li) => li.sourceCategory !== 'purchase_order');
      for (const li of items) {
        const cur = map.get(li.productName) || {
          name: li.productName,
          spend: 0,
          qty: 0,
          unit: li.unit || 'units',
        };
        cur.spend = Number((cur.spend + (li.lineTotal || 0)).toFixed(2));
        cur.qty += li.quantity || 0;
        map.set(li.productName, cur);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.spend - a.spend);
  }, [activeTxs]);

  const activeProduct = useMemo(() => {
    if (!products.length) return null;
    return products.find((p) => p.id === selectedProductId) || products[0];
  }, [products, selectedProductId]);

  // 5. Discrepancy Frequency by Type
  const discrepancyFrequency = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of discrepancies) {
      const label = d.type.replace(/_/g, ' ');
      map.set(label, (map.get(label) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count);
  }, [discrepancies]);

  // 6. Modality Confidence & Count Breakdown
  const modalityStats = useMemo(() => {
    const types = ['image', 'document', 'audio', 'spreadsheet'] as const;
    return types.map((m) => {
      const list = documents.filter((d) => d.mediaType === m);
      const avg =
        list.length > 0
          ? Math.round(
              (list.reduce((s, d) => s + (d.overallConfidence || 0), 0) / list.length) * 100
            )
          : 0;
      return { modality: m, count: list.length, avgConfidence: avg };
    });
  }, [documents]);

  if (transactions.length === 0 && documents.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
        Analytics will compute automatically once documents or transactions exist in your workspace.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Analytical KPI Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Average Transaction Value</p>
          <p className="font-mono-num text-xl font-bold text-slate-900 mt-1">
            {formatCurrency(stats.avgTxValue, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">{activeTxs.length} active transactions</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Avg Extraction Confidence</p>
          <p className="font-mono-num text-xl font-bold text-teal-700 mt-1">
            {stats.avgConfidence.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Across {documents.length} documents</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Manual Correction Rate</p>
          <p className="font-mono-num text-xl font-bold text-slate-900 mt-1">
            {stats.manualCorrectionRate.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            {stats.correctedFields} of {stats.totalFields} fields edited
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Duplicate Documents</p>
          <p className="font-mono-num text-xl font-bold text-amber-700 mt-1">
            {stats.duplicateDocs}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">Flagged for non-destructive review</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Processing Success Rate</p>
          <p className="font-mono-num text-xl font-bold text-emerald-700 mt-1">
            {stats.processingSuccessRate.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 mt-0.5">{discrepancies.length} discrepancies logged</p>
        </div>
      </section>

      {/* Row 1: Monthly Expenditure & Supplier Spend */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-4">
            Monthly Purchase Expenditure
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 12, fill: '#64748B' }} width={76} />
                <Tooltip
                  formatter={(v: unknown) => [formatCurrency(Number(v), currency), 'Expenditure']}
                />
                <Bar dataKey="spend" fill="#0F766E" radius={[4, 4, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 mb-4">
            Supplier-Wise Expenditure
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={supplierData} layout="vertical" margin={{ left: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} />
                <YAxis
                  type="category"
                  dataKey="supplier"
                  tick={{ fontSize: 11, fill: '#334155' }}
                  width={136}
                />
                <Tooltip
                  formatter={(v: unknown) => [formatCurrency(Number(v), currency), 'Spend']}
                />
                <Bar dataKey="spend" fill="#0F172A" radius={[0, 4, 4, 0]} barSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Row 2: Product Unit Price Trend & Discrepancy Frequency */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Product Purchase-Price Trends
              </h3>
              <p className="text-xs text-slate-500">
                Historical unit price observations used for Z-score deviation checks
              </p>
            </div>
            {products.length > 0 && (
              <select
                value={activeProduct?.id || ''}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg max-w-[260px]"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.canonicalName}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="h-60">
            {activeProduct && activeProduct.priceSamples.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={activeProduct.priceSamples}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748B' }} width={68} />
                  <Tooltip
                    formatter={(v: unknown) => [
                      formatCurrency(Number(v), currency),
                      `Unit Price / ${activeProduct.unit}`,
                    ]}
                  />
                  <Line
                    type="monotone"
                    dataKey="unitPrice"
                    stroke="#0F766E"
                    strokeWidth={2.5}
                    dot={{ r: 4, fill: '#0F766E' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                No historical price samples available for this product yet.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Discrepancy Frequency by Category
          </h3>
          {discrepancyFrequency.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">No discrepancies recorded.</p>
          ) : (
            <div className="space-y-3">
              {discrepancyFrequency.map((item) => (
                <div key={item.type} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-700 capitalize">{item.type}</span>
                    <span className="font-mono-num font-semibold text-slate-900">{item.count}</span>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-rose-600 rounded-full"
                      style={{
                        width: `${Math.min(100, (item.count / Math.max(1, discrepancies.length)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-4 border-t border-slate-100">
            <p className="text-xs font-semibold text-slate-800 mb-2">
              Pipeline Confidence by Modality
            </p>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              {modalityStats.map((m) => (
                <div key={m.modality} className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="capitalize text-slate-600">{m.modality}</p>
                  <p className="font-mono-num font-semibold text-slate-900 mt-0.5">
                    {m.count} docs · {m.avgConfidence}% avg
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Row 3: Product Purchasing Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h3 className="font-display text-sm font-semibold text-slate-900">
            Product-Wise Purchasing Summary
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Product</th>
                <th className="px-4 py-2.5 font-medium text-right">Total Quantity</th>
                <th className="px-4 py-2.5 font-medium text-right">Total Spend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {productTotals.map((p) => (
                <tr key={p.name}>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{p.name}</td>
                  <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                    {p.qty} {p.unit}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                    {formatCurrency(p.spend, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
