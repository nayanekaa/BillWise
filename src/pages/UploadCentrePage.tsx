import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Square,
  Upload,
} from 'lucide-react';
import React, { useRef, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  convertSpreadsheet,
  previewSpreadsheet,
  processUploadedDocument,
  uploadDocumentFile,
} from '../lib/api';
import {
  detectDocumentDuplicate,
  formatBytes,
  normalizeEntityName,
  resolveSupplierCandidates,
} from '../lib/intelligence';
import {
  applyExtractedIntelligence,
  logReviewAction,
  makeId,
  runFullWorkspaceAudit,
  saveDocumentRecord,
  saveProcessingJob,
  saveSupplierRecord,
  saveTransactionRecord,
  updateDocumentRecord,
  updateProcessingJob,
} from '../lib/store';
import type { BillWiseDocument, MediaType, SpreadsheetPreview } from '../types/billwise';

interface QueueItem {
  localId: string;
  fileName: string;
  fileSize: number;
  mediaType?: MediaType;
  status: 'uploading' | 'queued' | 'processing' | 'extracted' | 'review_required' | 'mapping_required' | 'failed';
  documentId?: string;
  storagePath?: string;
  sha256Hash?: string;
  confidence?: number;
  pipeline?: string;
  duplicateWarning?: string;
  discrepanciesFound?: number;
  error?: string;
  spreadsheetPreview?: SpreadsheetPreview;
}

const CANONICAL_SHEET_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'supplierName', label: 'Supplier Name' },
  { key: 'supplierGstin', label: 'Supplier GSTIN' },
  { key: 'invoiceNumber', label: 'Invoice Number' },
  { key: 'poReference', label: 'PO Reference' },
  { key: 'transactionDate', label: 'Transaction Date' },
  { key: 'productName', label: 'Product / Item Name' },
  { key: 'quantity', label: 'Quantity' },
  { key: 'unit', label: 'Unit' },
  { key: 'unitPrice', label: 'Unit Price' },
  { key: 'subtotal', label: 'Subtotal' },
  { key: 'taxAmount', label: 'Tax Amount' },
  { key: 'totalAmount', label: 'Grand Total' },
  { key: 'currency', label: 'Currency' },
];

