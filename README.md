# OFA AI

[Open OFA](https://ofa-ai.vercel.app) · [Source](https://github.com/vikasprajapati-01/OFA-ai) · [Performance and recovery lab](docs/LAB.md)

OFA brings drafting, image editing and resume feedback into one workspace. Writers, creators and job seekers can keep their results together, reopen them on another device, rename them or remove them from history. Choose **Watch demo** on the homepage for a three-step example without signing in or submitting a document. The hosted version may differ from this checkout.

| Tools | Access |
| --- | --- |
| Article writer, blog titles, text-to-image | Ten cumulative free generations per user across these tools. Premium bypasses the free counter. |
| Background removal, single-object removal, PDF resume review | Premium |
| Private history, copy text, download images, plan management | Signed-in users |

## Architecture

The deployment uses separate Vercel projects for the Vite frontend and Express API. Standard requests complete synchronously. The only optional application service shown below is the history cache.

```mermaid
flowchart LR
    UI["React 19 · Vite · Tailwind CSS"] -->|sign-in and billing| Clerk
    UI -->|bearer token and request key| API["Node.js · Express 5"]
    API -->|verify session and seed legacy usage| Clerk
    API -->|reserve and settle| PG[(Neon PostgreSQL)]
    API -->|text and extracted PDF text| Gemini
    API -->|image prompt| Clipdrop
    API -->|upload and edit| Cloudinary
    UI -->|view and download| Cloudinary
    API -. optional history cache .-> Redis[(Redis)]
```

React Router handles navigation. Axios sends authenticated requests. React Markdown renders text on demand. The API uses the Neon HTTP driver, the [Gemini OpenAI-compatible endpoint](https://ai.google.dev/gemini-api/docs/openai), [Clipdrop](https://clipdrop.co/apis/docs/text-to-image), [Cloudinary transformations](https://cloudinary.com/documentation/eager_and_incoming_transformations), Multer and PDFParse. See the [frontend](frontend/package.json) and [backend](backend/package.json) manifests.

### Authentication and generation

1. Clerk manages sign-in and subscriptions. The [pricing table](https://clerk.com/docs/react/reference/components/billing/pricing-table) on the homepage and `/plans` uses user billing. Checkout returns to `/ai`. The workspace refreshes its token on entry and refocus. The [API](backend/middleware/auth.js) verifies the session, checks the authorized origin and evaluates `user:premium` before accepting premium uploads.
2. The API limits requests per user or anonymous IP, validates the input and [reserves usage](backend/services/operations.js). PostgreSQL tracks `user_usage`, `operations` and `creations`. Missing free counters start from legacy Clerk metadata. Existing counts take precedence.
3. Each form submission sends an `Idempotency-Key`. Within a user, the key identifies a receipt bound to the tool, input and mode. Reservation inserts the receipt and conditionally increments usage in one transaction. Provider work runs outside the transaction. A successful save completes the receipt and inserts one creation atomically. A failed reservation consumes nothing. A failed operation releases its own slot at most once.
4. A retry with the same key can return the saved result. A conflicting or in-progress synchronous request returns 409. A failed or deleted result returns 410. Reuse the key after a timeout or uncertain response. A confirmed failure includes `operationFailed: true`. The browser retains keys only on the current form. Clients omitting the key start a new operation each time.
5. A reservation or free usage read reclaims synchronous operations pending for over five minutes. Late saves cannot revive them. Deleting a result leaves its receipt and usage intact. Successful changes invalidate the optional user-specific cache. Version checks prevent stale refills. Cache errors fall back to SQL and missed invalidations can leave stale entries until expiry.

### API reference

Authenticated routes return JSON with `success` and data or a safe message. Use JSON except for multipart uploads. Failures include 401 for missing sessions, 403 for plan or quota denial, 413 for oversized bodies and 429 with retry guidance for throttling.

| Method and path | Input or result |
| --- | --- |
| POST `/api/ai/generate-article` or `/api/ai/generate-blog-title` | `prompt` of 1–4,000 characters including length or category |
| POST `/api/ai/generate-image` | `prompt` of up to 1,000 characters including style |
| POST `/api/ai/remove-image-bg` or `/api/ai/remove-image-object` | Multipart `image` (PNG, JPEG, WebP), plus single-word `object` for removal |
| POST `/api/ai/review-resume` | Multipart `resume` with selectable PDF text. Up to ten pages and 20,000 extracted characters |
| GET `/api/user/usage` | Plan, free limit and consumed slots including reservations |
| GET `/api/user/get-user-creations` | `limit` 1–100 (default 50), nonnegative `offset`. Newest first, ordered by timestamp and ID. Text bodies load separately. |
| GET `/api/user/get-creation/:id` | Owned content or 404 |
| PATCH or DELETE `/api/user/creations/:id` | Rename with `title` of 1–120 characters or delete the owned history row |

## Local development

Use a recent Node 22 release (22.13 or later) and npm. The normal application needs development service accounts. Generation and media operations may incur charges. For an offline provider simulation use the [Docker lab](#optional-docker-lab).

```sh
npm --prefix backend ci
npm --prefix frontend ci
```

Copy each example to `.env` in its own directory if absent. Use the same Clerk instance for both projects. Enable user billing and publish the Free and Premium plans with the paid slug `premium`. Configure redirects, sign-in methods, price and billing interval in Clerk.

| Configuration | Variables |
| --- | --- |
| [Browser build](frontend/.env.example) | `VITE_CLERK_PUBLISHABLE_KEY` and `VITE_BASE_URL=http://localhost:3000` (origin only, without `/api`) |
| [API](backend/.env.example) | `DATABASE_URL`, `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `GEMINI_API_KEY`, `CLIPDROP_API_KEY`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` |
| API options | `PORT` defaults to 3000, `GEMINI_MODEL` to `gemini-2.5-flash` and `RATE_LIMIT_PER_MIN` to 60. Set `FRONTEND_ORIGIN` for a custom browser origin. `ENABLE_DB_HEALTH=true` enables authenticated timing diagnostics in development. |
| Optional cache | Set `REDIS_URL` for a dedicated cache. `CACHE_TTL_SECONDS` defaults to 30. `CACHE_ENABLED=false` disables it. |

### Database setup and upgrades

Start with `npm --prefix backend run db:check`. This reads catalogs only. Skip migration if the target is ready. Missing `title` (42703) or `reserve_operation` (42883) can indicate the older schema.

1. Review [001_operations.sql](backend/migrations/001_operations.sql) for a new database or an upgrade. Confirm the branch, database and role. Rehearse on a copy, verify a restore point, pause writes and let active requests finish. Adding the unique relationship can lock the history table.
2. Execute the complete transaction as schema owner in the Neon SQL editor or use `psql` with `PGSERVICE` pointing at a [direct connection](https://neon.com/docs/connect/connection-pooling). It preserves history, IDs and counters and adds nullable fields, receipts, indexes and four functions. The lab guard is separate.
3. [verify.sql](backend/migrations/verify.sql) should return zero rows. Check the application role too. The query lists required privileges. Investigate partial schemas before retrying.

```sh
psql -X -v ON_ERROR_STOP=1 -f backend/migrations/001_operations.sql
psql -X -v ON_ERROR_STOP=1 -f backend/migrations/verify.sql
npm --prefix backend run db:check
```

Roll back an uncommitted failed transaction. After commit, drain writes and reconcile pending receipts before reverting application code. Keep additive objects for replay protection. Restore data to a separate branch if necessary. Avoid mixing API versions that account differently.

### Start the application

Run these commands in separate terminals from the repository root, then open http://localhost:5173.

```sh
npm --prefix backend run server
npm --prefix frontend run dev
```

## Optional Docker lab

Docker Compose runs PostgreSQL 16, Redis 7, NGINX, the API and a BullMQ worker with synthetic identities and simulated providers. The API and worker use an internal network. No development keys are required. Use disposable project names and synthetic inputs only.

```sh
docker compose -p ofalab config --quiet
docker compose -p ofalab up -d --build nginx worker
npm --prefix frontend run lab
```

Open http://127.0.0.1:5190. The local frontend substitutes Clerk and proxies to loopback port 8080. Start with `LAB_PLAN=premium` to test uploads. Production builds omit this proxy and the background job control.

In the lab, POST `/api/queue/generate-article` or `/api/queue/generate-blog-title` returns 202 and a job ID after PostgreSQL accepts the prompt. Poll `GET /api/queue/jobs/:id` as its owner. A worker retries failures and reconciles missing Redis jobs against pending receipts. Delivery can repeat, including provider work before a commit. A committed result survives loss of the worker acknowledgement.

Stop the frontend and use `docker compose -p ofalab down -v` to discard **only that disposable project's volumes**. See the [lab guide](docs/LAB.md) for scaling, k6, Prometheus, Grafana and recovery drills.

## Verification

Use a separate test project so an independent worker cannot consume test jobs. The backend suite creates a disposable upgrade database, signs local Clerk test sessions and substitutes local database transport and provider responses. The production isolation check needs local k6. Browser tests block external requests.

```sh
docker compose -p ofatests run --build --rm app npm test
docker compose -p ofatests down -v
npm --prefix backend run test:unit
node loadtest/production-check.mjs
cd frontend
npx playwright install chromium
npm run lint
npm test
npm run build
```

With the separate lab running and port 5190 free, run `npm run test:lab` from `frontend` for the browser-to-worker journey. `CHROMIUM_PATH` can select an installed browser. [CI](.github/workflows/ci.yml) runs backend, isolation, smoke, lint, browser and build checks.

## Performance

All generation timings below use simulated providers on a shared Windows laptop. They measure application behavior under synthetic load. Real provider latency, quotas and production capacity remain unknown.

| Experiment | Result |
| --- | --- |
| [Release checks](docs/LAB.md#release-checks), two APIs, 60 seconds each | 400 scheduled starts/s completed 24,001 requests with zero errors or drops, 383.99/s including drain. At 500/s, 29,952 completed without errors and 49 starts dropped. |
| [December 30 paired trials](docs/LAB.md#paired-backend-trials), three runs per condition | Two-API cached history p95 fell from 7.27 to 5.39 ms at 60 reads/s. One-API cached p95 rose from 5.21 to 5.61 ms. Durable queue acceptance at concurrency 8 rose from 6.24 to 11.60 ms. Completion p95 was 443.17 ms. |
| [Paired frontend builds](docs/LAB.md#production-builds-and-browser-trials) | Entry JS fell from 619.86 to 457.71 kB (26.2%). The release check produced 457.88 kB. Deferring Markdown slowed the first mobile detail open. |
| [Earlier measurements](docs/LAB.md#results) | The historical region experiment reduced median Vercel-to-Neon round trip from 225 to 3 ms. The older capacity and soak tests used different workloads. |

The [original December 30 run](docs/lab-2026-12-30.jsonl) recorded 30,000 completions at 500 starts/s without drops. The repeat above shows why a single run cannot establish a sustainable ceiling. See the [December 29 samples and plans](docs/lab-2026-12-29.jsonl) for earlier evidence.

## Deployment and operations

1. Use separate Vercel projects rooted at [backend](backend/vercel.json) and [frontend](frontend/vercel.json). The [Express entry](backend/server.js) exports the app and bundles the readiness SQL. Build the Vite project with `npm run build` and serve `dist`. Verify SPA rewrites on direct visits to `/plans` and `/ai/*`.
2. Supply server settings at runtime and browser settings at build time. Use live Clerk keys in production and isolate preview credentials, data, billing and origins. Set `FRONTEND_ORIGIN` to the exact HTTPS UI origin without a trailing slash and `VITE_BASE_URL` to the HTTPS API origin. Keep database credentials out of the frontend project. Leave simulation, queue, metrics and development diagnostics unset.
3. Place the API near Neon. Check [Vercel function limits](https://vercel.com/docs/functions/limitations), writable temporary storage and duration against upload, provider and settlement time. Text requests have a 60-second SDK timeout without automatic retries. Clipdrop has a 65-second cancellation deadline and Cloudinary uploads a 45-second timeout. Production caps files at 4 MiB to leave multipart overhead. Development accepts 5 MiB PDFs and 10 MiB images.
4. Verify the target schema and release the API before the UI. `GET /` checks liveness. `GET /ready` returns `{"ok":true}` or a 503 with `ok` false, caching database readiness for ten seconds. Match `X-Request-Id` to structured request and operation events. Monitor errors, timeouts, throttling and unresolved reservations. Lab dashboards are separate from production monitoring.
5. Verify session restoration, plan changes, history ownership, provider entitlements and media delivery with authorized test accounts before public launch.

### Clerk on the OFA production domain

On `ofa-ai.vercel.app`, [ClerkProvider](frontend/src/main.jsx) loads Clerk through `/__clerk`. The [Vercel rewrite](frontend/vercel.json) sends those requests to the [server proxy](backend/middleware/clerkProxy.js) before the SPA fallback. The Clerk secret stays on the API server. Preview and local builds use Clerk directly.

1. Set the backend Production variable `FRONTEND_ORIGIN=https://ofa-ai.vercel.app`. Use the same production Clerk instance for the API and UI.
2. Deploy the backend first, then the frontend. In Clerk, select **Production → Domains → Frontend API → Set proxy configuration** and verify `https://ofa-ai.vercel.app/__clerk`. See [Clerk's proxy guide](https://clerk.com/docs/guides/dashboard/dns-domains/proxy-fapi).
3. Check that `/__clerk/npm/@clerk/clerk-js@6/dist/clerk.browser.js` serves JavaScript. Test `/login`, `/ai` and `/plans` in a signed-out browser. If the deployment domains change, update the host check, rewrite, frontend origin and Clerk configuration together.

### Known limitations

Rate limiting is per process. Shared production quotas for provider spend and abuse prevention need additional controls. Receipt retention, inactive-account recovery, alerting and backups require operational policies. File signatures provide preliminary validation. Hard termination can bypass temporary cleanup. Resume feedback can contain personal data. Cloudinary links may be public, and deleting a creation does not delete remote media. Review delivery restrictions, orphan cleanup and PDF isolation before accepting sensitive content.

## License

No repository-wide open-source license has been declared. Rights remain with the copyright holder.
