import ExcelJS from 'exceljs';
import { Type } from '@google/genai';
import fs from 'fs/promises';
import mammoth from 'mammoth';
import path from 'path';
import { extractText } from 'unpdf';
import { classifyDocumentHybrid } from '../lib/intelligence.ts';
import type {
  DocCategory,
  EventType,
  ExtractedField,
  ExtractedPayloadFromServer,
  LineItem,
  MediaType,
  SpreadsheetPreview,
} from '../types/billwise.ts';
import { EXTRACTION_MODEL, getGeminiClient, TRANSCRIPTION_MODEL } from './gemini.ts';

// ─── Structured Extraction JSON Schema ─────────────────────────────

const DOCUMENT_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    doc_category: {
      type: Type.STRING,
      description:
        'One of: invoice, receipt, purchase_order, quotation, delivery_note, payment_confirmation, other',
    },
    raw_text_excerpt: {
      type: Type.STRING,
      description: 'Clean OCR/layout transcription of key document text (up to 4000 chars).',
    },
    supplier_name: { type: Type.STRING },
    supplier_address: { type: Type.STRING },
    gstin: { type: Type.STRING },
    invoice_number: { type: Type.STRING },
    po_reference: { type: Type.STRING },
    invoice_date: { type: Type.STRING, description: 'ISO YYYY-MM-DD if determinable' },
    due_date: { type: Type.STRING, description: 'ISO YYYY-MM-DD if determinable' },
    currency: { type: Type.STRING, description: '3-letter ISO currency code e.g. INR, USD, EUR' },
    subtotal: { type: Type.NUMBER },
    tax_amount: { type: Type.NUMBER },
    grand_total: { type: Type.NUMBER },
    payment_terms: { type: Type.STRING },
    line_items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          product_name: { type: Type.STRING },
          description: { type: Type.STRING },
          quantity: { type: Type.NUMBER },
          unit: { type: Type.STRING },
          unit_price: { type: Type.NUMBER },
          line_total: { type: Type.NUMBER },
        },
      },
    },
    field_provenance: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          field_name: { type: Type.STRING },
          raw_value: { type: Type.STRING },
          normalized_value: { type: Type.STRING },
          confidence: { type: Type.NUMBER },
          evidence_location: {
            type: Type.STRING,
            description: 'Layout region e.g. Page 1 Header, Page 1 Totals Block, Line Items Table',
          },
        },
      },
    },
  },
};

const AUDIO_EVENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    event_type: {
      type: Type.STRING,
      description:
        'One of: delivery_update, payment_update, purchase_confirmation, expense_report, inventory_update, other',
    },
    detected_language: { type: Type.STRING },
    supplier_name: { type: Type.STRING },
    product: { type: Type.STRING },
    quantity_received: { type: Type.NUMBER },
    damaged_quantity: { type: Type.NUMBER },
    amount: { type: Type.NUMBER },
    currency: { type: Type.STRING },
    payment_status: {
      type: Type.STRING,
      description: 'e.g. pending, paid, partial, overdue, unknown',
    },
    invoice_or_po_ref: { type: Type.STRING },
    confidence: { type: Type.NUMBER },
  },
};

interface RawExtractionJSON {
  doc_category?: string;
  raw_text_excerpt?: string;
  supplier_name?: string;
  supplier_address?: string;
  gstin?: string;
  invoice_number?: string;
  po_reference?: string;
  invoice_date?: string;
  due_date?: string;
  currency?: string;
  subtotal?: number;
  tax_amount?: number;
  grand_total?: number;
  payment_terms?: string;
  line_items?: Array<{
    product_name?: string;
    description?: string;
    quantity?: number;
    unit?: string;
    unit_price?: number;
    line_total?: number;
  }>;
  field_provenance?: Array<{
    field_name?: string;
    raw_value?: string;
    normalized_value?: string;
    confidence?: number;
    evidence_location?: string;
  }>;
}

function safeNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Number(n.toFixed(2)) : fallback;
}

