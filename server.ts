import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  CommandApiResponse,
  ExpenseApiResponse,
  ExpenseState,
  HealthApiResponse,
} from './src/shared/types.ts';
import { createDemoExpense, createEmptyExpense } from './server/demo.ts';
import {
  applyActions,
  calculateExpense,
  countUnallocatedItems,
  optimizeSettlement,
  pushUndo,
  resolveAllocationFocus,
  resolvePaymentFocus,
} from './server/engine.ts';
import {
  GEMINI_MODEL,
  interpretCommandWithGemini,
  isGeminiConfigured,
  scanReceiptWithGemini,
} from './server/gemini.ts';
import {
  AllocateRequestSchema,
  CalculateRequestSchema,
  CommandRequestSchema,
  CreateExpenseRequestSchema,
  LedgerClearSchema,
  LedgerSettlePairSchema,
  PaymentsRequestSchema,
  ReceiptUpdateRequestSchema,
} from './server/schemas.ts';
import {
  clearLedgerData,
  deleteHistoryEntry,
  getLedgerSnapshot,
  recordExpenseToLedger,
  settleLongTermPair,
  upsertUsersFromParticipants,
} from './server/db.ts';
import { getExpense, saveExpense } from './server/store.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

function matchesImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function buildEnvelope(
  expense: ExpenseState,
  extra?: Partial<Pick<ExpenseApiResponse, 'engine' | 'notice'>>,
): ExpenseApiResponse {
  saveExpense(expense);
  if (expense.participants.length > 0) {
    upsertUsersFromParticipants(expense.participants);
  }
  const calculation = calculateExpense(expense);
  const settlement = calculation.is_ready_to_settle ? optimizeSettlement(calculation) : null;
  return {
    expense,
    calculation,
    settlement,
    ai_configured: isGeminiConfigured(),
    ...extra,
  };
}