export function UploadCentrePage({
  onSelectDocument,
  onSelectTransaction,
}: {
  onSelectDocument: (docId: string) => void;
  onSelectTransaction: (txId: string) => void;
}) {
  const {
    business,
    firebaseUser,
    documents,
    suppliers,
    products,
    transactions,
    businessEvents,
    discrepancies,
  } = useWorkspace();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [queue, setQueue] = useState<QueueItem[]>([]);

  // Voice Note Recorder state
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordError, setRecordError] = useState<string | null>(null);

  // Interactive Spreadsheet Column Mapper state
  const [activeSheetItem, setActiveSheetItem] = useState<QueueItem | null>(null);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [selectedSheetName, setSelectedSheetName] = useState<string>('');
  const [importingSheet, setImportingSheet] = useState(false);
  const [sheetResultMsg, setSheetResultMsg] = useState<string | null>(null);

  const updateQueueItem = (localId: string, patch: Partial<QueueItem>) => {
    setQueue((prev) => prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item)));
  };

  const handleFiles = async (files: FileList | File[]) => {
    if (!business || !firebaseUser) return;
    const fileArray = Array.from(files);

    for (const file of fileArray) {
      const localId = makeId('q');
      const ext = file.name.toLowerCase().split('.').pop() || '';

      // Client-side early rejection for video or oversized files
      if (file.type.startsWith('video/') || ['mp4', 'mov', 'avi', 'mkv', 'wmv'].includes(ext)) {
        setQueue((prev) => [
          {
            localId,
            fileName: file.name,
            fileSize: file.size,
            status: 'failed',
            error: 'Video files are excluded from BillWise scope. Upload images, PDFs, DOCX, audio, or spreadsheets.',
          },
          ...prev,
        ]);
        continue;
      }

      if (file.size > 20 * 1024 * 1024) {
        setQueue((prev) => [
          {
            localId,
            fileName: file.name,
            fileSize: file.size,
            status: 'failed',
            error: 'File exceeds the 20 MB upload size limit.',
          },
          ...prev,
        ]);
        continue;
      }

      setQueue((prev) => [
        {
          localId,
          fileName: file.name,
          fileSize: file.size,
          status: 'uploading',
        },
        ...prev,
      ]);

      try {
        // Step 1: Upload & SHA-256 hash only (no OCR in upload route)
        const uploaded = await uploadDocumentFile(business.id, file);

        const exactDup = detectDocumentDuplicate(
          uploaded.sha256Hash,
          {},
          documents,
          transactions
        );

        const initialDoc: Omit<BillWiseDocument, 'createdAt' | 'updatedAt'> = {
          id: uploaded.documentId,
          businessId: business.id,
          ownerUid: firebaseUser.uid,
          fileName: uploaded.fileName,
          mediaType: uploaded.mediaType,
          mimeType: uploaded.mimeType,
          fileSize: uploaded.fileSize,
          sha256Hash: uploaded.sha256Hash,
          storagePath: uploaded.storagePath,
          fileUrl: uploaded.fileUrl,
          docCategory: 'other',
          status: 'queued',
          overallConfidence: 0,
          duplicateOfDocId: exactDup?.matchedId || '',
          duplicateType: exactDup?.duplicateType || '',
          extractedFields: [],
          isDemo: false,
        };

        await saveDocumentRecord(business.id, firebaseUser.uid, initialDoc);

        const jobId = makeId('job');
        await saveProcessingJob(business.id, firebaseUser.uid, {
          id: jobId,
          businessId: business.id,
          ownerUid: firebaseUser.uid,
          documentId: uploaded.documentId,
          pipeline: `${uploaded.mediaType}_pipeline`,
          status: 'queued',
        });

        updateQueueItem(localId, {
          status: 'processing',
          documentId: uploaded.documentId,
          storagePath: uploaded.storagePath,
          mediaType: uploaded.mediaType,
          sha256Hash: uploaded.sha256Hash,
          duplicateWarning: exactDup?.reason,
        });

        await updateDocumentRecord(business.id, uploaded.documentId, { status: 'processing' });
        await updateProcessingJob(business.id, jobId, { status: 'processing' });

        // Step 2: Route to asynchronous modality pipeline
        const extracted = await processUploadedDocument({
          businessId: business.id,
          storagePath: uploaded.storagePath,
          fileName: uploaded.fileName,
          mediaType: uploaded.mediaType,
          mimeType: uploaded.mimeType,
        });

        await updateProcessingJob(business.id, jobId, {
          status: 'completed',
          durationMs: extracted.durationMs,
        });

        // Spreadsheets open interactive column mapping before converting rows to transactions
        if (uploaded.mediaType === 'spreadsheet' && extracted.spreadsheetPreview) {
          await updateDocumentRecord(business.id, uploaded.documentId, {
            status: 'review_required',
            pipeline: extracted.pipeline,
            overallConfidence: extracted.overallConfidence,
            extractedFields: extracted.extractedFields,
          });
          const updatedItem: QueueItem = {
            localId,
            fileName: uploaded.fileName,
            fileSize: uploaded.fileSize,
            mediaType: 'spreadsheet',
            status: 'mapping_required',
            documentId: uploaded.documentId,
            storagePath: uploaded.storagePath,
            sha256Hash: uploaded.sha256Hash,
            pipeline: extracted.pipeline,
            spreadsheetPreview: extracted.spreadsheetPreview,
          };
          updateQueueItem(localId, updatedItem);
          setActiveSheetItem(updatedItem);
          setSelectedSheetName(extracted.spreadsheetPreview.activeSheet);
          setColumnMapping(extracted.spreadsheetPreview.suggestedMapping);
          setSheetResultMsg(null);
          continue;
        }

        // Step 3: Intelligence orchestration (supplier matching, weighted association, discrepancy audit)
        const result = await applyExtractedIntelligence({
          business,
          ownerUid: firebaseUser.uid,
          actorEmail: firebaseUser.email || '',
          document: initialDoc,
          extracted,
          existingDocs: [...documents, initialDoc],
          existingSuppliers: suppliers,
          existingProducts: products,
          existingTransactions: transactions,
          existingEvents: businessEvents,
          existingDiscrepancies: discrepancies,
        });

        const finalStatus =
          result.duplicateReason || extracted.overallConfidence < 0.85 || uploaded.mediaType === 'audio'
            ? 'review_required'
            : 'extracted';

        updateQueueItem(localId, {
          status: finalStatus,
          confidence: extracted.overallConfidence,
          pipeline: extracted.pipeline,
          duplicateWarning: result.duplicateReason || exactDup?.reason,
          discrepanciesFound: result.newDiscrepanciesCount,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Processing failed.';
        updateQueueItem(localId, { status: 'failed', error: message });
      }
    }
  };

  // Switch active sheet inside Spreadsheet Column Mapper
  const handleSheetChange = async (newSheet: string) => {
    if (!business || !activeSheetItem?.storagePath) return;
    try {
      const preview = await previewSpreadsheet({
        businessId: business.id,
        storagePath: activeSheetItem.storagePath,
        sheetName: newSheet,
      });
      setSelectedSheetName(preview.activeSheet);
      setColumnMapping(preview.suggestedMapping);
      setActiveSheetItem({ ...activeSheetItem, spreadsheetPreview: preview });
    } catch (err) {
      setSheetResultMsg(err instanceof Error ? err.message : 'Failed to switch sheet.');
    }
  };

  // Batch convert mapped spreadsheet rows into canonical transactions
  const handleConvertSpreadsheet = async () => {
    if (!business || !firebaseUser || !activeSheetItem?.storagePath || !activeSheetItem.documentId)
      return;
    setImportingSheet(true);
    setSheetResultMsg(null);
    try {
      const converted = await convertSpreadsheet({
        businessId: business.id,
        storagePath: activeSheetItem.storagePath,
        sheetName: selectedSheetName,
        columnMapping,
        defaultCurrency: business.currency || 'INR',
      });

      const createdTxs = [...transactions];
      const createdSups = [...suppliers];
      let importedCount = 0;
      let duplicateFlagged = 0;

      for (const rec of converted.records) {
        let supId = '';
        let supName = rec.supplierName;
        const supCandidates = resolveSupplierCandidates(supName, rec.supplierGstin, createdSups);
        if (supCandidates.length > 0 && supCandidates[0].score >= 0.88) {
          supId = supCandidates[0].supplier.id;
          supName = supCandidates[0].supplier.canonicalName;
        } else if (supCandidates.length === 0 && supName !== 'Unspecified Supplier') {
          const newSup = {
            id: makeId('sup'),
            businessId: business.id,
            ownerUid: firebaseUser.uid,
            canonicalName: supName,
            normalizedName: normalizeEntityName(supName) || 'supplier',
            aliases: [],
            gstin: rec.supplierGstin || '',
            address: '',
            phone: '',
            email: '',
            isDemo: false,
          };
          await saveSupplierRecord(business.id, firebaseUser.uid, newSup);
          supId = newSup.id;
          createdSups.push(newSup);
        }

        const dup = detectDocumentDuplicate(
          '',
          {
            supplierName: supName,
            invoiceNumber: rec.invoiceNumber,
            invoiceDate: rec.transactionDate,
            totalAmount: rec.totalAmount,
          },
          documents,
          createdTxs
        );
        if (dup) duplicateFlagged++;

        const txId = makeId('tx');
        const newTx = {
          id: txId,
          businessId: business.id,
          ownerUid: firebaseUser.uid,
          transactionCode: `TX-${String(createdTxs.length + 101).padStart(4, '0')}`,
          transactionType: 'purchase' as const,
          supplierId: supId,
          supplierName: supName,
          supplierGstin: rec.supplierGstin || '',
          invoiceNumber: rec.invoiceNumber || '',
          poReference: rec.poReference || '',
          transactionDate: rec.transactionDate,
          dueDate: '',
          currency: rec.currency || business.currency || 'INR',
          subtotal: rec.subtotal,
          taxAmount: rec.taxAmount,
          totalAmount: rec.totalAmount,
          confidence: rec.missingFields.length > 0 ? 0.82 : 0.96,
          reviewStatus: (dup || rec.missingFields.length > 0 ? 'pending_review' : 'approved') as
            | 'pending_review'
            | 'approved',
          lineItems: rec.lineItems.map((li) => ({
            ...li,
            sourceDocId: activeSheetItem.documentId,
            sourceCategory: 'other' as const,
          })),
          linkedDocumentIds: [activeSheetItem.documentId],
          associationLinks: [
            {
              documentId: activeSheetItem.documentId,
              fileName: activeSheetItem.fileName,
              mediaType: 'spreadsheet' as const,
              docCategory: 'other' as const,
              matchScore: 1,
              linkMethod: 'primary' as const,
            },
          ],
          paymentTerms: '',
          notes: dup
            ? `Spreadsheet import row(s) ${rec.rowNumbers.join(', ')} flagged: ${dup.reason}`
            : `Imported from "${activeSheetItem.fileName}" sheet "${selectedSheetName}" (row ${rec.rowNumbers.join(', ')}).`,
          isDemo: false,
        };
        await saveTransactionRecord(business.id, firebaseUser.uid, newTx);
        createdTxs.push(newTx);
        importedCount++;
      }

      await updateDocumentRecord(business.id, activeSheetItem.documentId, {
        status: 'approved',
        linkedTransactionId: createdTxs[createdTxs.length - 1]?.id || '',
      });

      await runFullWorkspaceAudit({
        businessId: business.id,
        ownerUid: firebaseUser.uid,
        actorEmail: firebaseUser.email || '',
        transactions: createdTxs,
        documents,
        events: businessEvents,
        products,
        existingDiscrepancies: discrepancies,
      });

      await logReviewAction(
        business.id,
        firebaseUser.uid,
        firebaseUser.email || '',
        'document',
        activeSheetItem.documentId,
        'spreadsheet_imported',
        `Imported ${importedCount} canonical transaction(s) from "${activeSheetItem.fileName}" (${duplicateFlagged} duplicate warning(s)).`
      );

      updateQueueItem(activeSheetItem.localId, { status: 'extracted', confidence: 0.95 });
      setSheetResultMsg(
        `Converted ${converted.totalRowsProcessed} row(s) into ${importedCount} canonical transaction(s). ${
          duplicateFlagged > 0 ? `${duplicateFlagged} potential duplicate(s) flagged for review.` : ''
        }`
      );
      setActiveSheetItem(null);
    } catch (err) {
      setSheetResultMsg(err instanceof Error ? err.message : 'Spreadsheet conversion failed.');
    } finally {
      setImportingSheet(false);
    }
  };

  // In-browser audio voice note recording
  const startRecording = async () => {
    setRecordError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, { type: 'audio/webm' });
        const file = new File(
          [blob],
          `Voice_Note_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.webm`,
          { type: 'audio/webm' }
        );
        handleFiles([file]);
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
    } catch {
      setRecordError('Microphone access was denied or unavailable. You can still upload WAV, MP3, or M4A audio files.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Universal Dropzone + Voice Recorder */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Universal Multimodal Ingestion
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Drop multiple business records. BillWise hashes each file (SHA-256), validates format
              & size, and routes it to the matching extraction pipeline.
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
              isDragging
                ? 'border-teal-600 bg-teal-50/40'
                : 'border-slate-300 hover:border-slate-400 bg-slate-50/50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".jpg,.jpeg,.png,.webp,.heic,.pdf,.docx,.wav,.mp3,.m4a,.webm,.ogg,.csv,.xlsx,.xls"
              onChange={(e) => {
                if (e.target.files?.length) {
                  handleFiles(e.target.files);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />
            <Upload className="w-8 h-8 text-teal-700 mx-auto mb-3" />
            <p className="text-sm font-semibold text-slate-900">
              Drop business files here or click to browse
            </p>
            <p className="text-xs text-slate-500 mt-1.5">
              Images (JPG, PNG, HEIC) · Documents (PDF, DOCX) · Audio (WAV, MP3, M4A) · Spreadsheets
              (CSV, XLSX) · Max 20 MB each
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Video files are explicitly excluded from processing.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-slate-400 shrink-0" />
              <span>Vision OCR + Layout</span>
            </div>
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-400 shrink-0" />
              <span>Digital & Scanned PDF</span>
            </div>
            <div className="flex items-center gap-2">
              <Mic className="w-4 h-4 text-slate-400 shrink-0" />
              <span>Speech-to-Event NLP</span>
            </div>
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-slate-400 shrink-0" />
              <span>Sheet Column Mapper</span>
            </div>
          </div>
        </div>

        {/* Direct Supplier Voice Note Recorder */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Record Business Voice Note
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Capture a delivery confirmation, damaged stock update, or payment note directly from
              your microphone. BillWise preserves the recording, transcribes it, and queues the
              extracted event for your confirmation.
            </p>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 italic">
              &ldquo;Today we received 30 cartons of sunflower oil. Two cartons were damaged.
              Remaining payment is due next week.&rdquo;
            </div>
          </div>

          <div className="space-y-2">
            {recordError && <p className="text-xs text-rose-700">{recordError}</p>}
            {!isRecording ? (
              <button
                type="button"
                onClick={startRecording}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
              >
                <Mic className="w-4 h-4 text-teal-400" />
                <span>Start Voice Recording</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={stopRecording}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors"
              >
                <Square className="w-4 h-4" />
                <span>Stop & Transcribe Recording</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {sheetResultMsg && (
        <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-900">
          {sheetResultMsg}
        </div>
      )}

      {/* Interactive Spreadsheet Column Mapper */}
      {activeSheetItem?.spreadsheetPreview && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900">
                Spreadsheet Column Mapping — {activeSheetItem.fileName}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {activeSheetItem.spreadsheetPreview.totalRows} data rows detected ·{' '}
                {activeSheetItem.spreadsheetPreview.duplicateRowCount} internal duplicate row(s)
              </p>
            </div>

            <div className="flex items-center gap-3">
              {activeSheetItem.spreadsheetPreview.sheetNames.length > 1 && (
                <select
                  value={selectedSheetName}
                  onChange={(e) => handleSheetChange(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {activeSheetItem.spreadsheetPreview.sheetNames.map((s) => (
                    <option key={s} value={s}>
                      Sheet: {s}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => setActiveSheetItem(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConvertSpreadsheet}
                disabled={importingSheet}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-60"
              >
                {importingSheet ? 'Importing Rows...' : 'Normalize & Import Transactions'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {CANONICAL_SHEET_FIELDS.map((field) => (
              <div key={field.key} className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">{field.label}</label>
                <select
                  value={columnMapping[field.key] || ''}
                  onChange={(e) =>
                    setColumnMapping((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">-- Not mapped --</option>
                  {activeSheetItem.spreadsheetPreview!.headers.map((h) => (
                    <option key={h} value={h}>
                      {h} ({activeSheetItem.spreadsheetPreview!.inferredTypes[h]})
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  {activeSheetItem.spreadsheetPreview.headers.map((h) => (
                    <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">
                      {h}
                      <span className="text-slate-400 font-normal ml-1">
                        ({activeSheetItem.spreadsheetPreview!.inferredTypes[h]})
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeSheetItem.spreadsheetPreview.sampleRows.map((row, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    {activeSheetItem.spreadsheetPreview!.headers.map((h) => (
                      <td key={h} className="px-3 py-2 text-slate-700 whitespace-nowrap">
                        {String(row[h] ?? '') || <span className="text-amber-600">missing</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Active Upload & Processing Queue */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-slate-900">
            Session Ingestion Queue
          </h3>
          <span className="font-mono-num text-xs text-slate-500">{queue.length} file(s)</span>
        </div>

        {queue.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">
            No files uploaded in this session yet. Drop files above or record a supplier voice note.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {queue.map((item) => (
              <div
                key={item.localId}
                className="py-3.5 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    {item.status === 'failed' ? (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    ) : item.status === 'extracted' || item.status === 'review_required' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <Loader2 className="w-4 h-4 text-teal-700 animate-spin shrink-0" />
                    )}
                    <p className="text-sm font-medium text-slate-900 truncate">{item.fileName}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono-num">{formatBytes(item.fileSize)}</span>
                    {item.mediaType && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{item.mediaType}</span>
                      </>
                    )}
                    {item.pipeline && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{item.pipeline}</span>
                      </>
                    )}
                    {typeof item.confidence === 'number' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">
                          {Math.round(item.confidence * 100)}% confidence
                        </span>
                      </>
                    )}
                    {item.sha256Hash && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">SHA-256 {item.sha256Hash.slice(0, 10)}</span>
                      </>
                    )}
                  </div>
                  {item.duplicateWarning && (
                    <p className="text-xs text-amber-700">Duplicate alert: {item.duplicateWarning}</p>
                  )}
                  {item.error && <p className="text-xs text-rose-700">{item.error}</p>}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span
                    className={`text-xs font-medium ${
                      item.status === 'failed'
                        ? 'text-rose-700'
                        : item.status === 'review_required' || item.status === 'mapping_required'
                          ? 'text-amber-700'
                          : item.status === 'extracted'
                            ? 'text-emerald-700'
                            : 'text-teal-700'
                    }`}
                  >
                    {item.status.replace(/_/g, ' ')}
                  </span>

                  {item.status === 'mapping_required' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSheetItem(item);
                        if (item.spreadsheetPreview) {
                          setSelectedSheetName(item.spreadsheetPreview.activeSheet);
                          setColumnMapping(item.spreadsheetPreview.suggestedMapping);
                        }
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                    >
                      Map Columns
                    </button>
                  )}

                  {item.documentId && item.status !== 'uploading' && item.status !== 'processing' && (
                    <button
                      type="button"
                      onClick={() => onSelectDocument(item.documentId!)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg"
                    >
                      Review Document
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recently Processed Business Documents shortcut */}
      {documents.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
          <p className="text-xs text-slate-600">
            Total stored documents in workspace:{' '}
            <strong className="font-mono-num text-slate-900">{documents.length}</strong> ·{' '}
            <strong className="font-mono-num text-slate-900">{transactions.length}</strong> unified
            transactions
          </p>
          {transactions[0] && (
            <button
              type="button"
              onClick={() => onSelectTransaction(transactions[0].id)}
              className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap"
            >
              Inspect Latest Transaction
            </button>
          )}
        </div>
      )}
    </div>
  );
}
