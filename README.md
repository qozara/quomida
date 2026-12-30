# 🥗 Quomida: Mobile-First Privacy-Centric Macro Tracker

**Quomida** is an open-source, privacy-first, mobile-first calorie and macro tracking application designed for speed, regional food accuracy (specifically Latin American food & cuts), and total user data ownership.

It is part of the **Qozara** project portfolio (alongside [Quozen](https://github.com/qozara/quozen)).

---

## 📚 Architectural & Developer Documentation

All architectural decisions, product specifications, component blueprints, and persistence guides are maintained in the [`docs/`](./docs/README.md) directory:

- 💾 **[Persistence, Versioning & Migrations Guide](./docs/persistence-and-migrations.md)** — **Critical Architecture**: The 3-tier versioning model, dual independent migration engines (RxDB Local vs `@qozara/cloud-sync` Remote), automated backups, and developer playbook.
- 🏗️ **[Architecture Blueprint](./docs/ARCHITECTURE.md)** — Monorepo packages, RxDB schemas, BYOS flow, and sequence diagrams.
- ☁️ **[Google Drive & Sheets Connector](./docs/connectors/google-drive-sheets.md)** — Google OAuth configuration, dual spreadsheet model, dynamic mapping, and live E2E testing.
- 🛠️ **[Developer CLI Harness](./apps/cli/README.md)** — Terminal CLI for OAuth login/logout, domain calculations, and live E2E testing.
- 📋 **[Product Specification](./docs/PRODUCT_SPEC.md)** — Functional requirements, wireframe specs, regional datasets, and WCAG 2.2 accessibility.
- 📜 **[Architectural Decision Records (ADRs)](./docs/adr/README.md)** — MADR-standard records (0000 through 0035: RxDB, BYOS, Immutability, Yield Factors, ETL, Hybrid Symbolic + GenAI Escalation, Recovery UX, Dynamic Mapping, Dual Migrations, Hook Registry, Catalog Hydration).
- 🥗 **[ETL & Catalog Hydration Pipeline](./apps/etl-pipeline/README.md)** — Decoupled static dataset compiler, two-file delta synchronization, shift-left data sanitization, and infrastructure-agnostic CDN deployment.
- 👩‍💻 **[Contributing & TDD Guide](./docs/CONTRIBUTING.md)** — Developer workflow, running unit/E2E tests, and schema migrations.
- 🤖 **[AI Coding Agent Invariants](./AGENTS.md)** — Critical invariants, zero-vulnerability policy, and strict isolation rules.

---

## 🌟 Key Architecture Principles

1. **Local-First, Zero-Latency Storage**: Instant reads and writes with zero network latency. Full offline functionality out of the box using **RxDB (IndexedDB)**.
2. **BYOS (Bring Your Own Storage) & Storage Strategy Pattern**: Presentation and domain logic are decoupled from storage backends. Data is routed declaratively:
   - Application configuration (`user_settings`) persists as private JSON blobs in hidden cloud storage (e.g. Google Drive `appDataFolder`).
   - Personal transactional consumption history (`daily_logs`) syncs to private spreadsheets (`Quomida Daily Logs`) with auto-generated human-readable summary columns (`food_details_readonly`).
   - Master food catalogs (`base_ingredients`, `recipes`, `portions`) sync to separate, shareable spreadsheets (`Quomida Food Catalog`), allowing users to share custom ingredients with family or trainers without exposing private daily calorie records.
3. **Dual Migration Engines & Three-Tier Version Tracking**:
   - **Tier 1 (App Version)**: SemVer release + Git commit SHA.
   - **Tier 2 (Local DB Version)**: RxDB collection schema versioning with build-time validation (`validate-schemas.js`) and crash-proof emergency Dexie export (`DatabaseRecoveryScreen`).
   - **Tier 3 (Cloud Store Version)**: Cloud document versioning via `@qozara/cloud-sync` (`SchemaEngine`), tracked in Google Drive `appProperties` and hidden `_meta` / `_migrations` spreadsheet metadata.
4. **Dynamic Header Mapping & Non-Destructive Repair**:
   - Serializers map fields dynamically against row 1 headers (`row.headers`), making sync resilient to users reordering columns in Google Sheets.
   - If columns are missing or corrupted, background sync is automatically suspended, an automated Google Drive backup copy is created (`createBackup()`), and missing columns are appended non-destructively without erasing user data.
5. **Curated Latin American Food Engine**: Incorporates ARGENFOODS, LATINFOODS, and USDA datasets for regional meat cuts (*vacío*, *asado de tira*, *entraña*, *matambre*) and local ingredients (*palta*, *frutilla*, *choclo*).
6. **FAO/INFOODS Recipe Yield Modeling**: Models raw ingredient weights and cooking yield retention factors instead of arbitrary guesses.
7. **Historical Immutability**: Daily log entries snapshot macro values and food names at logging time so future recipe or portion changes never retroactively alter past nutrition history.

---

## 🏗️ Monorepo Structure

```
quomida/
├── packages/
│   ├── domain-core/      # Isomorphic TypeScript SDK: RxDB schemas, yield formulas, MealService & offline meal parser
│   ├── cloud-providers/  # Unified SyncAdapter, Composite strategy, @qozara/cloud-sync + @qozara/cloud-sync-google, Mock & Google Drive/Sheets
│   ├── ai-services/      # Optional GenAI escalation adapter (LlmRecipeDecomposer) built on @qozara/ai-client
│   └── i18n-locales/     # Centralized English & Spanish translation dictionaries
├── apps/
│   ├── webapp/           # React 19 + Vite + RxDB PWA with modern glassmorphic mobile UI
│   │   ├── src/generated/# [Git Ignored] Built-in catalog seed bundled physically into webapp
│   │   └── public/       # Static favicons and Vite app shell artifacts
│   ├── etl-pipeline/     # Regional food dataset ingestion & external catalog generator
│   │   ├── data/raw/     # [Git Ignored] Drop massive 13GB regional DB source files here
│   │   ├── data/temp/    # [Git Ignored] Ephemeral memory chunks and state logs
│   │   ├── data/examples/# Version-controlled baseline CSV templates for maintainers
│   │   └── dist-cdn/     # [Git Ignored] Generated catalog.sqlite VFS for CDN deployment
│   └── cli/              # Terminal CLI: domain testing, SQLite queries, Google OAuth login
├── docs/                 # Architecture blueprints, persistence guides, product spec, ADRs, and guides
└── AGENTS.md             # AI Agent rules & verification registry
```

---

## ☁️ Cloud Connectors

Quomida uses a Bring Your Own Storage (BYOS) architecture, allowing users to sync their local RxDB data to their personal cloud storage with total data ownership:

- **[Google Drive & Sheets](./docs/connectors/google-drive-sheets.md)**: Syncs raw configuration to private Drive app data and tabular data to dual Google Sheets (`Quomida Daily Logs` and `Quomida Food Catalog`) with `@qozara/cloud-sync-google` validation, dynamic header mapping, and automated safety backups.
- **[Mock Sync Adapter](./docs/connectors/mock-adapter.md)**: In-memory/local storage fallback used for offline local development and zero-config evaluations.

---

## 🚀 Quickstart (Local Development)

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Local Environment Variables

To properly build the web application, you must provide the URLs to your foundational system catalogs. We provide sample templates to get you started quickly:

```bash
# Create .env for the ETL pipeline (which builds the internal catalog)
cp apps/etl-pipeline/.env.example apps/etl-pipeline/.env
```
Inside `apps/etl-pipeline/.env`, set the variables to point to the local sample files:
```env
# Option 1: Use local sample CSV templates
SYSTEM_INGREDIENTS_URL="file://./data/examples/system_ingredients.csv"
SYSTEM_PORTIONS_URL="file://./data/examples/system_portions.csv"

# Option 2: Use a prebuilt, finalized system catalog (Bypasses CSV generation)
# PREBUILT_SYSTEM_CATALOG_URL="https://example.com/catalog_system.ndjson"
```
*Note: When deploying to Vercel or Cloudflare Pages, simply configure these exact same environment variables in your deployment dashboard, pointing to the raw URLs where you host your production CSVs or prebuilt catalog.*

### 3. Start Web Application

```bash
npm run dev
```

Open `http://localhost:3000` to launch the app. Out of the box, Quomida runs in offline zero-config mode with `MockSyncAdapter`.

### 3. Run Automated Test Suite

```bash
# Run unit & domain tests across all packages (Vitest)
npm run test

# Run build verification across all workspaces
npm run build

# Run security vulnerability audit (Zero-vulnerability policy)
npm audit
```

### 4. Maintainer Utility Scripts

We provide root-level aliases to easily manage the project without manually targeting workspaces:

```bash
# Check how the ETL catalogs are currently configured
npm run etl:show-catalog-setup

# Generate CSV templates from the OpenFoodFacts database
npm run etl:generate-system

# Upload compiled catalog artifacts to Cloudflare R2 (Preview or Prod)
npm run etl:upload:preview
npm run etl:upload:prod

# Clean all downloaded datasets and generated ETL files
npm run clean
```

### 5. CLI Google OAuth & Live E2E Testing

You can authenticate and test synchronization against real Google Drive / Sheets directly from the command line:

```bash
# 1. Start browser OAuth login and save credentials to ~/.quomida/credentials.json
npm run login --workspace=@quomida/cli

# 2. Run push/pull E2E tests against live Google Drive & Sheets
npm run test:e2e --workspace=@quomida/cli

# 3. Log out and clear credentials
npm run logout --workspace=@quomida/cli
```

---

## 📄 License

MIT License - free and open-source software built by Qozara.

## Local & Remote Catalog Architecture
Quomida uses the Unified Single-SQLite Local-First Architecture (ADR 0018):
- **System Data (Built-in & Full Offline Catalog):** On first run, Quomida seeds `catalog.sqlite` in the browser's Origin Private File System (OPFS) from the built-in compact `/system.sqlite` (240 KB, 965 items). When expanding to the complete 1.1M+ food database, `downloadWorker.ts` streams `catalog.sqlite.gz` directly into OPFS using atomic staging and SQLite header validation, querying locally with sub-millisecond FTS5 trigram fuzzy matching.
- **User Data (Custom Ingredients & Logs):** Stored in IndexedDB via RxDB for instant local reactivity and transparent BYOS synchronization with user-owned Google Drive & Sheets.


---

## Infrastructure & Deployment

Infrastructure for this project (Vercel project, custom domains, environment variable schema, and Cloudflare DNS) is managed declaratively in [`qozara/infra`](https://github.com/qozara/infra) under `stacks/quomida/` (powered by `modules/qozara-app`).

- **Domains:** `app.quomida.qozara.org` (preview: `preview.app.quomida.qozara.org`).
- **Env var values:** OpenTofu tracks variable names and targets only; set or rotate secret values via `vercel env add`.
- **Preview & production flow:** Push an open PR branch to `staging` (`git push --force-with-lease origin HEAD:refs/heads/staging`) to test on `preview.*`, merge to `main` after CI passes for production deployment, and use `vercel rollback` if a release needs to be reverted.