function resolveExpense(expenseId?: string, inlineExpense?: ExpenseState): ExpenseState {
  if (inlineExpense) {
    return inlineExpense;
  }
  if (expenseId) {
    const stored = getExpense(expenseId);
    if (stored) return stored;
  }
  return createEmptyExpense(expenseId);
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : 'Unexpected server error.';
  if (raw.includes('GEMINI_API_KEY_MISSING')) {
    return {
      status: 503,
      message:
        'Live receipt scanning requires a Gemini API key in Settings > Secrets. You can load the Demo Receipt or enter items manually.',
    };
  }
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message:
        'The configured Gemini API key was rejected. Please verify your key in Settings > Secrets.',
    };
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message:
        'Gemini rate limit or quota reached. Please wait a moment and try again.',
    };
  }
  return { status: 502, message: raw };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      cb(new Error('Unsupported file type. Upload a JPG, PNG, or WebP receipt image.'));
      return;
    }
    cb(null, true);
  },
});

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));

  // 1. Health endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    const payload: HealthApiResponse = {
      status: 'ok',
      ai_configured: isGeminiConfigured(),
      model: GEMINI_MODEL,
      currency_default: 'INR',
    };
    res.json(payload);
  });

  // 2. Create expense (empty, demo, or manual)
  app.post('/api/expense/create', (req: Request, res: Response) => {
    const parsed = CreateExpenseRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid expense creation request.', details: parsed.error.flatten() });
      return;
    }

    let expense: ExpenseState;
    if (parsed.data.mode === 'demo') {
      expense = createDemoExpense();
    } else {
      expense = createEmptyExpense();
      if (parsed.data.receipt) {
        expense.receipt = parsed.data.receipt;
        expense.title = parsed.data.title ?? parsed.data.receipt.restaurant;
        expense.focus = 'receipt';
      }
      if (parsed.data.participants && parsed.data.participants.length > 0) {
        const applied = applyActions(expense, [
          { type: 'add_participants', names: parsed.data.participants },
        ]);
        expense = applied.expense;
      }
    }

    res.json(buildEnvelope(expense, { engine: 'deterministic' }));
  });

  // 3. Receipt scan via Gemini Vision (multipart file OR base64 JSON)
  app.post('/api/receipt/scan', upload.single('file'), async (req: Request, res: Response) => {
    try {
      let buffer: Buffer | null = null;
      let mimeType = '';
      let expenseId: string | undefined;

      if (req.file) {
        buffer = req.file.buffer;
        mimeType = req.file.mimetype;
        expenseId = typeof req.body?.expense_id === 'string' ? req.body.expense_id : undefined;
      } else if (req.body && typeof req.body.image_base64 === 'string') {
        const rawMime = typeof req.body.mime_type === 'string' ? req.body.mime_type : 'image/jpeg';
        if (!ALLOWED_IMAGE_TYPES.has(rawMime)) {
          res.status(400).json({ error: 'Unsupported image format. Please use JPG, PNG, or WebP.' });
          return;
        }
        const cleaned = req.body.image_base64.replace(/^data:[^;]+;base64,/, '');
        buffer = Buffer.from(cleaned, 'base64');
        mimeType = rawMime;
        expenseId = typeof req.body.expense_id === 'string' ? req.body.expense_id : undefined;
      }

      if (!buffer || buffer.length === 0) {
        res.status(400).json({ error: 'Please attach a receipt image file.' });
        return;
      }

      if (buffer.length > MAX_UPLOAD_BYTES) {
        res.status(413).json({ error: 'Receipt image exceeds the 10 MB size limit.' });
        return;
      }

      if (!matchesImageMagicBytes(buffer, mimeType)) {
        res.status(400).json({ error: 'File contents do not match a valid JPG, PNG, or WebP image.' });
        return;
      }

      const base64Data = buffer.toString('base64');
      const previewUrl = `data:${mimeType};base64,${base64Data}`;
      const receipt = await scanReceiptWithGemini(base64Data, mimeType, previewUrl);

      const current = resolveExpense(expenseId);
      const next: ExpenseState = {
        ...current,
        title: receipt.restaurant,
        receipt,
        focus: 'participants',
        allocations: [],
        payments: [],
        charge_overrides: [],
        updated_at: new Date().toISOString(),
        messages: [
          ...current.messages,
          {
            id: `msg_scan_${Date.now()}`,
            role: 'assistant',
            text:
              receipt.uncertain_fields.length > 0
                ? `Scanned ${receipt.restaurant} (${receipt.items.length} items). Some fields may need review (${receipt.uncertain_fields.join(', ')}). Who was at the table?`
                : `Scanned ${receipt.restaurant} with ${receipt.items.length} items totaling ${receipt.currency} ${receipt.total}. Who was at the table?`,
            timestamp: new Date().toISOString(),
            focus: 'participants',
            engine: 'gemini',
            action_summary: [`Extracted ${receipt.items.length} line items from ${receipt.restaurant}`],
          },
        ],
      };

      res.json(buildEnvelope(next, { engine: 'gemini' }));
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message, ai_configured: isGeminiConfigured() });
    }
  });

  // 4. Manual receipt creation / field correction
  app.post('/api/expense/receipt', (req: Request, res: Response) => {
    const parsed = ReceiptUpdateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid receipt data.', details: parsed.error.flatten() });
      return;
    }

    const current = resolveExpense(parsed.data.expense_id, parsed.data.expense);
    const updatedReceipt = { ...parsed.data.receipt, uncertain_fields: [] };
    const next: ExpenseState = {
      ...current,
      title: updatedReceipt.restaurant,
      receipt: updatedReceipt,
      undo_stack: current.receipt ? pushUndo(current) : current.undo_stack,
      focus: 'receipt',
      updated_at: new Date().toISOString(),
    };

    res.json(buildEnvelope(next, { engine: 'deterministic' }));
  });

  // 5. Natural language command endpoint
  app.post('/api/expense/command', async (req: Request, res: Response) => {
    const parsed = CommandRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid command request.', details: parsed.error.flatten() });
      return;
    }

    const current = resolveExpense(parsed.data.expense_id, parsed.data.expense);
    const userMessage = parsed.data.message.trim();
    const userTimestamp = new Date().toISOString();

    const withUserMessage: ExpenseState = {
      ...current,
      messages: [
        ...current.messages,
        {
          id: `msg_u_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          role: 'user',
          text: userMessage,
          timestamp: userTimestamp,
        },
      ],
    };

    try {
      const interpreted = await interpretCommandWithGemini(userMessage, withUserMessage);
      const applied = applyActions(withUserMessage, interpreted.actions);
      const finalReply = applied.needs_clarification
        ? applied.clarification_question ?? interpreted.reply
        : interpreted.reply;

      const updatedExpense: ExpenseState = {
        ...applied.expense,
        messages: [
          ...applied.expense.messages,
          {
            id: `msg_a_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            role: 'assistant',
            text: finalReply,
            timestamp: new Date().toISOString(),
            focus: applied.focus,
            action_summary: applied.summary.length > 0 ? applied.summary : undefined,
            needs_clarification: applied.needs_clarification || undefined,
            engine: interpreted.engine,
          },
        ],
      };

      const envelope = buildEnvelope(updatedExpense, {
        engine: interpreted.engine,
        notice:
          interpreted.engine === 'local-demo'
            ? 'Using local demo parser. Add GEMINI_API_KEY in Settings > Secrets for full live AI interpretation and receipt scanning.'
            : undefined,
      });

      const response: CommandApiResponse = {
        ...envelope,
        reply: finalReply,
        action_summary: applied.summary,
        needs_clarification: applied.needs_clarification,
        actions: interpreted.actions,
      };
      res.json(response);
    } catch (err) {
      const { status, message } = formatGeminiError(err);
      res.status(status).json({ error: message, ai_configured: isGeminiConfigured() });
    }
  });

  // 6. Direct allocation update
  app.post('/api/expense/allocate', (req: Request, res: Response) => {
    const parsed = AllocateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid allocation payload.', details: parsed.error.flatten() });
      return;
    }

    const current = resolveExpense(parsed.data.expense_id, parsed.data.expense);
    const prevUnallocated = countUnallocatedItems(current);
    const draftNext: ExpenseState = {
      ...current,
      allocations: parsed.data.allocations,
      charge_overrides: parsed.data.charge_overrides ?? current.charge_overrides,
      undo_stack: pushUndo(current),
      updated_at: new Date().toISOString(),
    };
    const next: ExpenseState = {
      ...draftNext,
      focus: resolveAllocationFocus(prevUnallocated, draftNext, false),
    };

    res.json(buildEnvelope(next, { engine: 'deterministic' }));
  });

  // 7. Direct payments update
  app.post('/api/expense/payments', (req: Request, res: Response) => {
    const parsed = PaymentsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payments payload.', details: parsed.error.flatten() });
      return;
    }

    const current = resolveExpense(parsed.data.expense_id, parsed.data.expense);
    const draftNext: ExpenseState = {
      ...current,
      payments: parsed.data.payments,
      undo_stack: pushUndo(current),
      updated_at: new Date().toISOString(),
    };
    const next: ExpenseState = {
      ...draftNext,
      focus: resolvePaymentFocus(draftNext),
    };

    res.json(buildEnvelope(next, { engine: 'deterministic' }));
  });

  // 8. Calculate shares & reconciliation
  app.post('/api/expense/calculate', (req: Request, res: Response) => {
    const parsed = CalculateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid calculation request.' });
      return;
    }
    const current = resolveExpense(parsed.data.expense_id, parsed.data.expense);
    const calculation = calculateExpense(current);
    res.json({ calculation });
  });

  // 9. Compute optimized settlement plan
  app.post('/api/expense/settle', (req: Request, res: Response) => {
    const parsed = CalculateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settlement request.' });
      return;
    }
    const current = resolveExpense(parsed.data.expense_id, parsed.data.expense);
    const calculation = calculateExpense(current);
    if (!calculation.is_ready_to_settle) {
      res.status(422).json({
        error: 'Expense is not yet reconciled for settlement.',
        validation_errors: calculation.validation_errors,
        calculation,
      });
      return;
    }
    const settlement = optimizeSettlement(calculation);
    res.json({ calculation, settlement });
  });

  // 10. Long-term ledger: users, payment history, and who owes who
  app.get('/api/ledger', (_req: Request, res: Response) => {
    res.json(getLedgerSnapshot());
  });

  // 11. Record a reconciled expense to long-term payment history & balances
  app.post('/api/ledger/record', (req: Request, res: Response) => {
    const parsed = CalculateRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ledger record request.' });
      return;
    }
    const current = resolveExpense(parsed.data.expense_id, parsed.data.expense);
    const calculation = calculateExpense(current);
    if (!calculation.is_ready_to_settle) {
      res.status(422).json({
        error: 'Expense must be reconciled before saving to the long-term ledger.',
        validation_errors: calculation.validation_errors,
      });
      return;
    }
    const settlement = optimizeSettlement(calculation);
    const entry = recordExpenseToLedger(current, calculation, settlement);
    res.json({ entry, ledger: getLedgerSnapshot() });
  });

  // 12. Settle / clear a specific long-term debt pair
  app.post('/api/ledger/settle-pair', (req: Request, res: Response) => {
    const parsed = LedgerSettlePairSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settlement pair payload.' });
      return;
    }
    const entry = settleLongTermPair(parsed.data);
    res.json({ entry, ledger: getLedgerSnapshot() });
  });

  // 13. Delete a single payment history entry
  app.delete('/api/ledger/history/:id', (req: Request, res: Response) => {
    const deleted = deleteHistoryEntry(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'History entry not found.' });
      return;
    }
    res.json({ ledger: getLedgerSnapshot() });
  });

  // 14. Clear long-term balances, history, or all stored users & history
  app.post('/api/ledger/clear', (req: Request, res: Response) => {
    const parsed = LedgerClearSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid clear scope.' });
      return;
    }
    clearLedgerData(parsed.data.scope);
    res.json({ ledger: getLedgerSnapshot() });
  });

  // Global error handler for multer / body parser errors
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
        error:
          err.code === 'LIMIT_FILE_SIZE'
            ? 'Receipt image exceeds the 10 MB size limit.'
            : err.message,
      });
      return;
    }
    res.status(400).json({ error: err.message || 'Invalid request.' });
  });

  // Serve Vite dev middleware in dev, or built static files in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HISAAB server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start HISAAB server:', err);
  process.exit(1);
});
