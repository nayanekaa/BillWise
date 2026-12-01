import { ArrowLeft, Check, Link2, Save } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { fetchAuthenticatedFileBlobUrl } from '../lib/api';
import {
  findTransactionAssociationCandidates,
  formatBytes,
  formatCurrency,
} from '../lib/intelligence';
import {
  approveDocumentWithEdits,
  logReviewAction,
  updateDocumentRecord,
  updateTransactionRecord,
} from '../lib/store';
import type { DocCategory, ExtractedField } from '../types/billwise';

const DOC_CATEGORIES: DocCategory[] = [
  'invoice',
  'receipt',
  'purchase_order',
  'quotation',
  'delivery_note',
  'payment_confirmation',
  'other',
];

export function DocumentReviewPage({
  documentId,
  onBack,
  onSelectTransaction,
}: {
  documentId: string;
  onBack: () => void;
  onSelectTransaction: (txId: string) => void;
}) {
  const { business, firebaseUser, documents, transactions } = useWorkspace();
  const doc = useMemo(() => documents.find((d) => d.id === documentId), [documents, documentId]);
  const linkedTx = useMemo(
    () => transactions.find((t) => t.id === doc?.linkedTransactionId),
    [transactions, doc?.linkedTransactionId]
  );

  const [category, setCategory] = useState<DocCategory>(doc?.docCategory || 'other');
  const [fields, setFields] = useState<ExtractedField[]>(doc?.extractedFields || []);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (doc) {
      setCategory(doc.docCategory);
      setFields(doc.extractedFields || []);
    }
  }, [doc]);

  // Fetch authenticated original binary for preview/playback
  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setBlobUrl(null);
    setPreviewError(null);

    if (doc?.fileUrl && !doc.isDemo) {
      fetchAuthenticatedFileBlobUrl(doc.fileUrl)
        .then((url) => {
          if (active) {
            createdUrl = url;
            setBlobUrl(url);
          } else {
            URL.revokeObjectURL(url);
          }
        })
        .catch(() => {
          if (active) setPreviewError('Original binary preview is unavailable; showing extracted text evidence.');
        });
    }

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [doc?.fileUrl, doc?.isDemo]);

  const associationCandidates = useMemo(() => {
    if (!doc) return [];
    const getVal = (name: string) => {
      const f = fields.find((x) => x.fieldName === name);
      return f ? f.correctedValue ?? f.normalizedValue : undefined;
    };
    return findTransactionAssociationCandidates(
      {
        invoiceNumber: getVal('invoice_number'),
        poReference: getVal('po_reference'),
        supplierName: getVal('supplier_name'),
        transactionDate: getVal('invoice_date'),
        totalAmount: Number(getVal('grand_total') || 0),
        productNames: getVal('product') ? [getVal('product')!] : [],
      },
      transactions.filter((t) => t.id !== doc.linkedTransactionId)
    );
  }, [doc, fields, transactions]);

  if (!doc || !business || !firebaseUser) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
        <p className="text-sm text-slate-600">Document not found.</p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
        >
          Back to Library
        </button>
      </div>
    );
  }

  const handleFieldEdit = (idx: number, newVal: string) => {
    setFields((prev) =>
      prev.map((f, i) =>
        i === idx
          ? {
              ...f,
              correctedValue: newVal,
              correctedBy: firebaseUser.email || 'user',
              correctedAt: new Date().toISOString().slice(0, 10),
            }
          : f
      )
    );
  };

  const handleSaveDraft = async () => {
    setSaving(true);
    setNotice(null);
    try {
      await updateDocumentRecord(business.id, doc.id, {
        docCategory: category,
        extractedFields: fields,
      });
      await logReviewAction(
        business.id,
        firebaseUser.uid,
        firebaseUser.email || '',
        'document',
        doc.id,
        'fields_corrected',
        `Saved manual field/category edits on "${doc.fileName}".`
      );
      setNotice('Field corrections saved with provenance history.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to save edits.');
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async () => {
    setSaving(true);
    setNotice(null);
    try {
      await approveDocumentWithEdits({
        businessId: business.id,
        ownerUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        document: doc,
        docCategory: category,
        updatedFields: fields,
        linkedTransaction: linkedTx,
      });
      setNotice('Document approved and synced with canonical transaction.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleManualAssociate = async (targetTxId: string, score: number) => {
    const targetTx = transactions.find((t) => t.id === targetTxId);
    if (!targetTx) return;
    setSaving(true);
    try {
      await updateTransactionRecord(business.id, targetTx.id, {
        linkedDocumentIds: Array.from(new Set([...targetTx.linkedDocumentIds, doc.id])),
        associationLinks: [
          ...targetTx.associationLinks.filter((l) => l.documentId !== doc.id),
          {
            documentId: doc.id,
            fileName: doc.fileName,
            mediaType: doc.mediaType,
            docCategory: category,
            matchScore: score,
            linkMethod: 'manual',
          },
        ],
      });
      await updateDocumentRecord(business.id, doc.id, { linkedTransactionId: targetTx.id });
      await logReviewAction(
        business.id,
        firebaseUser.uid,
        firebaseUser.email || '',
        'transaction',
        targetTx.id,
        'manual_association',
        `Manually associated "${doc.fileName}" with transaction ${targetTx.transactionCode}.`
      );
      setNotice(`Associated with transaction ${targetTx.transactionCode}.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="p-2 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg"
            aria-label="Back"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold text-slate-900 truncate">{doc.fileName}</h2>
            <p className="text-xs text-slate-500">
              {doc.mediaType} · {formatBytes(doc.fileSize)} ·{' '}
              <span className="font-mono-num">
                {Math.round((doc.overallConfidence || 0) * 100)}% confidence
              </span>{' '}
              · SHA-256 <span className="font-mono-num">{doc.sha256Hash.slice(0, 12)}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleSaveDraft}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Corrections</span>
          </button>
          <button
            type="button"
            onClick={handleApprove}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Approve Record</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {doc.duplicateType && (
        <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
          Duplicate Warning ({doc.duplicateType.replace(/_/g, ' ')}): This document resembles an
          existing record. BillWise never deletes duplicates automatically—please review before
          approving.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Pane: Original Media & Evidence */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Original Source & Evidence
            </h3>
            <span className="text-xs text-slate-500">
              {doc.pipeline || doc.mediaType}
              {doc.isScannedPdf ? ' · Scanned PDF' : ''}
            </span>
          </div>

          {blobUrl && doc.mediaType === 'image' && (
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
              <img
                src={blobUrl}
                alt={doc.fileName}
                referrerPolicy="no-referrer"
                className="w-full max-h-[460px] object-contain"
              />
            </div>
          )}

          {blobUrl && doc.mediaType === 'document' && doc.mimeType === 'application/pdf' && (
            <iframe
              src={blobUrl}
              title={doc.fileName}
              className="w-full h-[460px] border border-slate-200 rounded-lg"
            />
          )}

          {blobUrl && doc.mediaType === 'audio' && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
              <p className="text-xs font-medium text-slate-700">Original Voice Recording</p>
              <audio controls src={blobUrl} className="w-full" />
            </div>
          )}

          {previewError && <p className="text-xs text-slate-500">{previewError}</p>}

          {doc.transcript && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-700">
                Verbatim Audio Transcript ({doc.detectedLanguage || 'Detected Language'})
              </p>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-800 leading-relaxed">
                {doc.transcript}
              </div>
            </div>
          )}

          {doc.rawText && !doc.transcript && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-700">
                Extracted Text / OCR Source Trace
              </p>
              <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-700 whitespace-pre-wrap max-h-80 overflow-y-auto">
                {doc.rawText}
              </pre>
            </div>
          )}
        </div>

        {/* Right Pane: Classification, Editable Provenance Fields & Associations */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Document Classification & Extracted Fields
                </h3>
                <p className="text-xs text-slate-500">
                  Edit any uncertain value below; original OCR values and correction history are
                  preserved.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600">Category:</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as DocCategory)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg capitalize"
                >
                  {DOC_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {fields.length === 0 ? (
              <p className="text-sm text-slate-500 py-4">No structured fields extracted yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Field</th>
                      <th className="px-3 py-2 font-medium">Editable Normalized Value</th>
                      <th className="px-3 py-2 font-medium">Provenance & Evidence</th>
                      <th className="px-3 py-2 font-medium text-right">Conf.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {fields.map((field, idx) => (
                      <tr key={`${field.fieldName}-${idx}`}>
                        <td className="px-3 py-2.5 font-medium text-slate-800 whitespace-nowrap">
                          {field.fieldName.replace(/_/g, ' ')}
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            type="text"
                            value={field.correctedValue ?? field.normalizedValue}
                            onChange={(e) => handleFieldEdit(idx, e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
                          />
                          {field.correctedValue && field.correctedValue !== field.rawValue && (
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              Raw extracted: {field.rawValue}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-500">
                          <p>{field.evidenceLocation}</p>
                          <p className="text-[11px] text-slate-400">{field.method}</p>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num whitespace-nowrap">
                          <span
                            className={
                              field.confidence >= 0.85
                                ? 'text-emerald-700'
                                : field.confidence >= 0.7
                                  ? 'text-amber-700'
                                  : 'text-rose-700 font-semibold'
                            }
                          >
                            {Math.round(field.confidence * 100)}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Transaction Association Panel */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Transaction Association
              </h3>
              {linkedTx && (
                <button
                  type="button"
                  onClick={() => onSelectTransaction(linkedTx.id)}
                  className="text-xs font-medium text-teal-700 hover:text-teal-800"
                >
                  Open {linkedTx.transactionCode}
                </button>
              )}
            </div>

            {linkedTx ? (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {linkedTx.transactionCode} — {linkedTx.supplierName}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {linkedTx.transactionDate} · Invoice {linkedTx.invoiceNumber || 'None'} ·{' '}
                    <span className="font-mono-num">
                      {formatCurrency(linkedTx.totalAmount, linkedTx.currency)}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectTransaction(linkedTx.id)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  View Dossier
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-500">Not linked to a canonical transaction yet.</p>
            )}

            {associationCandidates.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <p className="text-xs font-medium text-slate-700">
                  Weighted Multi-Feature Candidates (S = Σ wᵢ × mᵢ)
                </p>
                {associationCandidates.slice(0, 3).map((cand) => (
                  <div
                    key={cand.transaction.id}
                    className="p-3 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold text-slate-900">
                        {cand.transaction.transactionCode} · {cand.transaction.supplierName} ·{' '}
                        <span className="font-mono-num text-teal-700">
                          S = {cand.score.toFixed(2)}
                        </span>
                      </p>
                      <p className="text-[11px] font-mono-num text-slate-500">
                        Inv:{cand.breakdown.invoiceScore} · PO:{cand.breakdown.poScore} · Sup:
                        {cand.breakdown.supplierScore} · Amt:{cand.breakdown.amountScore} · Date:
                        {cand.breakdown.dateScore}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleManualAssociate(cand.transaction.id, cand.score)}
                      disabled={saving}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-700 border border-teal-300 hover:bg-teal-50 rounded-lg"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Associate</span>
                    </button>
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