function normalizeDateString(raw?: string): string {
  if (!raw || !raw.trim()) return new Date().toISOString().slice(0, 10);
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function normalizeCategory(raw?: string): DocCategory | undefined {
  const valid: DocCategory[] = [
    'invoice',
    'receipt',
    'purchase_order',
    'quotation',
    'delivery_note',
    'payment_confirmation',
    'other',
  ];
  const clean = (raw || '').toLowerCase().trim() as DocCategory;
  return valid.includes(clean) ? clean : undefined;
}

function buildExtractedFields(
  parsed: RawExtractionJSON,
  methodLabel: string
): ExtractedField[] {
  const fields: ExtractedField[] = [];
  const provMap = new Map(
    (parsed.field_provenance || [])
      .filter((p) => p.field_name)
      .map((p) => [p.field_name!.toLowerCase(), p])
  );

  const entries: Array<[string, string | number | undefined, string]> = [
    ['supplier_name', parsed.supplier_name, 'Header / Vendor Block'],
    ['supplier_address', parsed.supplier_address, 'Header / Vendor Block'],
    ['gstin', parsed.gstin, 'Header / Tax Registration'],
    ['invoice_number', parsed.invoice_number, 'Header / Metadata Block'],
    ['po_reference', parsed.po_reference, 'Header / Reference Block'],
    ['invoice_date', parsed.invoice_date, 'Header / Date Field'],
    ['due_date', parsed.due_date, 'Header / Payment Terms'],
    ['currency', parsed.currency, 'Totals Block'],
    ['subtotal', parsed.subtotal, 'Totals Block'],
    ['tax_amount', parsed.tax_amount, 'Totals Block'],
    ['grand_total', parsed.grand_total, 'Totals Block'],
    ['payment_terms', parsed.payment_terms, 'Footer / Terms Block'],
  ];

  for (const [key, val, defaultLoc] of entries) {
    if (val === undefined || val === null || String(val).trim() === '') continue;
    const prov = provMap.get(key);
    const rawStr = prov?.raw_value || String(val);
    const normStr =
      key === 'invoice_date' || key === 'due_date'
        ? normalizeDateString(String(val))
        : prov?.normalized_value || String(val);

    fields.push({
      fieldName: key,
      rawValue: rawStr.slice(0, 400),
      normalizedValue: normStr.slice(0, 400),
      method: methodLabel,
      confidence: Math.min(0.99, Math.max(0.35, safeNumber(prov?.confidence, 0.86))),
      evidenceLocation: (prov?.evidence_location || defaultLoc).slice(0, 120),
    });
  }

  return fields.slice(0, 50);
}

/**
 * Deterministic financial validation applied after extraction:
 * never blindly trust model-generated totals — flag confidence downward if arithmetic disagrees.
 */
function deterministicFinancialCheck(
  parsed: RawExtractionJSON,
  fields: ExtractedField[]
): { subtotal: number; taxAmount: number; totalAmount: number; lineItems: LineItem[]; penalty: number } {
  const lineItems: LineItem[] = (parsed.line_items || [])
    .filter((li) => li.product_name && li.product_name.trim())
    .slice(0, 100)
    .map((li) => {
      const qty = safeNumber(li.quantity, 1);
      const price = safeNumber(li.unit_price, 0);
      const rawLineTotal = safeNumber(li.line_total, 0);
      const computedTotal = rawLineTotal > 0 ? rawLineTotal : Number((qty * price).toFixed(2));
      return {
        productName: li.product_name!.trim().slice(0, 160),
        description: (li.description || '').trim().slice(0, 200),
        quantity: qty,
        unit: (li.unit || 'pcs').trim().slice(0, 32),
        unitPrice: price,
        lineTotal: computedTotal,
      };
    });

  let subtotal = safeNumber(parsed.subtotal, 0);
  const taxAmount = safeNumber(parsed.tax_amount, 0);
  let totalAmount = safeNumber(parsed.grand_total, 0);

  const lineSum = Number(lineItems.reduce((acc, i) => acc + i.lineTotal, 0).toFixed(2));
  if (subtotal === 0 && lineSum > 0) subtotal = lineSum;
  if (totalAmount === 0 && subtotal > 0) totalAmount = Number((subtotal + taxAmount).toFixed(2));

  let penalty = 0;
  if (subtotal > 0 && totalAmount > 0 && Math.abs(subtotal + taxAmount - totalAmount) > 1.0) {
    penalty += 0.18;
    const totField = fields.find((f) => f.fieldName === 'grand_total');
    if (totField) totField.confidence = Math.min(totField.confidence, 0.58);
  }

  return { subtotal, taxAmount, totalAmount, lineItems, penalty };
}

// ─── Pipeline 1: Image Extraction (Layout-Aware Vision + OCR) ──────

export async function runImagePipeline(
  filePath: string,
  fileName: string,
  mimeType: string
): Promise<ExtractedPayloadFromServer> {
  const start = Date.now();
  const buffer = await fs.readFile(filePath);
  const base64 = buffer.toString('base64');
  const ai = getGeminiClient();

  const prompt = `You are BillWise's computer vision and document layout extraction engine.
Inspect this business document image carefully (including table rows, header/footer regions, GSTIN, invoice/PO references, and totals).
Extract every visible business field accurately without inventing missing fields. If a field is not present, omit it or leave it empty.
Also provide field_provenance entries indicating the layout region (e.g. "Page 1 Header", "Line Items Table", "Totals Block") and a calibrated confidence score (0.0–1.0).`;

  const response = await ai.models.generateContent({
    model: EXTRACTION_MODEL,
    contents: {
      parts: [
        { inlineData: { mimeType: mimeType || 'image/jpeg', data: base64 } },
        { text: prompt },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: DOCUMENT_EXTRACTION_SCHEMA,
    },
  });

  const parsed: RawExtractionJSON = JSON.parse((response.text || '{}').trim());
  const rawText = (parsed.raw_text_excerpt || '').slice(0, 50000);
  const classified = classifyDocumentHybrid(
    rawText,
    fileName,
    'image',
    normalizeCategory(parsed.doc_category)
  );
  const extractedFields = buildExtractedFields(parsed, 'vision_layout_ocr');
  const fin = deterministicFinancialCheck(parsed, extractedFields);

  const avgConf =
    extractedFields.length > 0
      ? extractedFields.reduce((s, f) => s + f.confidence, 0) / extractedFields.length
      : 0.5;
  const overallConfidence = Number(Math.max(0.25, Math.min(0.99, avgConf - fin.penalty)).toFixed(2));

  return {
    docCategory: classified.category,
    overallConfidence,
    pipeline: 'image_layout_vision_ocr',
    pageCount: 1,
    isScannedPdf: false,
    rawText,
    extractedFields,
    structured: {
      supplierName: parsed.supplier_name?.trim(),
      supplierAddress: parsed.supplier_address?.trim(),
      supplierGstin: parsed.gstin?.trim(),
      invoiceNumber: parsed.invoice_number?.trim(),
      poReference: parsed.po_reference?.trim(),
      invoiceDate: normalizeDateString(parsed.invoice_date),
      dueDate: parsed.due_date ? normalizeDateString(parsed.due_date) : undefined,
      currency: (parsed.currency || 'INR').trim().toUpperCase().slice(0, 8),
      subtotal: fin.subtotal,
      taxAmount: fin.taxAmount,
      totalAmount: fin.totalAmount,
      paymentTerms: parsed.payment_terms?.trim(),
      lineItems: fin.lineItems,
    },
    durationMs: Date.now() - start,
  };
}

// ─── Pipeline 2: Document Extraction (Digital PDF vs Scanned PDF vs DOCX) ───

export async function runDocumentPipeline(
  filePath: string,
  fileName: string,
  mimeType: string
): Promise<ExtractedPayloadFromServer> {
  const start = Date.now();
  const ext = path.extname(fileName).toLowerCase();
  const buffer = await fs.readFile(filePath);
  const ai = getGeminiClient();

  let nativeText = '';
  let pageCount = 1;
  let isScannedPdf = false;
  let pipelineName = 'digital_pdf_parser';

  if (ext === '.docx' || mimeType.includes('wordprocessingml')) {
    pipelineName = 'docx_mammoth_parser';
    const result = await mammoth.extractRawText({ buffer });
    nativeText = (result.value || '').trim();
  } else {
    // PDF: distinguish digital PDF (selectable native text) from scanned PDF
    try {
      const pdfResult = await extractText(new Uint8Array(buffer));
      pageCount = pdfResult.totalPages || 1;
      nativeText = Array.isArray(pdfResult.text)
        ? pdfResult.text.join('\n--- PAGE BREAK ---\n').trim()
        : String(pdfResult.text || '').trim();
    } catch {
      nativeText = '';
    }
    const charsPerPage = nativeText.length / Math.max(1, pageCount);
    if (charsPerPage < 45) {
      isScannedPdf = true;
      pipelineName = 'scanned_pdf_visual_ocr';
    } else {
      isScannedPdf = false;
      pipelineName = 'digital_pdf_text_extractor';
    }
  }

  let responseText = '{}';
  if (isScannedPdf) {
    // Send PDF binary directly for visual layout OCR
    const response = await ai.models.generateContent({
      model: EXTRACTION_MODEL,
      contents: {
        parts: [
          { inlineData: { mimeType: 'application/pdf', data: buffer.toString('base64') } },
          {
            text: `This is a scanned business PDF (${pageCount} page(s)). Perform visual OCR and layout-aware extraction for supplier, invoice/PO numbers, dates, GSTIN, line items, and totals. Include page-level evidence_location (e.g. "Page 1 Header", "Page 1 Table"). Do not invent fields.`,
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: DOCUMENT_EXTRACTION_SCHEMA,
      },
    });
    responseText = response.text || '{}';
  } else {
    const response = await ai.models.generateContent({
      model: EXTRACTION_MODEL,
      contents: `Extract structured business fields from this ${ext === '.docx' ? 'DOCX' : 'digital PDF'} document (${pageCount} page(s)). Do not invent missing fields. Include page/section evidence locations.\n\nDOCUMENT TEXT:\n${nativeText.slice(0, 28000)}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: DOCUMENT_EXTRACTION_SCHEMA,
      },
    });
    responseText = response.text || '{}';
  }

  const parsed: RawExtractionJSON = JSON.parse(responseText.trim());
  const rawText = (nativeText || parsed.raw_text_excerpt || '').slice(0, 50000);
  const classified = classifyDocumentHybrid(
    rawText,
    fileName,
    'document',
    normalizeCategory(parsed.doc_category)
  );
  const extractedFields = buildExtractedFields(parsed, pipelineName);
  const fin = deterministicFinancialCheck(parsed, extractedFields);

  const avgConf =
    extractedFields.length > 0
      ? extractedFields.reduce((s, f) => s + f.confidence, 0) / extractedFields.length
      : 0.5;
  const overallConfidence = Number(Math.max(0.25, Math.min(0.99, avgConf - fin.penalty)).toFixed(2));

  return {
    docCategory: classified.category,
    overallConfidence,
    pipeline: pipelineName,
    pageCount,
    isScannedPdf,
    rawText,
    extractedFields,
    structured: {
      supplierName: parsed.supplier_name?.trim(),
      supplierAddress: parsed.supplier_address?.trim(),
      supplierGstin: parsed.gstin?.trim(),
      invoiceNumber: parsed.invoice_number?.trim(),
      poReference: parsed.po_reference?.trim(),
      invoiceDate: normalizeDateString(parsed.invoice_date),
      dueDate: parsed.due_date ? normalizeDateString(parsed.due_date) : undefined,
      currency: (parsed.currency || 'INR').trim().toUpperCase().slice(0, 8),
      subtotal: fin.subtotal,
      taxAmount: fin.taxAmount,
      totalAmount: fin.totalAmount,
      paymentTerms: parsed.payment_terms?.trim(),
      lineItems: fin.lineItems,
    },
    durationMs: Date.now() - start,
  };
}

// ─── Pipeline 3: Audio Speech-to-Text + Business Event Extraction ──

export async function runAudioPipeline(
  filePath: string,
  fileName: string,
  mimeType: string
): Promise<ExtractedPayloadFromServer> {
  const start = Date.now();
  const buffer = await fs.readFile(filePath);
  const base64 = buffer.toString('base64');
  const ai = getGeminiClient();

  const resolvedMime =
    mimeType && mimeType.startsWith('audio/')
      ? mimeType
      : fileName.endsWith('.wav')
        ? 'audio/wav'
        : fileName.endsWith('.m4a')
          ? 'audio/mp4'
          : fileName.endsWith('.webm')
            ? 'audio/webm'
            : 'audio/mp3';

  // Step 1: Verbatim Speech-to-Text via gemini-3.5-transcribe
  const transcribeResp = await ai.models.generateContent({
    model: TRANSCRIPTION_MODEL,
    contents: {
      parts: [
        { inlineData: { mimeType: resolvedMime, data: base64 } },
        {
          text: 'Transcribe this business voice recording accurately verbatim. If spoken in Hindi, Telugu, Tamil, or another Indian language, provide the original transcription followed by an accurate English translation in brackets.',
        },
      ],
    },
  });

  const transcript = (transcribeResp.text || '').trim().slice(0, 19000);

  // Step 2: Structured Business Event Entity Extraction
  const entityResp = await ai.models.generateContent({
    model: EXTRACTION_MODEL,
    contents: `Extract structured business transaction event information from this business voice note transcript. Do not guess values not spoken in the transcript.\n\nTRANSCRIPT:\n${transcript}`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: AUDIO_EVENT_SCHEMA,
    },
  });

  const ev = JSON.parse((entityResp.text || '{}').trim()) as {
    event_type?: string;
    detected_language?: string;
    supplier_name?: string;
    product?: string;
    quantity_received?: number;
    damaged_quantity?: number;
    amount?: number;
    currency?: string;
    payment_status?: string;
    invoice_or_po_ref?: string;
    confidence?: number;
  };

  const validEvents: EventType[] = [
    'delivery_update',
    'payment_update',
    'purchase_confirmation',
    'expense_report',
    'inventory_update',
    'other',
  ];
  const eventType: EventType = validEvents.includes(ev.event_type as EventType)
    ? (ev.event_type as EventType)
    : 'delivery_update';

  const confidence = Math.min(0.95, Math.max(0.4, safeNumber(ev.confidence, 0.78)));

  const extractedFields: ExtractedField[] = [
    {
      fieldName: 'event_type',
      rawValue: eventType,
      normalizedValue: eventType,
      method: 'audio_transcribe_nlp',
      confidence,
      evidenceLocation: 'Audio Transcript',
    },
  ];

  const pushIf = (name: string, val: unknown) => {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      extractedFields.push({
        fieldName: name,
        rawValue: String(val),
        normalizedValue: String(val),
        method: 'audio_transcribe_nlp',
        confidence,
        evidenceLocation: 'Audio Transcript',
      });
    }
  };

  pushIf('supplier_name', ev.supplier_name);
  pushIf('product', ev.product);
  if (typeof ev.quantity_received === 'number' && ev.quantity_received > 0) {
    pushIf('quantity_received', ev.quantity_received);
  }
  if (typeof ev.damaged_quantity === 'number' && ev.damaged_quantity > 0) {
    pushIf('damaged_quantity', ev.damaged_quantity);
  }
  if (typeof ev.amount === 'number' && ev.amount > 0) {
    pushIf('grand_total', ev.amount);
  }
  pushIf('payment_status', ev.payment_status);
  pushIf('invoice_number', ev.invoice_or_po_ref);

  const docCategory: DocCategory =
    eventType === 'payment_update' ? 'payment_confirmation' : 'delivery_note';

  return {
    docCategory,
    overallConfidence: Number(confidence.toFixed(2)),
    pipeline: 'audio_transcribe_event_nlp',
    transcript,
    rawText: transcript,
    detectedLanguage: (ev.detected_language || 'English').slice(0, 40),
    extractedFields,
    structured: {
      supplierName: ev.supplier_name?.trim(),
      invoiceNumber: ev.invoice_or_po_ref?.trim(),
      invoiceDate: new Date().toISOString().slice(0, 10),
      currency: (ev.currency || 'INR').toUpperCase().slice(0, 8),
      totalAmount: safeNumber(ev.amount, 0),
    },
    audioEvent: {
      eventType,
      supplierName: ev.supplier_name?.trim(),
      product: ev.product?.trim(),
      quantityReceived: safeNumber(ev.quantity_received, 0),
      damagedQuantity: safeNumber(ev.damaged_quantity, 0),
      amount: safeNumber(ev.amount, 0),
      paymentStatus: ev.payment_status?.trim() || 'pending',
      confidence,
    },
    durationMs: Date.now() - start,
  };
}

// ─── Pipeline 4: Spreadsheet (CSV / XLSX) Inspection & Conversion ──

const COLUMN_SYNONYMS: Record<string, string[]> = {
  supplierName: ['supplier', 'vendor', 'party', 'seller', 'merchant', 'supplier name', 'vendor name'],
  supplierGstin: ['gstin', 'gst', 'tax id', 'vat'],
  invoiceNumber: ['invoice', 'invoice no', 'invoice number', 'bill no', 'bill number', 'inv no', 'inv#'],
  poReference: ['po', 'po no', 'po number', 'po ref', 'purchase order'],
  transactionDate: ['date', 'invoice date', 'bill date', 'tx date', 'transaction date', 'order date'],
  productName: ['product', 'item', 'item name', 'description', 'sku', 'material', 'goods'],
  quantity: ['qty', 'quantity', 'units', 'count', 'cartons', 'packs'],
  unit: ['unit', 'uom', 'measure'],
  unitPrice: ['unit price', 'rate', 'price', 'cost', 'unit rate'],
  subtotal: ['subtotal', 'sub total', 'taxable value', 'base amount'],
  taxAmount: ['tax', 'gst amount', 'vat amount', 'tax amount'],
  totalAmount: ['total', 'grand total', 'amount', 'net amount', 'invoice total', 'bill amount'],
  currency: ['currency', 'curr'],
};

function inferColumnType(values: unknown[]): 'date' | 'number' | 'currency' | 'text' {
  const nonEmpty = values
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .slice(0, 25);
  if (!nonEmpty.length) return 'text';

  let currencyHits = 0;
  let numHits = 0;
  let dateHits = 0;

  for (const val of nonEmpty) {
    if (/^[₹$€£]\s?[\d,]+(\.\d+)?$/.test(val)) {
      currencyHits++;
    } else if (/^-?[\d,]+(\.\d+)?$/.test(val)) {
      numHits++;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(val) || /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(val)) {
      dateHits++;
    }
  }

  const ratio = nonEmpty.length * 0.6;
  if (currencyHits >= ratio) return 'currency';
  if (dateHits >= ratio) return 'date';
  if (numHits + currencyHits >= ratio) return 'number';
  return 'text';
}

function parseCsvText(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function unwrapExcelCellValue(val: unknown): unknown {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('result' in obj && obj.result !== undefined) return unwrapExcelCellValue(obj.result);
    if ('text' in obj && typeof obj.text === 'string') return obj.text;
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText.map((r: { text?: string }) => r.text || '').join('');
    }
  }
  return val;
}

async function readSpreadsheetTable(
  filePath: string,
  requestedSheet?: string
): Promise<{
  sheetNames: string[];
  activeSheet: string;
  headers: string[];
  rows: Array<Record<string, unknown>>;
}> {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    const rawText = await fs.readFile(filePath, 'utf8');
    const matrix = parseCsvText(rawText);
    if (matrix.length === 0) {
      return { sheetNames: ['CSV'], activeSheet: 'CSV', headers: [], rows: [] };
    }
    const headers = matrix[0].map((h, idx) => h.trim() || `Column_${idx + 1}`);
    const rows = matrix.slice(1).map((cells) => {
      const obj: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        obj[h] = cells[idx] !== undefined ? cells[idx].trim() : '';
      });
      return obj;
    });
    return { sheetNames: ['CSV'], activeSheet: 'CSV', headers, rows };
  }

  if (ext === '.xls') {
    throw new Error(
      'Legacy binary .xls format is not supported for security reasons. Please save the workbook as .xlsx or .csv and upload again.'
    );
  }

  const workbook = new ExcelJS.Workbook();
  const buffer = await fs.readFile(filePath);
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const sheetNames = workbook.worksheets.map((ws) => ws.name);
  if (sheetNames.length === 0) {
    return { sheetNames: [], activeSheet: '', headers: [], rows: [] };
  }
  const activeSheet =
    requestedSheet && sheetNames.includes(requestedSheet) ? requestedSheet : sheetNames[0];
  const worksheet = workbook.getWorksheet(activeSheet);
  if (!worksheet) {
    return { sheetNames, activeSheet, headers: [], rows: [] };
  }

  const headers: string[] = [];
  const rows: Array<Record<string, unknown>> = [];

  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    if (rowNumber === 1 || headers.length === 0) {
      values.forEach((cell, idx) => {
        const label = String(unwrapExcelCellValue(cell) ?? '').trim() || `Column_${idx + 1}`;
        headers.push(label);
      });
    } else {
      const record: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        record[h] = unwrapExcelCellValue(values[idx]);
      });
      rows.push(record);
    }
  });

  return { sheetNames, activeSheet, headers, rows };
}

export async function inspectSpreadsheet(
  filePath: string,
  requestedSheet?: string
): Promise<SpreadsheetPreview> {
  const { sheetNames, activeSheet, headers, rows } = await readSpreadsheetTable(
    filePath,
    requestedSheet
  );

  const inferredTypes: Record<string, 'date' | 'number' | 'currency' | 'text'> = {};
  const missingValueSummary: Record<string, number> = {};
  const suggestedMapping: Record<string, string> = {};

  for (const h of headers) {
    const colVals = rows.map((r) => r[h]);
    inferredTypes[h] = inferColumnType(colVals);
    missingValueSummary[h] = colVals.filter((v) => String(v ?? '').trim() === '').length;

    const normHeader = h.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    for (const [canonicalField, synonyms] of Object.entries(COLUMN_SYNONYMS)) {
      if (
        !suggestedMapping[canonicalField] &&
        synonyms.some((syn) => normHeader === syn || normHeader.includes(syn))
      ) {
        suggestedMapping[canonicalField] = h;
      }
    }
  }

  // Internal duplicate row check
  const seen = new Set<string>();
  let duplicateRowCount = 0;
  for (const r of rows) {
    const sig = JSON.stringify(r);
    if (seen.has(sig)) duplicateRowCount++;
    else seen.add(sig);
  }

  const sampleRows = rows.slice(0, 8).map((r) => {
    const out: Record<string, unknown> = {};
    for (const h of headers) {
      const v = r[h];
      out[h] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
    }
    return out;
  });

  return {
    sheetNames,
    activeSheet,
    headers,
    inferredTypes,
    suggestedMapping,
    sampleRows,
    totalRows: rows.length,
    missingValueSummary,
    duplicateRowCount,
  };
}

export async function convertSpreadsheetRows(
  filePath: string,
  sheetName: string | undefined,
  columnMapping: Record<string, string>,
  defaultCurrency = 'INR'
): Promise<{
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
    lineItems: LineItem[];
    missingFields: string[];
    rowNumbers: number[];
  }>;
  totalRowsProcessed: number;
  skippedEmptyRows: number;
}> {
  const { rows } = await readSpreadsheetTable(filePath, sheetName);

  const getVal = (row: Record<string, unknown>, key: string): string => {
    const col = columnMapping[key];
    if (!col) return '';
    const v = row[col];
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v ?? '').trim();
  };

  // Group multi-row invoices by supplier + invoiceNumber (or keep row-level if no invoice number)
  const grouped = new Map<
    string,
    {
      supplierName: string;
      supplierGstin?: string;
      invoiceNumber?: string;
      poReference?: string;
      transactionDate: string;
      currency: string;
      subtotal: number;
      taxAmount: number;
      totalAmount: number;
      lineItems: LineItem[];
      missingFields: Set<string>;
      rowNumbers: number[];
    }
  >();

  let skippedEmptyRows = 0;

  rows.forEach((row, idx) => {
    const supplierName = getVal(row, 'supplierName');
    const invoiceNumber = getVal(row, 'invoiceNumber');
    const productName = getVal(row, 'productName');
    const totalRaw = safeNumber(getVal(row, 'totalAmount'), 0);
    const qty = safeNumber(getVal(row, 'quantity'), 1);
    const unitPrice = safeNumber(getVal(row, 'unitPrice'), 0);

    if (!supplierName && !invoiceNumber && !productName && totalRaw === 0) {
      skippedEmptyRows++;
      return;
    }

    const txDate = normalizeDateString(getVal(row, 'transactionDate'));
    const currency = (getVal(row, 'currency') || defaultCurrency).toUpperCase().slice(0, 8);
    const poRef = getVal(row, 'poReference');
    const gstin = getVal(row, 'supplierGstin');
    const unit = getVal(row, 'unit') || 'units';
    const rowSubtotal = safeNumber(getVal(row, 'subtotal'), 0);
    const rowTax = safeNumber(getVal(row, 'taxAmount'), 0);

    const groupKey = invoiceNumber
      ? `${supplierName.toLowerCase()}::${invoiceNumber.toLowerCase()}`
      : `row_${idx + 2}`;

    let entry = grouped.get(groupKey);
    if (!entry) {
      entry = {
        supplierName: supplierName || 'Unspecified Supplier',
        supplierGstin: gstin || undefined,
        invoiceNumber: invoiceNumber || undefined,
        poReference: poRef || undefined,
        transactionDate: txDate,
        currency,
        subtotal: 0,
        taxAmount: 0,
        totalAmount: 0,
        lineItems: [],
        missingFields: new Set<string>(),
        rowNumbers: [],
      };
      if (!supplierName) entry.missingFields.add('supplierName');
      if (!invoiceNumber) entry.missingFields.add('invoiceNumber');
      grouped.set(groupKey, entry);
    }

    entry.rowNumbers.push(idx + 2);
    const computedLineTotal =
      unitPrice > 0 ? Number((qty * unitPrice).toFixed(2)) : rowSubtotal || totalRaw;

    if (productName) {
      entry.lineItems.push({
        productName: productName.slice(0, 160),
        quantity: qty,
        unit: unit.slice(0, 32),
        unitPrice: unitPrice || (qty > 0 ? Number((computedLineTotal / qty).toFixed(2)) : 0),
        lineTotal: computedLineTotal,
      });
    }

    entry.subtotal = Number((entry.subtotal + (rowSubtotal || computedLineTotal)).toFixed(2));
    entry.taxAmount = Number((entry.taxAmount + rowTax).toFixed(2));
    entry.totalAmount = Number(
      (entry.totalAmount + (totalRaw || (rowSubtotal || computedLineTotal) + rowTax)).toFixed(2)
    );
  });

  const records = Array.from(grouped.values()).map((g) => ({
    ...g,
    missingFields: Array.from(g.missingFields),
  }));

  return {
    records,
    totalRowsProcessed: rows.length - skippedEmptyRows,
    skippedEmptyRows,
  };
}

// ─── Grounded Natural-Language Analytics Search ────────────────────

export async function runGroundedNaturalLanguageSearch(
  question: string,
  businessContext: {
    businessName: string;
    currency: string;
    summaryStats: Record<string, unknown>;
    suppliers: Array<Record<string, unknown>>;
    transactions: Array<Record<string, unknown>>;
    discrepancies: Array<Record<string, unknown>>;
    products: Array<Record<string, unknown>>;
  }
): Promise<{
  answer: string;
  matchedTransactionIds: string[];
  matchedSupplierNames: string[];
  methodologyNote: string;
}> {
  const ai = getGeminiClient();

  const schema = {
    type: Type.OBJECT,
    properties: {
      answer: {
        type: Type.STRING,
        description:
          'Direct, factual answer computed strictly from the provided business records. Include exact numbers and currency. Never invent records.',
      },
      matched_transaction_ids: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      matched_supplier_names: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      methodology_note: {
        type: Type.STRING,
        description: 'Brief note stating which records/calculations were used.',
      },
    },
    required: ['answer', 'matched_transaction_ids', 'matched_supplier_names', 'methodology_note'],
  };

  const prompt = `You are BillWise's grounded business intelligence analyst for "${businessContext.businessName}" (Currency: ${businessContext.currency}).
Answer the user's question STRICTLY from the authorized JSON dataset below.
CRITICAL RULES:
- Never fabricate numbers, invoices, or suppliers not present in the dataset.
- Never accuse any supplier of fraud; describe discrepancies objectively as data inconsistencies.
- If the dataset does not contain enough information to answer, explicitly state what is missing.

USER QUESTION:
${question}

AUTHORIZED BUSINESS DATA:
${JSON.stringify(businessContext).slice(0, 50000)}`;

  const response = await ai.models.generateContent({
    model: EXTRACTION_MODEL,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: schema,
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim()) as {
    answer?: string;
    matched_transaction_ids?: string[];
    matched_supplier_names?: string[];
    methodology_note?: string;
  };

  return {
    answer: parsed.answer || 'No matching records were found for that query.',
    matchedTransactionIds: parsed.matched_transaction_ids || [],
    matchedSupplierNames: parsed.matched_supplier_names || [],
    methodologyNote: parsed.methodology_note || 'Computed from persisted business records.',
  };
}

export function detectMediaType(fileName: string, mimeType: string): MediaType | null {
  const ext = path.extname(fileName).toLowerCase();
  const mime = (mimeType || '').toLowerCase();

  // Explicitly exclude video formats per BillWise scope
  if (mime.startsWith('video/') || ['.mp4', '.mov', '.avi', '.mkv', '.wmv'].includes(ext)) {
    return null;
  }

  if (['.jpg', '.jpeg', '.png', '.webp', '.heic'].includes(ext) || mime.startsWith('image/')) {
    return 'image';
  }
  if (['.pdf', '.docx'].includes(ext) || mime === 'application/pdf' || mime.includes('wordprocessingml')) {
    return 'document';
  }
  if (['.wav', '.mp3', '.m4a', '.webm', '.ogg'].includes(ext) || mime.startsWith('audio/')) {
    return 'audio';
  }
  if (['.csv', '.xlsx', '.xls'].includes(ext) || mime.includes('spreadsheet') || mime === 'text/csv') {
    return 'spreadsheet';
  }
  return null;
}
