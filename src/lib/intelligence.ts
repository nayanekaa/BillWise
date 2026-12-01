import type {
  AssociationBreakdown,
  BillWiseDocument,
  BusinessEvent,
  Discrepancy,
  DocCategory,
  LineItem,
  MediaType,
  Product,
  Supplier,
  SupplierMatchCandidate,
  Transaction,
  TransactionAssociationCandidate,
} from '../types/billwise';

// ─── Text Normalisation & RapidFuzz-Equivalent Similarity ──────────

const LEGAL_STOPWORDS = new Set([
  'pvt',
  'private',
  'ltd',
  'limited',
  'llp',
  'inc',
  'corp',
  'co',
  'company',
  'trading',
  'traders',
  'enterprises',
  'enterprise',
  'distributors',
  'distributor',
  'agencies',
  'agency',
  'industries',
  'wholesale',
  'wholesalers',
  'sons',
  'and',
  'the',
]);

export function normalizeEntityName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function coreEntityTokens(raw: string): string[] {
  const norm = normalizeEntityName(raw);
  const tokens = norm.split(' ').filter(Boolean);
  const filtered = tokens.filter((t) => !LEGAL_STOPWORDS.has(t));
  return filtered.length > 0 ? filtered : tokens;
}

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function levenshteinRatio(a: string, b: string): number {
  const s1 = normalizeEntityName(a);
  const s2 = normalizeEntityName(b);
  if (!s1 && !s2) return 1;
  if (!s1 || !s2) return 0;
  const maxLen = Math.max(s1.length, s2.length);
  return Math.max(0, 1 - levenshteinDistance(s1, s2) / maxLen);
}

/**
 * RapidFuzz token_set_ratio equivalent: handles acronyms ("A.B.C. Traders" vs "ABC Trading Company"),
 * reordered tokens, and legal suffix differences cleanly.
 */
export function tokenSetRatio(a: string, b: string): number {
  const compactA = normalizeEntityName(a).replace(/\s+/g, '');
  const compactB = normalizeEntityName(b).replace(/\s+/g, '');
  if (!compactA || !compactB) return 0;
  if (compactA === compactB) return 1;

  const coreA = coreEntityTokens(a);
  const coreB = coreEntityTokens(b);

  // Acronym compaction check (e.g. "a b c" -> "abc")
  const joinedCoreA = coreA.join('');
  const joinedCoreB = coreB.join('');
  if (joinedCoreA === joinedCoreB) return 0.96;

  const setA = new Set(coreA);
  const setB = new Set(coreB);
  const intersection: string[] = [];
  const diffA: string[] = [];
  const diffB: string[] = [];

  for (const t of setA) {
    if (setB.has(t)) intersection.push(t);
    else diffA.push(t);
  }
  for (const t of setB) {
    if (!setA.has(t)) diffB.push(t);
  }

  const interStr = intersection.sort().join(' ');
  const combinedA = [interStr, diffA.sort().join(' ')].filter(Boolean).join(' ');
  const combinedB = [interStr, diffB.sort().join(' ')].filter(Boolean).join(' ');

  const ratios = [
    levenshteinRatio(joinedCoreA, joinedCoreB),
    levenshteinRatio(coreA.sort().join(' '), coreB.sort().join(' ')),
    interStr ? levenshteinRatio(interStr, combinedA) : 0,
    interStr ? levenshteinRatio(interStr, combinedB) : 0,
    levenshteinRatio(combinedA, combinedB),
  ];

  return Math.max(...ratios);
}

// ─── Module 2: Hybrid Document Classification ──────────────────────

