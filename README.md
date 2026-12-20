# HISAAB

**"Just say it. We'll split it."**

HISAAB is an adaptive, conversational expense-splitting workspace designed to replace forms, dropdowns, and manual bill math with natural language and receipt scanning.

## Key Capabilities

- **Receipt Scanning**: Drag-and-drop JPG, PNG, or WebP restaurant receipts for structured extraction via Gemini Vision (`@google/genai`), with uncertain-field flagging and inline editing.
- **Conversational Commands**: Add or remove participants, allocate shared/individual/quantity-based items, specify multiple payers, correct amounts, undo changes, or inspect a single person's share using plain English.
- **Exact Financial Engine**: All monetary calculations run on the server using exact integer minor-unit (`BigInt` paise) arithmetic with deterministic Largest Remainder residual allocation so shares sum strictly to the bill total. AI never computes monetary balances.
- **Multi-Payer Settlement Optimization**: Greedy debtor-creditor matching algorithm reduces balances to ₹0 and clearly notes that greedy matching is not guaranteed globally minimal for every subset-sum configuration.
- **Instant Demo Mode**: One-click **Cafe Central** demo (`₹1,650`, 4 items, 4 participants, 2 payers) that works immediately with or without a Gemini API key.

## Architecture

- `server.ts` — Express server hosting API endpoints and Vite middleware in development (port `3000`).
- `server/money.ts` — Exact `BigInt` paise arithmetic and Largest Remainder apportionment.
- `server/engine.ts` — Deterministic calculation engine, greedy settlement optimizer, and immutable command action reducer.
- `server/gemini.ts` — Server-side Gemini Vision receipt extraction and structured command interpretation using `ai.interactions.create` (`gemini-helium`), plus explicit local-demo fallback when `GEMINI_API_KEY` is unset.
- `server/schemas.ts` — Zod validation schemas for all API routes and structured actions.
- `server/demo.ts` — Preloaded Cafe Central demo fixture.
- `server/engine.test.ts` — Automated test suite (12 cases covering exact demo numbers, rounding, overrides, discounts, multi-payer corrections, and validation).
- `src/` — React 19 + TypeScript + Tailwind CSS + Framer Motion adaptive split-pane workspace.

## API Endpoints

- `GET /api/health`
- `POST /api/receipt/scan`
- `POST /api/expense/create`
- `POST /api/expense/receipt`
- `POST /api/expense/command`
- `POST /api/expense/allocate`
- `POST /api/expense/payments`
- `POST /api/expense/calculate`
- `POST /api/expense/settle`

## Running & Testing

```bash
npm install
npm test        # Runs all 12 deterministic calculation & settlement tests
npm run dev     # Starts full-stack HISAAB server on http://localhost:3000
npm run build   # Builds production frontend bundle
```

Configure `GEMINI_API_KEY` in `.env` (or Settings > Secrets) to enable live Gemini Vision receipt extraction and natural-language interpretation.
# Hisaab-personal
