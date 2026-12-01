import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import type {
  AssociationLink,
  BillWiseDocument,
  Business,
  BusinessEvent,
  Discrepancy,
  DocCategory,
  ExtractedField,
  ExtractedPayloadFromServer,
  LineItem,
  ProcessingJob,
  Product,
  ReviewAction,
  Supplier,
  Transaction,
  UserProfile,
} from '../types/billwise';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  detectDocumentDuplicate,
  findTransactionAssociationCandidates,
  normalizeEntityName,
  resolveSupplierCandidates,
  runDiscrepancyEngine,
  tokenSetRatio,
} from './intelligence';

export function makeId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${raw}`;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v;
  }
  return clean;
}

// ─── User & Business Operations ────────────────────────────────────

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string
): Promise<UserProfile> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const profile: Record<string, unknown> = {
      uid,
      email: email.slice(0, 254),
      displayName: (displayName || email.split('@')[0] || 'Business Owner').slice(0, 120),
      role: 'owner',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, profile);
    return {
      uid,
      email: String(profile.email),
      displayName: String(profile.displayName),
      role: 'owner',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createBusinessWorkspace(
  ownerUid: string,
  input: { name: string; industry: string; gstin: string; currency: string; address: string }
): Promise<Business> {
  const businessId = makeId('biz');
  const bizPath = `businesses/${businessId}`;
  try {
    const payload = stripUndefined({
      id: businessId,
      ownerUid,
      name: input.name.trim().slice(0, 160),
      industry: input.industry.trim().slice(0, 80),
      gstin: input.gstin.trim().toUpperCase().slice(0, 32),
      currency: (input.currency || 'INR').trim().toUpperCase().slice(0, 8),
      address: input.address.trim().slice(0, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'businesses', businessId), payload);

    await updateDoc(doc(db, 'users', ownerUid), {
      businessId,
      updatedAt: serverTimestamp(),
    });

    return {
      id: businessId,
      ownerUid,
      name: String(payload.name),
      industry: String(payload.industry || ''),
      gstin: String(payload.gstin || ''),
      currency: String(payload.currency),
      address: String(payload.address || ''),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, bizPath);
  }
}

export async function updateBusinessWorkspace(
  businessId: string,
  input: { name: string; industry: string; gstin: string; currency: string; address: string }
): Promise<void> {
  const bizPath = `businesses/${businessId}`;
  try {
    await updateDoc(doc(db, 'businesses', businessId), {
      name: input.name.trim().slice(0, 160),
      industry: input.industry.trim().slice(0, 80),
      gstin: input.gstin.trim().toUpperCase().slice(0, 32),
      currency: (input.currency || 'INR').trim().toUpperCase().slice(0, 8),
      address: input.address.trim().slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, bizPath);
  }
}

// ─── Audit Trail Logging ───────────────────────────────────────────

export async function logReviewAction(
  businessId: string,
  ownerUid: string,
  actorEmail: string,
  targetType: ReviewAction['targetType'],
  targetId: string,
  action: string,
  summary: string
): Promise<void> {
  const id = makeId('act');
  const path = `businesses/${businessId}/reviewActions/${id}`;
  try {
    await setDoc(doc(db, 'businesses', businessId, 'reviewActions', id), {
      id,
      businessId,
      ownerUid,
      targetType,
      targetId: targetId.slice(0, 128),
      action: action.slice(0, 80),
      summary: summary.slice(0, 500),
      actorEmail: actorEmail.slice(0, 254),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// ─── CRUD Helpers for Business-Scoped Collections ──────────────────

export async function saveDocumentRecord(
  businessId: string,
  ownerUid: string,
  docData: Omit<BillWiseDocument, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `businesses/${businessId}/documents/${docData.id}`;
  try {
    const payload = stripUndefined({
      ...docData,
      businessId,
      ownerUid,
      fileName: docData.fileName.slice(0, 255),
      extractedFields: (docData.extractedFields || []).slice(0, 50),
      rawText: docData.rawText ? docData.rawText.slice(0, 55000) : undefined,
      transcript: docData.transcript ? docData.transcript.slice(0, 19000) : undefined,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'businesses', businessId, 'documents', docData.id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateDocumentRecord(
  businessId: string,
  documentId: string,
  patch: Partial<
    Pick<
      BillWiseDocument,
      | 'docCategory'
      | 'status'
      | 'overallConfidence'
      | 'pipeline'
      | 'pageCount'
      | 'isScannedPdf'
      | 'rawText'
      | 'transcript'
      | 'detectedLanguage'
      | 'duplicateOfDocId'
      | 'duplicateType'
      | 'errorMessage'
      | 'extractedFields'
      | 'linkedTransactionId'
    >
  >
): Promise<void> {
  const path = `businesses/${businessId}/documents/${documentId}`;
  try {
    const cleanPatch = stripUndefined({
      ...patch,
      extractedFields: patch.extractedFields ? patch.extractedFields.slice(0, 50) : undefined,
      rawText: patch.rawText ? patch.rawText.slice(0, 55000) : undefined,
      transcript: patch.transcript ? patch.transcript.slice(0, 19000) : undefined,
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'businesses', businessId, 'documents', documentId), cleanPatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveProcessingJob(
  businessId: string,
  ownerUid: string,
  job: Omit<ProcessingJob, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `businesses/${businessId}/processingJobs/${job.id}`;
  try {
    await setDoc(
      doc(db, 'businesses', businessId, 'processingJobs', job.id),
      stripUndefined({
        ...job,
        businessId,
        ownerUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateProcessingJob(
  businessId: string,
  jobId: string,
  patch: Pick<ProcessingJob, 'status' | 'durationMs' | 'errorMessage'>
): Promise<void> {
  const path = `businesses/${businessId}/processingJobs/${jobId}`;
  try {
    await updateDoc(
      doc(db, 'businesses', businessId, 'processingJobs', jobId),
      stripUndefined({
        ...patch,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveSupplierRecord(
  businessId: string,
  ownerUid: string,
  supplier: Omit<Supplier, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `businesses/${businessId}/suppliers/${supplier.id}`;
  try {
    await setDoc(
      doc(db, 'businesses', businessId, 'suppliers', supplier.id),
      stripUndefined({
        ...supplier,
        businessId,
        ownerUid,
        canonicalName: supplier.canonicalName.slice(0, 160),
        normalizedName: supplier.normalizedName.slice(0, 160),
        aliases: (supplier.aliases || []).slice(0, 25),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateSupplierRecord(
  businessId: string,
  supplierId: string,
  patch: Partial<
    Pick<Supplier, 'canonicalName' | 'normalizedName' | 'aliases' | 'gstin' | 'address' | 'phone' | 'email'>
  >
): Promise<void> {
  const path = `businesses/${businessId}/suppliers/${supplierId}`;
  try {
    await updateDoc(
      doc(db, 'businesses', businessId, 'suppliers', supplierId),
      stripUndefined({
        ...patch,
        aliases: patch.aliases ? patch.aliases.slice(0, 25) : undefined,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteSupplierRecord(businessId: string, supplierId: string): Promise<void> {
  const path = `businesses/${businessId}/suppliers/${supplierId}`;
  try {
    await deleteDoc(doc(db, 'businesses', businessId, 'suppliers', supplierId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveProductRecord(
  businessId: string,
  ownerUid: string,
  product: Omit<Product, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `businesses/${businessId}/products/${product.id}`;
  try {
    await setDoc(
      doc(db, 'businesses', businessId, 'products', product.id),
      stripUndefined({
        ...product,
        businessId,
        ownerUid,
        canonicalName: product.canonicalName.slice(0, 160),
        normalizedName: product.normalizedName.slice(0, 160),
        aliases: (product.aliases || []).slice(0, 25),
        priceSamples: (product.priceSamples || []).slice(-60),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateProductRecord(
  businessId: string,
  productId: string,
  patch: Partial<Pick<Product, 'canonicalName' | 'normalizedName' | 'aliases' | 'unit' | 'lastUnitPrice' | 'avgUnitPrice' | 'priceSamples'>>
): Promise<void> {
  const path = `businesses/${businessId}/products/${productId}`;
  try {
    await updateDoc(
      doc(db, 'businesses', businessId, 'products', productId),
      stripUndefined({
        ...patch,
        priceSamples: patch.priceSamples ? patch.priceSamples.slice(-60) : undefined,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveTransactionRecord(
  businessId: string,
  ownerUid: string,
  tx: Omit<Transaction, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `businesses/${businessId}/transactions/${tx.id}`;
  try {
    await setDoc(
      doc(db, 'businesses', businessId, 'transactions', tx.id),
      stripUndefined({
        ...tx,
        businessId,
        ownerUid,
        supplierName: (tx.supplierName || 'Unspecified Supplier').slice(0, 160),
        lineItems: (tx.lineItems || []).slice(0, 100),
        linkedDocumentIds: (tx.linkedDocumentIds || []).slice(0, 20),
        associationLinks: (tx.associationLinks || []).slice(0, 20),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTransactionRecord(
  businessId: string,
  transactionId: string,
  patch: Partial<
    Pick<
      Transaction,
      | 'transactionType'
      | 'supplierId'
      | 'supplierName'
      | 'supplierGstin'
      | 'invoiceNumber'
      | 'poReference'
      | 'transactionDate'
      | 'dueDate'
      | 'currency'
      | 'subtotal'
      | 'taxAmount'
      | 'totalAmount'
      | 'confidence'
      | 'reviewStatus'
      | 'lineItems'
      | 'linkedDocumentIds'
      | 'associationLinks'
      | 'paymentTerms'
      | 'notes'
    >
  >
): Promise<void> {
  const path = `businesses/${businessId}/transactions/${transactionId}`;
  try {
    await updateDoc(
      doc(db, 'businesses', businessId, 'transactions', transactionId),
      stripUndefined({
        ...patch,
        lineItems: patch.lineItems ? patch.lineItems.slice(0, 100) : undefined,
        linkedDocumentIds: patch.linkedDocumentIds ? patch.linkedDocumentIds.slice(0, 20) : undefined,
        associationLinks: patch.associationLinks ? patch.associationLinks.slice(0, 20) : undefined,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveBusinessEventRecord(
  businessId: string,
  ownerUid: string,
  ev: Omit<BusinessEvent, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `businesses/${businessId}/businessEvents/${ev.id}`;
  try {
    await setDoc(
      doc(db, 'businesses', businessId, 'businessEvents', ev.id),
      stripUndefined({
        ...ev,
        businessId,
        ownerUid,
        transcript: (ev.transcript || '').slice(0, 19000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateBusinessEventRecord(
  businessId: string,
  eventId: string,
  patch: Partial<
    Pick<
      BusinessEvent,
      | 'transactionId'
      | 'eventType'
      | 'supplierName'
      | 'product'
      | 'quantityReceived'
      | 'damagedQuantity'
      | 'amount'
      | 'paymentStatus'
      | 'confirmed'
    >
  >
): Promise<void> {
  const path = `businesses/${businessId}/businessEvents/${eventId}`;
  try {
    await updateDoc(
      doc(db, 'businesses', businessId, 'businessEvents', eventId),
      stripUndefined({
        ...patch,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveDiscrepancyRecord(
  businessId: string,
  ownerUid: string,
  disc: Omit<Discrepancy, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `businesses/${businessId}/discrepancies/${disc.id}`;
  try {
    await setDoc(
      doc(db, 'businesses', businessId, 'discrepancies', disc.id),
      stripUndefined({
        ...disc,
        businessId,
        ownerUid,
        documentIds: (disc.documentIds || []).slice(0, 20),
        affectedFields: (disc.affectedFields || []).slice(0, 20),
        description: disc.description.slice(0, 1000),
        evidence: disc.evidence.slice(0, 1000),
        suggestedAction: disc.suggestedAction.slice(0, 500),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateDiscrepancyRecord(
  businessId: string,
  discrepancyId: string,
  patch: Pick<Discrepancy, 'status' | 'resolutionNote'>
): Promise<void> {
  const path = `businesses/${businessId}/discrepancies/${discrepancyId}`;
  try {
    await updateDoc(
      doc(db, 'businesses', businessId, 'discrepancies', discrepancyId),
      stripUndefined({
        ...patch,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// ─── Full Post-Extraction Intelligence Orchestrator ────────────────

export async function applyExtractedIntelligence(params: {
  business: Business;
  ownerUid: string;
  actorEmail: string;
  document: BillWiseDocument;
  extracted: ExtractedPayloadFromServer;
  existingDocs: BillWiseDocument[];
  existingSuppliers: Supplier[];
  existingProducts: Product[];
  existingTransactions: Transaction[];
  existingEvents: BusinessEvent[];
  existingDiscrepancies: Discrepancy[];
}): Promise<{
  transactionId?: string;
  eventId?: string;
  duplicateReason?: string;
  newDiscrepanciesCount: number;
}> {
  const {
    business,
    ownerUid,
    actorEmail,
    document,
    extracted,
    existingDocs,
    existingSuppliers,
    existingProducts,
    existingTransactions,
    existingEvents,
    existingDiscrepancies,
  } = params;

  const s = extracted.structured || {};
  const dupMatch = detectDocumentDuplicate(
    document.sha256Hash,
    {
      supplierName: s.supplierName,
      invoiceNumber: s.invoiceNumber,
      invoiceDate: s.invoiceDate,
      totalAmount: s.totalAmount,
    },
    existingDocs,
    existingTransactions,
    document.id
  );

  // Resolve supplier (only auto-link exact GSTIN or high-confidence >= 0.88 match)
  let resolvedSupplierId: string | undefined;
  let canonicalSupplierName = s.supplierName || extracted.audioEvent?.supplierName || '';
  const updatedSuppliers = [...existingSuppliers];

  if (canonicalSupplierName) {
    const candidates = resolveSupplierCandidates(canonicalSupplierName, s.supplierGstin, existingSuppliers);
    if (candidates.length > 0 && candidates[0].score >= 0.88) {
      resolvedSupplierId = candidates[0].supplier.id;
      canonicalSupplierName = candidates[0].supplier.canonicalName;
    } else if (candidates.length === 0) {
      // Brand new supplier
      const newSup: Omit<Supplier, 'createdAt' | 'updatedAt'> = {
        id: makeId('sup'),
        businessId: business.id,
        ownerUid,
        canonicalName: canonicalSupplierName,
        normalizedName: normalizeEntityName(canonicalSupplierName) || 'unnamed',
        aliases: [],
        gstin: s.supplierGstin || '',
        address: s.supplierAddress || '',
        phone: '',
        email: '',
        isDemo: false,
      };
      await saveSupplierRecord(business.id, ownerUid, newSup);
      resolvedSupplierId = newSup.id;
      updatedSuppliers.push(newSup);
    }
    // Note: if 0.62 <= score < 0.88, leave unresolved so user confirms in Review Centre!
  }

  // Handle Audio Business Event
  let createdEvent: BusinessEvent | undefined;
  if (document.mediaType === 'audio' && extracted.audioEvent) {
    const evId = makeId('evt');
    const evObj: Omit<BusinessEvent, 'createdAt' | 'updatedAt'> = {
      id: evId,
      businessId: business.id,
      ownerUid,
      documentId: document.id,
      eventType: extracted.audioEvent.eventType,
      transcript: extracted.transcript || '',
      language: extracted.detectedLanguage || 'English',
      supplierName: canonicalSupplierName || extracted.audioEvent.supplierName || '',
      product: extracted.audioEvent.product || '',
      quantityReceived: extracted.audioEvent.quantityReceived || 0,
      damagedQuantity: extracted.audioEvent.damagedQuantity || 0,
      amount: extracted.audioEvent.amount || 0,
      paymentStatus: extracted.audioEvent.paymentStatus || 'pending',
      confidence: extracted.audioEvent.confidence,
      confirmed: false, // Uncertain audio details must always be confirmed by the user
      isDemo: false,
    };

    // Check weighted association with existing transactions
    const assocCandidates = findTransactionAssociationCandidates(
      {
        invoiceNumber: s.invoiceNumber,
        poReference: s.poReference,
        supplierId: resolvedSupplierId,
        supplierName: canonicalSupplierName || extracted.audioEvent.supplierName,
        transactionDate: s.invoiceDate,
        totalAmount: extracted.audioEvent.amount,
        productNames: extracted.audioEvent.product ? [extracted.audioEvent.product] : [],
      },
      existingTransactions
    );

    if (assocCandidates.length > 0 && assocCandidates[0].recommendation === 'auto_link') {
      const targetTx = assocCandidates[0].transaction;
      evObj.transactionId = targetTx.id;
      const newLink: AssociationLink = {
        documentId: document.id,
        fileName: document.fileName,
        mediaType: document.mediaType,
        docCategory: extracted.docCategory,
        matchScore: assocCandidates[0].score,
        linkMethod: 'auto_weighted',
        breakdown: assocCandidates[0].breakdown,
      };
      await updateTransactionRecord(business.id, targetTx.id, {
        linkedDocumentIds: Array.from(new Set([...targetTx.linkedDocumentIds, document.id])),
        associationLinks: [...targetTx.associationLinks, newLink],
      });
    }

    await saveBusinessEventRecord(business.id, ownerUid, evObj);
    createdEvent = evObj;
  }

  // Handle Transaction Association or Canonical Transaction Creation for Images & Documents
  let linkedTransactionId = createdEvent?.transactionId;
  const updatedTransactions = [...existingTransactions];

  if (document.mediaType === 'image' || document.mediaType === 'document') {
    const taggedLineItems: LineItem[] = (s.lineItems || []).map((li) => ({
      ...li,
      sourceDocId: document.id,
      sourceCategory: extracted.docCategory,
    }));

    const assocCandidates = findTransactionAssociationCandidates(
      {
        invoiceNumber: s.invoiceNumber,
        poReference: s.poReference,
        supplierId: resolvedSupplierId,
        supplierName: canonicalSupplierName,
        transactionDate: s.invoiceDate,
        totalAmount: s.totalAmount,
        productNames: taggedLineItems.map((li) => li.productName),
      },
      existingTransactions
    );

    if (
      !dupMatch &&
      assocCandidates.length > 0 &&
      assocCandidates[0].recommendation === 'auto_link'
    ) {
      const targetTx = assocCandidates[0].transaction;
      linkedTransactionId = targetTx.id;
      const newLink: AssociationLink = {
        documentId: document.id,
        fileName: document.fileName,
        mediaType: document.mediaType,
        docCategory: extracted.docCategory,
        matchScore: assocCandidates[0].score,
        linkMethod: 'auto_weighted',
        breakdown: assocCandidates[0].breakdown,
      };
      const mergedItems = [...(targetTx.lineItems || []), ...taggedLineItems].slice(0, 100);
      const patch = {
        invoiceNumber: targetTx.invoiceNumber || s.invoiceNumber || '',
        poReference: targetTx.poReference || s.poReference || '',
        subtotal: targetTx.subtotal || s.subtotal || 0,
        taxAmount: targetTx.taxAmount || s.taxAmount || 0,
        totalAmount: targetTx.totalAmount || s.totalAmount || 0,
        lineItems: mergedItems,
        linkedDocumentIds: Array.from(new Set([...targetTx.linkedDocumentIds, document.id])),
        associationLinks: [...targetTx.associationLinks, newLink],
      };
      await updateTransactionRecord(business.id, targetTx.id, patch);
      const idx = updatedTransactions.findIndex((t) => t.id === targetTx.id);
      if (idx >= 0) updatedTransactions[idx] = { ...targetTx, ...patch };
    } else {
      // Create new canonical transaction (even if partial — never reject a document for missing fields!)
      const txId = makeId('tx');
      const txCode = `TX-${String(existingTransactions.length + 101).padStart(4, '0')}`;
      const txType: Transaction['transactionType'] =
        extracted.docCategory === 'payment_confirmation'
          ? 'payment'
          : extracted.docCategory === 'quotation'
            ? 'quotation'
            : extracted.docCategory === 'delivery_note'
              ? 'delivery'
              : extracted.docCategory === 'receipt'
                ? 'expense'
                : 'purchase';

      const newTx: Omit<Transaction, 'createdAt' | 'updatedAt'> = {
        id: txId,
        businessId: business.id,
        ownerUid,
        transactionCode: txCode,
        transactionType: txType,
        supplierId: resolvedSupplierId || '',
        supplierName: canonicalSupplierName || 'Unspecified Supplier',
        supplierGstin: s.supplierGstin || '',
        invoiceNumber: s.invoiceNumber || '',
        poReference: s.poReference || '',
        transactionDate: s.invoiceDate || new Date().toISOString().slice(0, 10),
        dueDate: s.dueDate || '',
        currency: s.currency || business.currency || 'INR',
        subtotal: s.subtotal || 0,
        taxAmount: s.taxAmount || 0,
        totalAmount: s.totalAmount || 0,
        confidence: extracted.overallConfidence,
        reviewStatus: dupMatch || extracted.overallConfidence < 0.85 ? 'pending_review' : 'pending_review',
        lineItems: taggedLineItems,
        linkedDocumentIds: [document.id],
        associationLinks: [
          {
            documentId: document.id,
            fileName: document.fileName,
            mediaType: document.mediaType,
            docCategory: extracted.docCategory,
            matchScore: 1,
            linkMethod: 'primary',
          },
        ],
        paymentTerms: s.paymentTerms || '',
        notes: dupMatch ? `Flagged during ingestion: ${dupMatch.reason}` : '',
        isDemo: false,
      };
      await saveTransactionRecord(business.id, ownerUid, newTx);
      linkedTransactionId = txId;
      updatedTransactions.push(newTx);

      // Update product catalog & historical price samples
      for (const li of taggedLineItems) {
        if (!li.productName || li.unitPrice <= 0) continue;
        const matchProd = existingProducts.find(
          (p) => tokenSetRatio(p.canonicalName, li.productName) >= 0.82
        );
        const sample = {
          date: newTx.transactionDate,
          unitPrice: li.unitPrice,
          supplierName: newTx.supplierName,
          transactionId: txId,
        };
        if (matchProd) {
          const samples = [...(matchProd.priceSamples || []), sample].slice(-60);
          const avg = Number(
            (samples.reduce((sum, x) => sum + x.unitPrice, 0) / samples.length).toFixed(2)
          );
          await updateProductRecord(business.id, matchProd.id, {
            lastUnitPrice: li.unitPrice,
            avgUnitPrice: avg,
            priceSamples: samples,
          });
        } else {
          await saveProductRecord(business.id, ownerUid, {
            id: makeId('prd'),
            businessId: business.id,
            ownerUid,
            canonicalName: li.productName,
            normalizedName: normalizeEntityName(li.productName) || 'item',
            aliases: [],
            unit: li.unit || 'pcs',
            lastUnitPrice: li.unitPrice,
            avgUnitPrice: li.unitPrice,
            priceSamples: [sample],
            isDemo: false,
          });
        }
      }
    }
  }

  // Update Document status & extracted metadata
  const docStatus: BillWiseDocument['status'] =
    dupMatch || extracted.overallConfidence < 0.85 || document.mediaType === 'audio'
      ? 'review_required'
      : 'extracted';

  await updateDocumentRecord(business.id, document.id, {
    docCategory: extracted.docCategory,
    status: docStatus,
    overallConfidence: extracted.overallConfidence,
    pipeline: extracted.pipeline,
    pageCount: extracted.pageCount || 1,
    isScannedPdf: Boolean(extracted.isScannedPdf),
    rawText: extracted.rawText || '',
    transcript: extracted.transcript || '',
    detectedLanguage: extracted.detectedLanguage || '',
    duplicateOfDocId: dupMatch?.matchedId || '',
    duplicateType: dupMatch?.duplicateType || '',
    extractedFields: extracted.extractedFields || [],
    linkedTransactionId: linkedTransactionId || '',
  });

  // Run cross-document discrepancy audit and persist any new findings
  const updatedDocs = existingDocs.map((d) =>
    d.id === document.id
      ? {
          ...d,
          docCategory: extracted.docCategory,
          extractedFields: extracted.extractedFields,
          linkedTransactionId,
        }
      : d
  );
  const allEvents = createdEvent ? [...existingEvents, createdEvent] : existingEvents;
  const detected = runDiscrepancyEngine(updatedTransactions, updatedDocs, allEvents, existingProducts);

  let newDiscrepanciesCount = 0;
  for (const draft of detected) {
    const alreadyExists = existingDiscrepancies.some(
      (d) =>
        d.type === draft.type &&
        d.transactionId === draft.transactionId &&
        d.status === 'open'
    );
    if (!alreadyExists) {
      await saveDiscrepancyRecord(business.id, ownerUid, {
        id: makeId('dsc'),
        businessId: business.id,
        ownerUid,
        transactionId: draft.transactionId || '',
        documentIds: draft.documentIds,
        type: draft.type,
        severity: draft.severity,
        description: draft.description,
        affectedFields: draft.affectedFields,
        evidence: draft.evidence,
        suggestedAction: draft.suggestedAction,
        status: 'open',
        resolutionNote: '',
        isDemo: false,
      });
      newDiscrepanciesCount++;
    }
  }

  await logReviewAction(
    business.id,
    ownerUid,
    actorEmail,
    'document',
    document.id,
    'pipeline_processed',
    `Processed "${document.fileName}" via ${extracted.pipeline} (${Math.round(
      extracted.overallConfidence * 100
    )}% confidence).`
  );

  return {
    transactionId: linkedTransactionId,
    eventId: createdEvent?.id,
    duplicateReason: dupMatch?.reason,
    newDiscrepanciesCount,
  };
}

export async function runFullWorkspaceAudit(params: {
  businessId: string;
  ownerUid: string;
  actorEmail: string;
  transactions: Transaction[];
  documents: BillWiseDocument[];
  events: BusinessEvent[];
  products: Product[];
  existingDiscrepancies: Discrepancy[];
}): Promise<number> {
  const drafts = runDiscrepancyEngine(
    params.transactions,
    params.documents,
    params.events,
    params.products
  );
  let added = 0;
  for (const draft of drafts) {
    const exists = params.existingDiscrepancies.some(
      (d) => d.type === draft.type && d.transactionId === draft.transactionId && d.status !== 'dismissed'
    );
    if (!exists) {
      await saveDiscrepancyRecord(params.businessId, params.ownerUid, {
        id: makeId('dsc'),
        businessId: params.businessId,
        ownerUid: params.ownerUid,
        transactionId: draft.transactionId || '',
        documentIds: draft.documentIds,
        type: draft.type,
        severity: draft.severity,
        description: draft.description,
        affectedFields: draft.affectedFields,
        evidence: draft.evidence,
        suggestedAction: draft.suggestedAction,
        status: 'open',
        resolutionNote: '',
        isDemo: false,
      });
      added++;
    }
  }
  await logReviewAction(
    params.businessId,
    params.ownerUid,
    params.actorEmail,
    'discrepancy',
    params.businessId,
    'workspace_audit',
    `Executed deterministic & statistical cross-document audit (${added} new discrepancies flagged).`
  );
  return added;
}

export async function deleteDemoData(
  businessId: string,
  collections: {
    documents: BillWiseDocument[];
    transactions: Transaction[];
    suppliers: Supplier[];
    products: Product[];
    events: BusinessEvent[];
    discrepancies: Discrepancy[];
  }
): Promise<void> {
  const removeList = async (colName: string, items: Array<{ id: string; isDemo: boolean }>) => {
    for (const item of items.filter((i) => i.isDemo)) {
      const path = `businesses/${businessId}/${colName}/${item.id}`;
      try {
        await deleteDoc(doc(db, 'businesses', businessId, colName, item.id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    }
  };

  await Promise.all([
    removeList('documents', collections.documents),
    removeList('transactions', collections.transactions),
    removeList('suppliers', collections.suppliers),
    removeList('products', collections.products),
    removeList('businessEvents', collections.events),
    removeList('discrepancies', collections.discrepancies),
  ]);
}

export async function mergeSuppliersManual(params: {
  businessId: string;
  ownerUid: string;
  actorEmail: string;
  primary: Supplier;
  duplicate: Supplier;
  transactions: Transaction[];
}): Promise<void> {
  const { businessId, ownerUid, actorEmail, primary, duplicate, transactions } = params;
  const combinedAliases = Array.from(
    new Set([
      ...(primary.aliases || []),
      duplicate.canonicalName,
      ...(duplicate.aliases || []),
    ])
  ).filter((a) => a !== primary.canonicalName);

  await updateSupplierRecord(businessId, primary.id, {
    aliases: combinedAliases,
    gstin: primary.gstin || duplicate.gstin || '',
    address: primary.address || duplicate.address || '',
    phone: primary.phone || duplicate.phone || '',
  });

  // Re-point any transactions referencing the merged supplier
  for (const tx of transactions) {
    if (
      tx.supplierId === duplicate.id ||
      normalizeEntityName(tx.supplierName) === duplicate.normalizedName
    ) {
      await updateTransactionRecord(businessId, tx.id, {
        supplierId: primary.id,
        supplierName: primary.canonicalName,
        supplierGstin: primary.gstin || tx.supplierGstin || '',
      });
    }
  }

  await deleteSupplierRecord(businessId, duplicate.id);

  await logReviewAction(
    businessId,
    ownerUid,
    actorEmail,
    'supplier',
    primary.id,
    'supplier_merged',
    `Merged "${duplicate.canonicalName}" into canonical supplier "${primary.canonicalName}".`
  );
}

export async function approveDocumentWithEdits(params: {
  businessId: string;
  ownerUid: string;
  actorEmail: string;
  document: BillWiseDocument;
  docCategory: DocCategory;
  updatedFields: ExtractedField[];
  linkedTransaction?: Transaction;
}): Promise<void> {
  const { businessId, ownerUid, actorEmail, document, docCategory, updatedFields, linkedTransaction } = params;

  await updateDocumentRecord(businessId, document.id, {
    docCategory,
    extractedFields: updatedFields,
    status: 'approved',
  });

  if (linkedTransaction) {
    const getFieldVal = (name: string) => {
      const f = updatedFields.find((x) => x.fieldName === name);
      return f ? f.correctedValue ?? f.normalizedValue : undefined;
    };
    const supName = getFieldVal('supplier_name');
    const invNo = getFieldVal('invoice_number');
    const poRef = getFieldVal('po_reference');
    const invDate = getFieldVal('invoice_date');
    const sub = getFieldVal('subtotal');
    const tax = getFieldVal('tax_amount');
    const tot = getFieldVal('grand_total');

    await updateTransactionRecord(businessId, linkedTransaction.id, {
      supplierName: supName || linkedTransaction.supplierName,
      invoiceNumber: invNo !== undefined ? invNo : linkedTransaction.invoiceNumber,
      poReference: poRef !== undefined ? poRef : linkedTransaction.poReference,
      transactionDate: invDate || linkedTransaction.transactionDate,
      subtotal: sub !== undefined && !Number.isNaN(Number(sub)) ? Number(sub) : linkedTransaction.subtotal,
      taxAmount: tax !== undefined && !Number.isNaN(Number(tax)) ? Number(tax) : linkedTransaction.taxAmount,
      totalAmount: tot !== undefined && !Number.isNaN(Number(tot)) ? Number(tot) : linkedTransaction.totalAmount,
      reviewStatus: 'approved',
    });
  }

  await logReviewAction(
    businessId,
    ownerUid,
    actorEmail,
    'document',
    document.id,
    'document_approved',
    `Approved "${document.fileName}" (${docCategory}) with ${
      updatedFields.filter((f) => f.correctedValue).length
    } manual field correction(s).`
  );
}
