# File Uploader

Web app for uploading files from Excel rows. Single Cloudflare Worker that serves the UI, stores files in R2, and persists upload history in KV for per-row attribution.

## Architecture

```
Excel hyperlink
  │
  ▼
GET /?rowid=42&token=xxx    ──►  Worker serves HTML UI
  │                                │
  │                                ├─ JS calls GET /history ──► reads UPLOAD_KV
  │                                │   Shows past uploads for this row
  │                                │
  ▼                                ▼
POST /upload?token=xxx       ──►  Worker stores file in UPLOAD_BUCKET (R2)
  │                                │
  │                                ├─ Key: uploads/<rowid>/<timestamp>-<name>
  │                                ├─ Writes entry to UPLOAD_KV (upload:<rowid>)
  │                                │
  ▼                                ▼
GET /file/<rowid>/<ts>-<name> ──►  Worker streams file from R2
  │
  ▼
User copies URL → pastes into Excel
```

## Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/` | none | Serves the upload page (HTML) |
| `GET` | `/history?rowid=X&token=Y` | token | Past uploads for this row |
| `POST` | `/upload?token=Y&rowid=X` | token | Upload file to R2, record in KV |
| `GET` | `/file/<path>` | none | Serve stored files from R2 |

## KV Schema

```
upload:<rowid> → [{ url, filename, size, timestamp }, ...]
```

## R2 Schema

```
uploads/<rowid>/<timestamp>-<filename> → file binary
```

## Prerequisites

- [Node.js](https://nodejs.org/) 18+
- [Cloudflare account](https://dash.cloudflare.com/sign-up) (free) with R2 enabled

## Setup & Deploy

```bash
cd imgbb
npm install
npx wrangler login

# Create the R2 bucket (one-time, after enabling R2 in Dashboard)
npx wrangler r2 bucket create imgbb-uploads

# Set production secret
npx wrangler secret put UPLOAD_TOKEN

# Deploy
npm run deploy
```

After deploy, your app will be live at `https://imgbb-uploader.YOUR_SUBDOMAIN.workers.dev`.

## Local Development

```bash
# Edit .dev.vars with a dev token:
# UPLOAD_TOKEN=dev-token-123

npm run dev
```

Opens at http://localhost:8787.

## Multi-Row ID Support

The `rowid` parameter is just a string. Concatenate multiple cells in Excel with `&`:

```
=HYPERLINK("https://.../?rowid=" & B2 & "-" & C2 & "&token=...", "📸 Upload")
```

This produces `rowid=42-Region5`, stored and queried as a single key.

## Usage Flow

1. Open Excel, click the Upload link for a row
2. Page loads showing the row ID badge at the top
3. **Previous uploads** for this row appear above the drop zone with file-type icons and Copy buttons
4. Drag & drop or click to select multiple files (PDFs, Word docs, images, etc.)
5. Click **Upload All** — uploads files sequentially with per-file status
6. New uploads appear in the results section and are saved to R2 + KV
7. Copy individual URLs or click **Copy All** (comma-separated)
8. Paste back into Excel
9. Reopen the link later — all past uploads are still visible

## Backend Monitoring

```bash
# Watch live logs (rowid, filename, success/failure)
npx wrangler tail

# List all stored row keys
npx wrangler kv key list --namespace-id=d207bdf8f2d9400199b7c3dbde88ba69 --prefix=upload:

# View a specific row's upload history
npx wrangler kv key get --namespace-id=d207bdf8f2d9400199b7c3dbde88ba69 "upload:42"

# Cloudflare Dashboard
# dash.cloudflare.com → Workers & Pages → imgbb-uploader → KV / Logs / R2
```

## Free Tier Limits (projected usage: 401 rows × 4 files)

| Resource | Free Limit | Project Usage |
|---|---|---|
| R2 storage | 10 GB/month | ~2–5 GB |
| R2 Class A ops (writes) | 1,000,000/month | ~1,600 |
| R2 Class B ops (reads) | 10,000,000/month | ~3,000 |
| KV storage | 1 GB | ~1 MB |
| KV reads/month | 10,000,000 | ~1,000 |
| KV writes/month | 1,000,000 | ~1,600 |
| Worker requests/day | 100,000 | ~2,500 |

Zero cost for the entire project.

## Security

- Files are stored in R2, accessed only through Worker (no public bucket)
- Uploads require a shared token (passed as query param)
- Token is visible in Excel hyperlinks — use only for internal/team use
- Set a strong, random UPLOAD_TOKEN

## Takedown

When done (1–2 weeks):

```bash
npx wrangler delete
npx wrangler r2 bucket delete imgbb-uploads
```

## Excel Integration

See `excel/README.md` for Excel formula and template setup.
