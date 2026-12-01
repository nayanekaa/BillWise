import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import fsPromises from 'fs/promises';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { type AuthenticatedRequest, requireFirebaseAuth } from './src/server/auth.ts';
import {
  convertSpreadsheetRows,
  detectMediaType,
  inspectSpreadsheet,
  runAudioPipeline,
  runDocumentPipeline,
  runGroundedNaturalLanguageSearch,
  runImagePipeline,
} from './src/server/pipelines.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const STORAGE_ROOT = path.resolve(process.cwd(), 'storage', 'uploaded_files');

fs.mkdirSync(STORAGE_ROOT, { recursive: true });

const SAFE_ID_RE = /^[a-zA-Z0-9_\-]+$/;
const SAFE_FILE_RE = /^[a-zA-Z0-9_.\-]+$/;

function resolveConfinedPath(uid: string, businessId: string, storedName: string): string | null {
  if (!SAFE_ID_RE.test(uid) || !SAFE_ID_RE.test(businessId) || !SAFE_FILE_RE.test(storedName)) {
    return null;
  }
  const userDir = path.resolve(STORAGE_ROOT, uid);
  const businessDir = path.resolve(userDir, businessId);
  const fullPath = path.resolve(businessDir, storedName);
  if (
    !userDir.startsWith(STORAGE_ROOT + path.sep) ||
    !businessDir.startsWith(userDir + path.sep) ||
    !fullPath.startsWith(businessDir + path.sep)
  ) {
    return null;
  }
  return fullPath;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024, // 20 MB per file
    files: 10,
  },
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'billwise-api' });
  });

  // ─── Module 1: Universal Upload & Ingestion (No OCR inside upload route!) ───
  app.post(
    '/api/documents/upload',
    requireFirebaseAuth,
    upload.single('file'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const uid = req.user?.uid || '';
        const file = req.file;
        const businessId = String(req.body?.businessId || '').trim();
        if (!file) {
          return res.status(400).json({ error: 'No file attached.' });
        }
        if (!SAFE_ID_RE.test(uid) || !SAFE_ID_RE.test(businessId)) {
          return res.status(400).json({ error: 'Invalid workspace identifier.' });
        }

        const mediaType = detectMediaType(file.originalname, file.mimetype);
        if (!mediaType) {
          return res.status(400).json({
            error:
              'Unsupported file format. Supported formats: JPG, PNG, HEIC, PDF, DOCX, WAV, MP3, M4A, CSV, XLSX. Video files are excluded.',
          });
        }

        const documentId = `doc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const sha256Hash = crypto.createHash('sha256').update(file.buffer).digest('hex');
        const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
        const storedName = `${documentId}${ext}`;

        const targetPath = resolveConfinedPath(uid, businessId, storedName);
        if (!targetPath) {
          return res.status(400).json({ error: 'Invalid target file path.' });
        }

        await fsPromises.mkdir(path.dirname(targetPath), { recursive: true });
        await fsPromises.writeFile(targetPath, file.buffer);

        return res.json({
          documentId,
          fileName: file.originalname.slice(0, 255),
          mediaType,
          mimeType: file.mimetype || 'application/octet-stream',
          fileSize: file.size,
          sha256Hash,
          storagePath: storedName,
          fileUrl: `/api/files/${businessId}/${storedName}`,
        });
      } catch (err) {
        console.error('Upload error:', err);
        return res.status(500).json({
          error: err instanceof Error ? err.message : 'Failed to store uploaded file.',
        });
      }
    }
  );

  // ─── Authenticated Original File Retrieval (for Document Review & Audio Player) ───
  app.get('/api/files/:businessId/:storedName', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.user?.uid || '';
      const businessId = String(req.params.businessId || '');
      const storedName = String(req.params.storedName || '');
      const fullPath = resolveConfinedPath(uid, businessId, storedName);
      if (!fullPath) {
        return res.status(400).json({ error: 'Invalid file reference.' });
      }
      await fsPromises.access(fullPath);
      return res.sendFile(fullPath);
    } catch {
      return res.status(404).json({ error: 'Original file not found on server storage.' });
    }
  });

  // ─── Module 2–5: Asynchronous Modality Processing Route ─────────
  app.post('/api/documents/process', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.user?.uid || '';
      const { businessId, storagePath, fileName, mediaType, mimeType } = req.body || {};
      const fullPath = resolveConfinedPath(uid, String(businessId || ''), String(storagePath || ''));
      if (!fullPath) {
        return res.status(400).json({ error: 'Invalid document storage path.' });
      }

      try {
        await fsPromises.access(fullPath);
      } catch {
        return res.status(404).json({ error: 'Uploaded file no longer exists on server.' });
      }

      if (mediaType === 'image') {
        const result = await runImagePipeline(fullPath, String(fileName || ''), String(mimeType || 'image/jpeg'));
        return res.json(result);
      }
      if (mediaType === 'document') {
        const result = await runDocumentPipeline(fullPath, String(fileName || ''), String(mimeType || 'application/pdf'));
        return res.json(result);
      }
      if (mediaType === 'audio') {
        const result = await runAudioPipeline(fullPath, String(fileName || ''), String(mimeType || 'audio/mp3'));
        return res.json(result);
      }
      if (mediaType === 'spreadsheet') {
        const preview = await inspectSpreadsheet(fullPath);
        return res.json({
          docCategory: 'other',
          overallConfidence: 0.95,
          pipeline: 'spreadsheet_sheetjs_inspector',
          extractedFields: preview.headers.slice(0, 20).map((h) => ({
            fieldName: `col_${h.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 32)}`,
            rawValue: h,
            normalizedValue: preview.inferredTypes[h],
            method: 'sheetjs_schema_inference',
            confidence: 0.98,
            evidenceLocation: `Sheet "${preview.activeSheet}" Header`,
          })),
          structured: {},
          spreadsheetPreview: preview,
          durationMs: 120,
        });
      }

      return res.status(400).json({ error: 'Unsupported mediaType for processing.' });
    } catch (err) {
      console.error('Document processing error:', err);
      const message = err instanceof Error ? err.message : 'Processing pipeline failed.';
      return res.status(500).json({ error: message });
    }
  });

  // ─── Spreadsheet Inspection & Column-Mapped Batch Conversion ────
  app.post('/api/spreadsheets/preview', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.user?.uid || '';
      const { businessId, storagePath, sheetName } = req.body || {};
      const fullPath = resolveConfinedPath(uid, String(businessId || ''), String(storagePath || ''));
      if (!fullPath) return res.status(400).json({ error: 'Invalid file reference.' });
      const preview = await inspectSpreadsheet(fullPath, sheetName ? String(sheetName) : undefined);
      return res.json(preview);
    } catch (err) {
      console.error('Spreadsheet preview error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect spreadsheet.',
      });
    }
  });

  app.post('/api/spreadsheets/convert', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const uid = req.user?.uid || '';
      const { businessId, storagePath, sheetName, columnMapping, defaultCurrency } = req.body || {};
      const fullPath = resolveConfinedPath(uid, String(businessId || ''), String(storagePath || ''));
      if (!fullPath) return res.status(400).json({ error: 'Invalid file reference.' });
      const converted = await convertSpreadsheetRows(
        fullPath,
        sheetName ? String(sheetName) : undefined,
        columnMapping || {},
        String(defaultCurrency || 'INR')
      );
      return res.json(converted);
    } catch (err) {
      console.error('Spreadsheet convert error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to convert spreadsheet rows.',
      });
    }
  });

  // ─── Module 10: Grounded Natural-Language Business Search ───────
  app.post('/api/search/nl', requireFirebaseAuth, async (req, res) => {
    try {
      const { question, businessContext } = req.body || {};
      if (!question || typeof question !== 'string' || !question.trim()) {
        return res.status(400).json({ error: 'Question is required.' });
      }
      if (!businessContext || typeof businessContext !== 'object') {
        return res.status(400).json({ error: 'Business context is required.' });
      }
      const result = await runGroundedNaturalLanguageSearch(question.trim(), businessContext);
      return res.json(result);
    } catch (err) {
      console.error('NL search error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Natural-language search failed.',
      });
    }
  });

  // ─── Frontend Serving (Vite dev middleware or static dist) ──────
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BillWise server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
