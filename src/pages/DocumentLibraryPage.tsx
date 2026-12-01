import { Search } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatBytes } from '../lib/intelligence';
import type { MediaType, ProcessingStatus } from '../types/billwise';

export function DocumentLibraryPage({
  onSelectDocument,
  onSelectTransaction,
  onGoUpload,
}: {
  onSelectDocument: (docId: string) => void;
  onSelectTransaction: (txId: string) => void;
  onGoUpload: () => void;
}) {
  const { documents } = useWorkspace();
  const [search, setSearch] = useState('');
  const [mediaFilter, setMediaFilter] = useState<'all' | MediaType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ProcessingStatus>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (mediaFilter !== 'all' && d.mediaType !== mediaFilter) return false;
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.fileName.toLowerCase().includes(q) ||
        d.docCategory.toLowerCase().includes(q) ||
        (d.sha256Hash || '').toLowerCase().includes(q) ||
        (d.rawText || '').toLowerCase().includes(q)
      );
    });
  }, [documents, search, mediaFilter, statusFilter]);

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search filename, category, hash, or text..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'image', 'document', 'audio', 'spreadsheet'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMediaFilter(m)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mediaFilter === m
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m === 'all' ? 'All Media' : m.charAt(0).toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | ProcessingStatus)}
          className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
        >
          <option value="all">All Statuses</option>
          <option value="uploaded">Uploaded</option>
          <option value="queued">Queued</option>
          <option value="processing">Processing</option>
          <option value="extracted">Extracted</option>
          <option value="review_required">Review Required</option>
          <option value="approved">Approved</option>
          <option value="failed">Failed</option>
        </select>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-600">No documents match your current filters.</p>
            <button
              type="button"
              onClick={onGoUpload}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              Upload Documents
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-3">Document</th>
                  <th className="px-4 py-3">Modality / Pipeline</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Confidence</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3 max-w-[300px]">
                      <p className="font-medium text-slate-900 truncate">{doc.fileName}</p>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        <span className="font-mono-num">{formatBytes(doc.fileSize)}</span>
                        {doc.isScannedPdf ? ' · Scanned PDF' : ''}
                        {doc.duplicateType ? (
                          <span className="text-amber-700 font-medium">
                            {' '}
                            · Potential Duplicate ({doc.duplicateType.replace(/_/g, ' ')})
                          </span>
                        ) : (
                          ''
                        )}
                        {doc.isDemo ? ' · Synthetic Demo' : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <span className="font-medium text-slate-800 capitalize">{doc.mediaType}</span>
                      <p className="text-slate-500 truncate max-w-[190px]">
                        {doc.pipeline || 'ingested'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 capitalize whitespace-nowrap">
                      {doc.docCategory.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">
                      <span
                        className={`font-medium capitalize ${
                          doc.status === 'approved'
                            ? 'text-emerald-700'
                            : doc.status === 'review_required'
                              ? 'text-amber-700'
                              : doc.status === 'failed'
                                ? 'text-rose-700'
                                : 'text-slate-700'
                        }`}
                      >
                        {doc.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-xs font-medium text-slate-800 whitespace-nowrap">
                      {Math.round((doc.overallConfidence || 0) * 100)}%
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3 text-xs font-medium">
                        <button
                          type="button"
                          onClick={() => onSelectDocument(doc.id)}
                          className="text-teal-700 hover:text-teal-800"
                        >
                          Review
                        </button>
                        {doc.linkedTransactionId && (
                          <button
                            type="button"
                            onClick={() => onSelectTransaction(doc.linkedTransactionId!)}
                            className="text-slate-600 hover:text-slate-900"
                          >
                            Transaction
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
