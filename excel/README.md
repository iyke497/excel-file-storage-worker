# Excel Template Setup

## Sheet Layout

| A | B | C | D |
|---|---|---|---|
| **Row ID** | **Sub ID** | **Upload Link** | **File URL(s)** |
| 1 | Region5 | [📸 Upload](#) | (paste here) |
| 2 | Region2 | [📸 Upload](#) | (paste here) |
| ... | ... | ... | ... |

You can use one or more columns for the row ID. Multiple columns are concatenated in the hyperlink formula (see below).

## Step 1: Row IDs

Each row needs a unique identifier. Any approach works — the `rowid` parameter is just a string.

**Single cell** (row number):
```
=ROW()
```

**Two cells combined** (region + item):
```
Column A: 42
Column B: Region5
→ rowid in URL becomes: 42-Region5
```

**Static ID** (survives sorting):
```
=TEXT(ROW(), "0000")
```

## Step 2: Upload Hyperlink (Column C or equivalent)

```
=HYPERLINK("https://YOUR_WORKER.workers.dev/?rowid=" & A2 & "&token=YOUR_UPLOAD_TOKEN", "📸 Upload")
```

**With multiple row ID cells:**
```
=HYPERLINK("https://YOUR_WORKER.workers.dev/?rowid=" & A2 & "-" & B2 & "&token=YOUR_UPLOAD_TOKEN", "📸 Upload")
```

Replace:
- `YOUR_WORKER.workers.dev` with your deployed Worker URL
- `YOUR_UPLOAD_TOKEN` with the `UPLOAD_TOKEN` secret value

**Tip:** Store the token in a hidden cell (e.g., `Z1`) and reference it:
```
=HYPERLINK("https://YOUR_WORKER.workers.dev/?rowid=" & A2 & "&token=" & $Z$1, "📸 Upload")
```

Copy the formula down all rows.

## Step 3: File URL Column (Column D or equivalent)

Leave empty — users paste the URL(s) here after uploading.

- Single file: one URL per cell
- Multiple files: comma-separated list of URLs
- Revisit the link later to see past uploads before adding more

## Step 4: How Users Use It

1. Open the Excel file
2. Click the `📸 Upload` link for the row
3. Browser opens showing the row ID at the top
4. **Past uploads** for this row are shown above the drop zone with file-type icons and Copy buttons
5. Drag & drop or click to select files (PDFs, Word docs, images — any file type)
6. Click **Upload All** — each file uploads with a per-file status indicator
7. Results appear below with individual Copy buttons and a **Copy All** button
8. Switch back to Excel and paste into the File URL column

## Persistent Attribution

Uploads are stored per row ID in Cloudflare R2 + KV. Reopening the same row link shows all files ever uploaded for that row — no chance of pasting into the wrong cell.
