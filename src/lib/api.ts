import type { ExtractedPayloadFromServer, MediaType, SpreadsheetPreview } from '../types/billwise';
import { auth } from './firebase';

async function getAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in before performing this action.');
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    ...(extra || {}),
  };
}

export interface UploadResponse {
  documentId: string;
  fileName: string;
  mediaType: MediaType;
  mimeType: string;
  fileSize: number;
  sha256Hash: string;
  storagePath: string;
  fileUrl: string;
}

export async function uploadDocumentFile(businessId: string, file: File): Promise<UploadResponse> {
  const headers = await getAuthHeaders();
  const formData = new FormData();
  formData.append('businessId', businessId);
  formData.append('file', file);

  const res = await fetch('/api/documents/upload', {
    method: 'POST',
    headers,
    body: formData,
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to upload file.');
  }
  return data as UploadResponse;
}

export async function processUploadedDocument(payload: {
  businessId: string;
  storagePath: string;
  fileName: string;
  mediaType: MediaType;
  mimeType: string;
}): Promise<ExtractedPayloadFromServer & { spreadsheetPreview?: SpreadsheetPreview }> {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/documents/process', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Document processing pipeline failed.');
  }
  return data;
}

export async function previewSpreadsheet(payload: {
  businessId: string;
  storagePath: string;
  sheetName?: string;
}): Promise<SpreadsheetPreview> {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/spreadsheets/preview', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to inspect spreadsheet.');
  }
  return data as SpreadsheetPreview;
}

export async function convertSpreadsheet(payload: {
  businessId: string;
  storagePath: string;
  sheetName?: string;
  columnMapping: Record<string, string>;
  defaultCurrency: string;
}): Promise<{
  records: Array<{
    supplierName: string;
    supplierGstin?: string;
    invoiceNumber?: string;
    poReference?: string;
    transactionDate: string;
    currency: string;
    subtotal: number;
    taxAmount: number;
    totalAmount: number;
    lineItems: Array<{
      productName: string;
      quantity: number;
      unit: string;
      unitPrice: number;
      lineTotal: number;
    }>;
    missingFields: string[];
    rowNumbers: number[];
  }>;
  totalRowsProcessed: number;
  skippedEmptyRows: number;
}> {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/spreadsheets/convert', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Failed to convert spreadsheet rows.');
  }
  return data;
}

export async function fetchAuthenticatedFileBlobUrl(fileUrl: string): Promise<string> {
  const headers = await getAuthHeaders();
  const res = await fetch(fileUrl, { headers });
  if (!res.ok) {
    throw new Error('Original file is unavailable on server storage.');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function runNaturalLanguageSearch(
  question: string,
  businessContext: Record<string, unknown>
): Promise<{
  answer: string;
  matchedTransactionIds: string[];
  matchedSupplierNames: string[];
  methodologyNote: string;
}> {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/search/nl', {
    method: 'POST',
    headers,
    body: JSON.stringify({ question, businessContext }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Natural-language query failed.');
  }
  return data;
}
