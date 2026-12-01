export type MediaType = 'image' | 'document' | 'audio' | 'spreadsheet';

export type DocCategory =
  | 'invoice'
  | 'receipt'
  | 'purchase_order'
  | 'quotation'
  | 'delivery_note'
  | 'payment_confirmation'
  | 'other';

export type ProcessingStatus =
  | 'uploaded'
  | 'queued'
  | 'processing'
  | 'extracted'
  | 'review_required'
  | 'approved'
  | 'failed';

export type TransactionType = 'purchase' | 'expense' | 'payment' | 'delivery' | 'quotation';

export type ReviewStatus = 'pending_review' | 'approved' | 'flagged' | 'rejected';

export type EventType =
  | 'delivery_update'
  | 'payment_update'
  | 'purchase_confirmation'
  | 'expense_report'
  | 'inventory_update'
  | 'other';

export type DiscrepancySeverity = 'low' | 'medium' | 'high';
export type DiscrepancyStatus = 'open' | 'resolved' | 'dismissed';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  businessId?: string;
  role: 'owner' | 'accountant' | 'operator';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Business {
  id: string;
  ownerUid: string;
  name: string;
  industry?: string;
  gstin?: string;
  currency: string;
  address?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Supplier {
  id: string;
  businessId: string;
  ownerUid: string;
  canonicalName: string;
  normalizedName: string;
  aliases: string[];
  gstin?: string;
  address?: string;
  phone?: string;
  email?: string;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PriceSample {
  date: string;
  unitPrice: number;
  supplierName: string;
  transactionId: string;
}

export interface Product {
  id: string;
  businessId: string;
  ownerUid: string;
  canonicalName: string;
  normalizedName: string;
  aliases: string[];
  unit: string;
  lastUnitPrice: number;
  avgUnitPrice: number;
  priceSamples: PriceSample[];
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExtractedField {
  fieldName: string;
  rawValue: string;
  normalizedValue: string;
  method: string;
  confidence: number;
  evidenceLocation: string;
  correctedValue?: string;
  correctedBy?: string;
  correctedAt?: string;
}

export interface BillWiseDocument {
  id: string;
  businessId: string;
  ownerUid: string;
  fileName: string;
  mediaType: MediaType;
  mimeType: string;
  fileSize: number;
  sha256Hash: string;
  storagePath?: string;
  fileUrl?: string;
  docCategory: DocCategory;
  status: ProcessingStatus;
  overallConfidence: number;
  pipeline?: string;
  pageCount?: number;
  isScannedPdf?: boolean;
  rawText?: string;
  transcript?: string;
  detectedLanguage?: string;
  duplicateOfDocId?: string;
  duplicateType?: string;
  errorMessage?: string;
  extractedFields: ExtractedField[];
  linkedTransactionId?: string;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProcessingJob {
  id: string;
  businessId: string;
  ownerUid: string;
  documentId: string;
  pipeline: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  durationMs?: number;
  errorMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LineItem {
  productName: string;
  description?: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  lineTotal: number;
  sourceDocId?: string;
  sourceCategory?: DocCategory;
}

export interface AssociationBreakdown {
  invoiceScore: number;
  poScore: number;
  supplierScore: number;
  amountScore: number;
  dateScore: number;
  productScore: number;
}

export interface AssociationLink {
  documentId: string;
  fileName: string;
  mediaType: MediaType;
  docCategory: DocCategory;
  matchScore: number;
  linkMethod: 'auto_weighted' | 'manual' | 'primary';
  breakdown?: AssociationBreakdown;
}

export interface Transaction {
  id: string;
  businessId: string;
  ownerUid: string;
  transactionCode: string;
  transactionType: TransactionType;
  supplierId?: string;
  supplierName: string;
  supplierGstin?: string;
  invoiceNumber?: string;
  poReference?: string;
  transactionDate: string;
  dueDate?: string;
  currency: string;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  confidence: number;
  reviewStatus: ReviewStatus;
  lineItems: LineItem[];
  linkedDocumentIds: string[];
  associationLinks: AssociationLink[];
  paymentTerms?: string;
  notes?: string;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessEvent {
  id: string;
  businessId: string;
  ownerUid: string;
  documentId: string;
  transactionId?: string;
  eventType: EventType;
  transcript: string;
  language?: string;
  supplierName?: string;
  product?: string;
  quantityReceived?: number;
  damagedQuantity?: number;
  amount?: number;
  paymentStatus?: string;
  confidence: number;
  confirmed: boolean;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Discrepancy {
  id: string;
  businessId: string;
  ownerUid: string;
  transactionId?: string;
  documentIds: string[];
  type: string;
  severity: DiscrepancySeverity;
  description: string;
  affectedFields: string[];
  evidence: string;
  suggestedAction: string;
  status: DiscrepancyStatus;
  resolutionNote?: string;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReviewAction {
  id: string;
  businessId: string;
  ownerUid: string;
  targetType: 'document' | 'transaction' | 'supplier' | 'discrepancy' | 'event';
  targetId: string;
  action: string;
  summary: string;
  actorEmail: string;
  createdAt?: unknown;
}

export interface SupplierMatchCandidate {
  supplier: Supplier;
  score: number;
  method: 'exact_gstin' | 'exact_name' | 'fuzzy_token_set';
}

export interface TransactionAssociationCandidate {
  transaction: Transaction;
  score: number;
  breakdown: AssociationBreakdown;
  recommendation: 'auto_link' | 'review_candidate' | 'low_match';
}

export interface SpreadsheetPreview {
  sheetNames: string[];
  activeSheet: string;
  headers: string[];
  inferredTypes: Record<string, 'date' | 'number' | 'currency' | 'text'>;
  suggestedMapping: Record<string, string>;
  sampleRows: Record<string, unknown>[];
  totalRows: number;
  missingValueSummary: Record<string, number>;
  duplicateRowCount: number;
}

export interface ExtractedPayloadFromServer {
  docCategory: DocCategory;
  overallConfidence: number;
  pipeline: string;
  pageCount?: number;
  isScannedPdf?: boolean;
  rawText?: string;
  transcript?: string;
  detectedLanguage?: string;
  extractedFields: ExtractedField[];
  structured: {
    supplierName?: string;
    supplierAddress?: string;
    supplierGstin?: string;
    invoiceNumber?: string;
    poReference?: string;
    invoiceDate?: string;
    dueDate?: string;
    currency?: string;
    subtotal?: number;
    taxAmount?: number;
    totalAmount?: number;
    paymentTerms?: string;
    lineItems?: LineItem[];
  };
  audioEvent?: {
    eventType: EventType;
    supplierName?: string;
    product?: string;
    quantityReceived?: number;
    damagedQuantity?: number;
    amount?: number;
    paymentStatus?: string;
    confidence: number;
  };
  durationMs: number;
}

export type AppPage =
  | 'dashboard'
  | 'upload'
  | 'documents'
  | 'document-review'
  | 'transactions'
  | 'transaction-details'
  | 'suppliers'
  | 'reviews'
  | 'discrepancies'
  | 'analytics'
  | 'search'
  | 'settings';