export function classifyDocumentHybrid(
  rawText: string,
  fileName: string,
  mediaType: MediaType,
  modelHint?: DocCategory
): { category: DocCategory; confidence: number } {
  const haystack = `${fileName} ${rawText}`.toLowerCase();

  const scores: Record<DocCategory, number> = {
    invoice: 0,
    receipt: 0,
    purchase_order: 0,
    quotation: 0,
    delivery_note: 0,
    payment_confirmation: 0,
    other: 0.15,
  };

  if (/\b(tax invoice|invoice no|inv[-\s]?#|gstin|bill to|subtotal)\b/.test(haystack)) scores.invoice += 0.65;
  if (/\b(receipt|cash memo|paid in full|thank you for your business|pos)\b/.test(haystack)) scores.receipt += 0.6;
  if (/\b(purchase order|p\.?o\.?\s*(no|number|#)|ship to|order confirmation)\b/.test(haystack)) scores.purchase_order += 0.72;
  if (/\b(quotation|quote\s*#|proforma|valid until|estimate)\b/.test(haystack)) scores.quotation += 0.7;
  if (/\b(delivery note|delivery challan|dispatch|cartons received|damaged|delivered)\b/.test(haystack)) scores.delivery_note += 0.68;
  if (/\b(payment confirmation|utr|neft|rtgs|upi ref|wire transfer|remittance)\b/.test(haystack)) scores.payment_confirmation += 0.7;

  if (mediaType === 'audio') {
    scores.delivery_note += 0.15;
    scores.payment_confirmation += 0.1;
  }

  if (modelHint && modelHint in scores) {
    scores[modelHint] += 0.45;
  }

  let best: DocCategory = 'other';
  let bestScore = 0;
  for (const [cat, score] of Object.entries(scores) as [DocCategory, number][]) {
    if (score > bestScore) {
      bestScore = score;
      best = cat;
    }
  }

  return {
    category: best,
    confidence: Number(Math.min(0.99, Math.max(0.4, bestScore)).toFixed(2)),
  };
}

// ─── Module 5: Supplier Entity Resolution ──────────────────────────

export function resolveSupplierCandidates(
  rawName: string,
  rawGstin: string | undefined,
  suppliers: Supplier[]
): SupplierMatchCandidate[] {
  const cleanGstin = (rawGstin || '').trim().toUpperCase();
  const cleanNorm = normalizeEntityName(rawName || '');
  if (!cleanNorm && !cleanGstin) return [];

  const matches: SupplierMatchCandidate[] = [];

  for (const sup of suppliers) {
    if (cleanGstin && sup.gstin && sup.gstin.trim().toUpperCase() === cleanGstin) {
      matches.push({ supplier: sup, score: 1.0, method: 'exact_gstin' });
      continue;
    }

    const candidateNames = [sup.canonicalName, ...(sup.aliases || [])];
    let bestScore = 0;
    let isExact = false;

    for (const name of candidateNames) {
      if (normalizeEntityName(name) === cleanNorm) {
        bestScore = 0.98;
        isExact = true;
        break;
      }
      const fuzzy = tokenSetRatio(rawName, name);
      if (fuzzy > bestScore) bestScore = fuzzy;
    }

    if (bestScore >= 0.62) {
      matches.push({
        supplier: sup,
        score: Number(bestScore.toFixed(2)),
        method: isExact ? 'exact_name' : 'fuzzy_token_set',
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score);
}

// ─── Module 6: Weighted Transaction Association (S = Σ w_i * m_i) ──

export const ASSOCIATION_WEIGHTS = {
  invoice: 0.3,
  po: 0.25,
  supplier: 0.2,
  amount: 0.12,
  date: 0.08,
  product: 0.05,
} as const;

function normalizeRef(ref?: string): string {
  return (ref || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function dateProximityScore(dateA?: string, dateB?: string): number {
  if (!dateA || !dateB) return 0;
  const tA = Date.parse(dateA);
  const tB = Date.parse(dateB);
  if (Number.isNaN(tA) || Number.isNaN(tB)) return 0;
  const diffDays = Math.abs(tA - tB) / (1000 * 60 * 60 * 24);
  if (diffDays <= 1) return 1;
  if (diffDays <= 7) return 0.8;
  if (diffDays <= 14) return 0.5;
  if (diffDays <= 30) return 0.2;
  return 0;
}

function amountSimilarityScore(a?: number, b?: number): number {
  if (!a || !b || a <= 0 || b <= 0) return 0;
  const diffRatio = Math.abs(a - b) / Math.max(a, b);
  if (diffRatio <= 0.005) return 1;
  if (diffRatio <= 0.03) return 0.8;
  if (diffRatio <= 0.1) return 0.45;
  return 0;
}

function productOverlapScore(itemsA: string[], itemsB: string[]): number {
  if (!itemsA.length || !itemsB.length) return 0;
  let matched = 0;
  for (const a of itemsA) {
    const best = Math.max(...itemsB.map((b) => tokenSetRatio(a, b)));
    if (best >= 0.72) matched += 1;
  }
  return matched / Math.max(itemsA.length, itemsB.length);
}

export function findTransactionAssociationCandidates(
  input: {
    invoiceNumber?: string;
    poReference?: string;
    supplierId?: string;
    supplierName?: string;
    transactionDate?: string;
    totalAmount?: number;
    productNames?: string[];
  },
  existingTransactions: Transaction[]
): TransactionAssociationCandidate[] {
  const candidates: TransactionAssociationCandidate[] = [];
  const inInv = normalizeRef(input.invoiceNumber);
  const inPo = normalizeRef(input.poReference);

  for (const tx of existingTransactions) {
    const txInv = normalizeRef(tx.invoiceNumber);
    const txPo = normalizeRef(tx.poReference);

    const invoiceScore =
      inInv && txInv ? (inInv === txInv ? 1 : levenshteinRatio(inInv, txInv) >= 0.85 ? 0.75 : 0) : 0;

    const poScore =
      inPo && txPo ? (inPo === txPo ? 1 : levenshteinRatio(inPo, txPo) >= 0.85 ? 0.75 : 0) : 0;

    let supplierScore = 0;
    if (input.supplierId && tx.supplierId && input.supplierId === tx.supplierId) {
      supplierScore = 1;
    } else if (input.supplierName && tx.supplierName) {
      const sim = tokenSetRatio(input.supplierName, tx.supplierName);
      supplierScore = sim >= 0.65 ? sim : 0;
    }

    const amountScore = amountSimilarityScore(input.totalAmount, tx.totalAmount);
    const dateScore = dateProximityScore(input.transactionDate, tx.transactionDate);
    const productScore = productOverlapScore(
      input.productNames || [],
      (tx.lineItems || []).map((li) => li.productName)
    );

    const breakdown: AssociationBreakdown = {
      invoiceScore: Number(invoiceScore.toFixed(2)),
      poScore: Number(poScore.toFixed(2)),
      supplierScore: Number(supplierScore.toFixed(2)),
      amountScore: Number(amountScore.toFixed(2)),
      dateScore: Number(dateScore.toFixed(2)),
      productScore: Number(productScore.toFixed(2)),
    };

    // Weighted model S = Σ(w_i * m_i)
    let rawSum =
      ASSOCIATION_WEIGHTS.invoice * invoiceScore +
      ASSOCIATION_WEIGHTS.po * poScore +
      ASSOCIATION_WEIGHTS.supplier * supplierScore +
      ASSOCIATION_WEIGHTS.amount * amountScore +
      ASSOCIATION_WEIGHTS.date * dateScore +
      ASSOCIATION_WEIGHTS.product * productScore;

    // Normalize boost when strong exact reference (PO or Invoice) + supplier agree
    if ((invoiceScore === 1 || poScore === 1) && supplierScore >= 0.8) {
      rawSum = Math.min(1, rawSum + 0.25);
    }

    const score = Number(Math.min(1, rawSum).toFixed(2));
    if (score >= 0.35) {
      candidates.push({
        transaction: tx,
        score,
        breakdown,
        recommendation: score >= 0.72 ? 'auto_link' : score >= 0.45 ? 'review_candidate' : 'low_match',
      });
    }
  }

  return candidates.sort((a, b) => b.score - a.score);
}

// ─── Module 7: 3-Tier Duplicate Detection ──────────────────────────

export interface DuplicateMatchResult {
  duplicateType: 'exact_sha256' | 'document_duplicate' | 'transaction_duplicate';
  matchedId: string;
  reason: string;
}

export function detectDocumentDuplicate(
  sha256Hash: string,
  extracted: { supplierName?: string; invoiceNumber?: string; invoiceDate?: string; totalAmount?: number },
  existingDocs: BillWiseDocument[],
  existingTxs: Transaction[],
  excludeDocId?: string
): DuplicateMatchResult | null {
  // Tier A: Exact SHA-256 hash match
  const exactDoc = existingDocs.find(
    (d) => d.id !== excludeDocId && d.sha256Hash && d.sha256Hash === sha256Hash
  );
  if (exactDoc) {
    return {
      duplicateType: 'exact_sha256',
      matchedId: exactDoc.id,
      reason: `Exact file hash match with previously uploaded document "${exactDoc.fileName}".`,
    };
  }

  const cleanInv = normalizeRef(extracted.invoiceNumber);
  if (cleanInv) {
    const invTx = existingTxs.find((t) => {
      const sameInv = normalizeRef(t.invoiceNumber) === cleanInv;
      const sameSupplier =
        !extracted.supplierName || tokenSetRatio(extracted.supplierName, t.supplierName) >= 0.75;
      return sameInv && sameSupplier;
    });
    if (invTx) {
      return {
        duplicateType: 'document_duplicate',
        matchedId: invTx.id,
        reason: `Invoice number "${extracted.invoiceNumber}" already exists on transaction ${invTx.transactionCode} (${invTx.supplierName}).`,
      };
    }
  }

  // Tier C: Supplier + Date + Amount transaction duplicate check
  if (extracted.supplierName && extracted.invoiceDate && extracted.totalAmount) {
    const similarTx = existingTxs.find(
      (t) =>
        tokenSetRatio(extracted.supplierName || '', t.supplierName) >= 0.8 &&
        t.transactionDate === extracted.invoiceDate &&
        amountSimilarityScore(extracted.totalAmount, t.totalAmount) >= 0.99
    );
    if (similarTx) {
      return {
        duplicateType: 'transaction_duplicate',
        matchedId: similarTx.id,
        reason: `Matching supplier, date (${extracted.invoiceDate}), and total amount found on ${similarTx.transactionCode}.`,
      };
    }
  }

  return null;
}

// ─── Module 8: Deterministic + Statistical Validation Engine ───────

export interface DetectedDiscrepancyDraft {
  transactionId?: string;
  documentIds: string[];
  type: string;
  severity: 'low' | 'medium' | 'high';
  description: string;
  affectedFields: string[];
  evidence: string;
  suggestedAction: string;
}

export function runDiscrepancyEngine(
  transactions: Transaction[],
  documents: BillWiseDocument[],
  events: BusinessEvent[],
  products: Product[]
): DetectedDiscrepancyDraft[] {
  const findings: DetectedDiscrepancyDraft[] = [];
  const docMap = new Map(documents.map((d) => [d.id, d]));

  // Track duplicate invoice numbers per supplier
  const invoiceRegistry = new Map<string, Transaction[]>();

  for (const tx of transactions) {
    const linkedDocs = tx.linkedDocumentIds || [];

    // 1. Deterministic math validation: subtotal + tax == total
    if (tx.subtotal > 0 || tx.taxAmount > 0) {
      const expectedTotal = Number((tx.subtotal + tx.taxAmount).toFixed(2));
      const delta = Math.abs(expectedTotal - tx.totalAmount);
      if (delta > 1.0) {
        findings.push({
          transactionId: tx.id,
          documentIds: linkedDocs,
          type: 'total_calculation_mismatch',
          severity: 'high',
          description: `Recorded total (${tx.currency} ${tx.totalAmount.toFixed(2)}) differs from subtotal + tax (${tx.currency} ${expectedTotal.toFixed(2)}) by ${tx.currency} ${delta.toFixed(2)}.`,
          affectedFields: ['subtotal', 'taxAmount', 'totalAmount'],
          evidence: `Transaction ${tx.transactionCode}: subtotal=${tx.subtotal}, tax=${tx.taxAmount}, total=${tx.totalAmount}`,
          suggestedAction: 'Review source invoice totals and verify whether a discount, freight charge, or OCR digit error occurred.',
        });
      }
    }

    // 2. Line-item sum validation
    if (tx.lineItems && tx.lineItems.length > 0 && tx.subtotal > 0) {
      const invoiceItems = tx.lineItems.filter((li) => li.sourceCategory !== 'purchase_order');
      const itemsToSum = invoiceItems.length > 0 ? invoiceItems : tx.lineItems;
      const lineSum = Number(
        itemsToSum.reduce((acc, item) => acc + (item.lineTotal || item.quantity * item.unitPrice), 0).toFixed(2)
      );
      const delta = Math.abs(lineSum - tx.subtotal);
      if (delta > 1.5 && lineSum > 0) {
        findings.push({
          transactionId: tx.id,
          documentIds: linkedDocs,
          type: 'line_item_sum_mismatch',
          severity: 'medium',
          description: `Line items sum to ${tx.currency} ${lineSum.toFixed(2)}, which does not match recorded subtotal ${tx.currency} ${tx.subtotal.toFixed(2)}.`,
          affectedFields: ['lineItems', 'subtotal'],
          evidence: `Sum of ${itemsToSum.length} line items = ${lineSum.toFixed(2)} vs subtotal ${tx.subtotal.toFixed(2)}`,
          suggestedAction: 'Verify individual line item quantities and unit prices in Document Review.',
        });
      }
    }

    // 3. Missing invoice number on purchase transaction
    if (tx.transactionType === 'purchase' && (!tx.invoiceNumber || !tx.invoiceNumber.trim())) {
      findings.push({
        transactionId: tx.id,
        documentIds: linkedDocs,
        type: 'missing_invoice_number',
        severity: 'medium',
        description: `Purchase transaction ${tx.transactionCode} from ${tx.supplierName} is missing an invoice reference number.`,
        affectedFields: ['invoiceNumber'],
        evidence: `No invoice number extracted across ${linkedDocs.length} linked record(s).`,
        suggestedAction: 'Inspect the original bill or attach the supplier tax invoice to record the invoice number.',
      });
    }

    // Register for duplicate invoice number check
    const invKey = normalizeRef(tx.invoiceNumber);
    if (invKey) {
      const supKey = normalizeEntityName(tx.supplierName || 'unknown');
      const composite = `${supKey}::${invKey}`;
      const list = invoiceRegistry.get(composite) || [];
      list.push(tx);
      invoiceRegistry.set(composite, list);
    }

    // 4. Cross-document check: PO quantity vs Invoice quantity
    const poItems = (tx.lineItems || []).filter((li) => li.sourceCategory === 'purchase_order');
    const invItems = (tx.lineItems || []).filter((li) => li.sourceCategory === 'invoice' || !li.sourceCategory);
    if (poItems.length > 0 && invItems.length > 0) {
      for (const poItem of poItems) {
        const matchedInv = invItems.find((ii) => tokenSetRatio(ii.productName, poItem.productName) >= 0.72);
        if (matchedInv && Math.abs(matchedInv.quantity - poItem.quantity) > 0.01) {
          findings.push({
            transactionId: tx.id,
            documentIds: linkedDocs,
            type: 'po_invoice_quantity_mismatch',
            severity: 'high',
            description: `Quantity discrepancy for "${matchedInv.productName}": Purchase Order specifies ${poItem.quantity} ${poItem.unit}, while Invoice bills ${matchedInv.quantity} ${matchedInv.unit}.`,
            affectedFields: ['lineItems.quantity'],
            evidence: `PO quantity=${poItem.quantity} vs Invoice quantity=${matchedInv.quantity} on ${tx.transactionCode}`,
            suggestedAction: 'Confirm whether this is a partial delivery or request a revised invoice / credit note from the supplier.',
          });
        }
      }
    }

    // 5. Cross-document check: Supplier identity conflict across linked documents
    const docSuppliers = new Set<string>();
    for (const dId of linkedDocs) {
      const doc = docMap.get(dId);
      const supField = doc?.extractedFields?.find((f) => f.fieldName === 'supplier_name');
      const val = supField?.correctedValue || supField?.normalizedValue;
      if (val) docSuppliers.add(val);
    }
    if (docSuppliers.size > 1) {
      const names = Array.from(docSuppliers);
      const minSim = tokenSetRatio(names[0], names[1]);
      if (minSim < 0.7) {
        findings.push({
          transactionId: tx.id,
          documentIds: linkedDocs,
          type: 'supplier_name_mismatch',
          severity: 'medium',
          description: `Linked documents on ${tx.transactionCode} list differing supplier names: "${names.join('" vs "')}".`,
          affectedFields: ['supplierName'],
          evidence: `Extracted supplier names across linked docs had similarity ${(minSim * 100).toFixed(0)}%.`,
          suggestedAction: 'Confirm whether these are aliases of the same supplier or disassociate the mismatched document.',
        });
      }
    }

    // 6. Cross-document check: Audio event damaged/received quantity vs transaction line items
    const txEvents = events.filter((e) => e.transactionId === tx.id);
    for (const ev of txEvents) {
      if (ev.damagedQuantity && ev.damagedQuantity > 0) {
        findings.push({
          transactionId: tx.id,
          documentIds: [ev.documentId, ...linkedDocs].filter(Boolean),
          type: 'audio_damage_unreconciled',
          severity: 'high',
          description: `Supplier/staff voice note reports ${ev.damagedQuantity} damaged unit(s) of "${ev.product || 'delivered goods'}" (${ev.quantityReceived ?? 'N/A'} received), not yet adjusted in invoice billing.`,
          affectedFields: ['lineItems.quantity', 'totalAmount'],
          evidence: `Audio transcript: "${ev.transcript.slice(0, 180)}"`,
          suggestedAction: 'Verify damaged goods count and reconcile a credit adjustment or replacement delivery.',
        });
      } else if (ev.product && typeof ev.quantityReceived === 'number' && ev.quantityReceived > 0) {
        const matchedItem = (tx.lineItems || []).find(
          (li) => tokenSetRatio(li.productName, ev.product || '') >= 0.7
        );
        if (matchedItem && Math.abs(matchedItem.quantity - ev.quantityReceived) > 0.01) {
          findings.push({
            transactionId: tx.id,
            documentIds: [ev.documentId, ...linkedDocs].filter(Boolean),
            type: 'delivery_quantity_mismatch',
            severity: 'medium',
            description: `Audio delivery update states ${ev.quantityReceived} units received for "${ev.product}", whereas transaction ${tx.transactionCode} records ${matchedItem.quantity} ${matchedItem.unit}.`,
            affectedFields: ['lineItems.quantity'],
            evidence: `Audio quantityReceived=${ev.quantityReceived} vs Transaction quantity=${matchedItem.quantity}`,
            suggestedAction: 'Reconcile physical stock count with supplier invoice before final settlement.',
          });
        }
      }
    }

    // 7. Statistical price deviation check (Z-score & IQR)
    for (const li of tx.lineItems || []) {
      const prod = products.find((p) => tokenSetRatio(p.canonicalName, li.productName) >= 0.8);
      if (prod && prod.priceSamples && prod.priceSamples.length >= 3 && li.unitPrice > 0) {
        const prices = prod.priceSamples.map((s) => s.unitPrice);
        const mean = prices.reduce((a, b) => a + b, 0) / prices.length;
        const variance = prices.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / prices.length;
        const std = Math.sqrt(variance);
        const zScore = std > 0.01 ? (li.unitPrice - mean) / std : 0;
        const pctDiff = mean > 0 ? ((li.unitPrice - mean) / mean) * 100 : 0;

        if (Math.abs(zScore) >= 2.0 && Math.abs(pctDiff) >= 15) {
          findings.push({
            transactionId: tx.id,
            documentIds: linkedDocs,
            type: 'historical_price_deviation',
            severity: Math.abs(pctDiff) >= 30 ? 'high' : 'medium',
            description: `Unit price for "${li.productName}" (${tx.currency} ${li.unitPrice.toFixed(2)}) deviates by ${pctDiff > 0 ? '+' : ''}${pctDiff.toFixed(1)}% from historical average (${tx.currency} ${mean.toFixed(2)}, Z-score: ${zScore.toFixed(2)}).`,
            affectedFields: ['lineItems.unitPrice'],
            evidence: `Historical sample size=${prices.length}, mean=${mean.toFixed(2)}, std=${std.toFixed(2)}, current=${li.unitPrice.toFixed(2)}`,
            suggestedAction: 'Verify whether supplier pricing changed or if unit-of-measure (e.g. carton vs pack) was extracted differently.',
          });
        }
      }
    }
  }

  // 8. Duplicate invoice number across transactions
  for (const [, txs] of invoiceRegistry.entries()) {
    if (txs.length > 1) {
      findings.push({
        transactionId: txs[0].id,
        documentIds: txs.flatMap((t) => t.linkedDocumentIds || []),
        type: 'duplicate_invoice_number',
        severity: 'high',
        description: `Invoice number "${txs[0].invoiceNumber}" for ${txs[0].supplierName} appears in ${txs.length} transactions (${txs.map((t) => t.transactionCode).join(', ')}).`,
        affectedFields: ['invoiceNumber'],
        evidence: `Duplicate invoice entries detected across transaction IDs: ${txs.map((t) => t.transactionCode).join(', ')}`,
        suggestedAction: 'Inspect both records to confirm whether one is a duplicate upload or a re-issued invoice; do not delete without review.',
      });
    }
  }

  return findings;
}

export function formatCurrency(amount: number, currency = 'INR'): string {
  const safeCurrency = currency && currency.length === 3 ? currency : 'INR';
  try {
    return new Intl.NumberFormat(safeCurrency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency: safeCurrency,
      maximumFractionDigits: 2,
    }).format(amount || 0);
  } catch {
    return `${safeCurrency} ${(amount || 0).toFixed(2)}`;
  }
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 1)} ${sizes[i]}`;
}
