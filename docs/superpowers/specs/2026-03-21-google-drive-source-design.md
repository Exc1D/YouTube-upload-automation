# Google Drive Video Source — Design Spec

## Overview

Replace the local filesystem (`videos/` folder) and CSV scheduler (`content_calendar.csv`) with Google Drive and Google Sheets as the video source and source of truth for the YouTube upload scheduler.

**Drive folder**: `1aTn20r9MdwqNTxMQ9sTAMBzx1K8drn6V` (flat structure, all video files)
**Sheet**: `1_v8apPQdmhS3BY8HOy402FWHQtwQSFYQm9r5jyABFnE`
**Channels**: 13 YouTube channels owned by a single shared Google account

---

## Architecture

```
Google Sheet (source of truth)
    │
    ├── Read pending rows via Sheets API
    ├── Channel = "ALL" → fan out to all 13 channels
    ├── Channel = "Ch1,Ch3" → fan out to subset
    │
Google Drive (video source)
    │
    ├── Stream video file by File ID
    │
YouTube API (upload target)
    │
    ├── Upload per channel (independent job)
    └── Update UploadedTo column via Sheets API
```

### Components

| File | Responsibility |
|------|----------------|
| `src/auth.js` | OAuth2 client; add Drive + Sheets scopes |
| `src/drive.js` (new) | List files in Drive folder; stream video file by ID |
| `src/sheets.js` (new) | Read sheet rows; update `Status` and `UploadedTo` cells |
| `src/youtube.js` | No changes — already per-channel upload via `oauth2Client` |
| `src/index.js` | Orchestrator: read Sheet → fan out per-channel jobs → update Sheet |

---

## Sheet Schema

**Columns** (header row, row 1):

| Column | Google Sheets API Column Letter | Description |
|--------|------------------------------- |-------------|
| `Filename` | A | Google Drive **file ID** (e.g., `1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs`) |
| `Channel` | B | `"ALL"` or comma-separated channel IDs (e.g., `"Ch1,Ch3,Ch7"`) |
| `Title` | C | YouTube video title |
| `Description` | D | YouTube video description |
| `Tags` | E | Comma-separated tags |
| `PublishDateTime` | F | Schedule time in Manila timezone (`yyyy-MM-dd HH:mm`) |
| `Status` | G | `Pending`, `Uploaded`, `Partial`, `Failed` |
| `UploadedTo` | H | Comma-separated channel IDs that have successfully received this video (e.g., `"Ch1,Ch3"`) |

### Status Values

- `Pending` — not yet processed (or partially processed with more channels remaining)
- `Uploaded` — all requested channels have been uploaded successfully
- `Partial` — some channels uploaded, some failed
- `Failed` — all channels failed (or video file not found / no valid channels)

### Channel IDs

Channel IDs are short string identifiers defined in config (e.g., `CH_01` through `CH_13`). These must match exactly between the Sheet and the configuration.

---

## Orchestrator Logic (`index.js`)

```
1. Load env vars: DRIVE_FOLDER_ID, SHEET_ID
2. Authenticate (single OAuth2 client for shared account)
3. Read all rows from Sheet (skip header row)
4. Filter rows where Status = "Pending" or Status = "Partial" AND UploadedTo is incomplete
5. For each row:
   a. Parse Channel field:
      - "ALL" → expand to full channel list [CH_01, CH_02, ..., CH_13]
      - "CH_01,CH_03" → parse as comma-separated list
   b. Determine which channels still need upload (not in UploadedTo)
   c. If no channels remain → skip row (already done)
   d. Validate: get video file metadata from Drive (file must exist)
      - If file not found → set Status = "Failed", write Sheet, continue
   e. For each target channel (in parallel or sequential):
      - Authenticate with that channel's credentials
      - Upload to YouTube (same uploadVideo function)
      - On success: append channel ID to UploadedTo
      - On failure: append "CH_XX:error_reason" to UploadedTo
   f. After all channels processed:
      - If UploadedTo contains no errors → Status = "Uploaded"
      - If UploadedTo contains some errors → Status = "Partial"
      - If no channels succeeded at all → Status = "Failed"
   g. Write Updated Status and UploadedTo back to Sheet
6. Repeat on next scheduled run (cron or manual)
```

### Idempotency

Re-running the scheduler will:
- **Not** re-upload to channels already in `UploadedTo` (safe to re-run)
- **Not** mark already-succeeded uploads as failed
- Only process remaining channels from the `Channel` list

### Parallelism

- Each channel upload is an independent job
- Can be run sequentially or with bounded parallelism (configurable)
- Failure in one channel does not affect other channels

---

## Auth Scopes

```javascript
const SCOPES = [
  'https://www.googleapis.com/auth/youtube',         // existing — YouTube upload
  'https://www.googleapis.com/auth/drive.readonly',  // new — read video files from Drive
  'https://www.googleapis.com/auth/spreadsheets',    // new — read/write scheduler sheet
];
```

---

## Configuration (`.env`)

```env
# Existing
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=...

# New
DRIVE_FOLDER_ID=1aTn20r9MdwqNTxMQ9sTAMBzx1K8drn6V
SHEET_ID=1_v8apPQdmhS3BY8HOy402FWHQtwQSFYQm9r5jyABFnE
```

---

## Channel Configuration

Channels are defined as a list in `src/index.js` (or a separate config file):

```javascript
const CHANNELS = [
  { id: 'CH_01', name: 'Channel One' },
  { id: 'CH_02', name: 'Channel Two' },
  // ... through CH_13
];
```

This list is used to:
1. Expand `"ALL"` to the full channel list
2. Validate channel IDs in the Sheet
3. Map channel IDs to OAuth credentials (though with a shared account, same tokens apply)

---

## Error Handling

| Error | Action |
|-------|--------|
| Video file not found in Drive | `Status = "Failed"`, log, continue to next row |
| YouTube upload fails (retriable) | Retry up to 3 times with exponential backoff |
| YouTube upload fails (permanent) | Append `"CH_XX:error_reason"` to `UploadedTo`, continue |
| Sheet write fails | Retry 3x with 1s backoff; log and continue if persistent |
| Invalid `Channel` value | Log warning, skip row, set `Status = "Failed"` |
| `PublishDateTime` invalid | Same as current behavior — log error, mark `Failed` |

---

## Modules

### `src/drive.js` (new)

```javascript
// List all video files in the shared Drive folder
export async function listVideosInFolder(drive, folderId) { ... }

// Stream a video file from Drive by file ID
export function streamVideoFile(drive, fileId) { ... }
```

### `src/sheets.js` (new)

```javascript
// Read all rows from the scheduler sheet
export async function readSheetRows(sheets, spreadsheetId) { ... }

// Update a specific cell
export async function updateCell(sheets, spreadsheetId, range, value) { ... }

// Batch update Status and UploadedTo after processing a row
export async function updateRowStatus(sheets, spreadsheetId, rowIndex, status, uploadedTo) { ... }
```

### `src/auth.js` (modify)

- Add `DRIVE_READONLY_SCOPE` and `SHEETS_SCOPE` to `SCOPES` array
- No other changes needed

### `src/index.js` (modify)

- Replace CSV `readCSV` / `writeCSV` with Sheet equivalents
- Replace local `path.join(VIDEOS_DIR, row.Filename)` with Drive stream
- Add channel fan-out and `UploadedTo` accumulation logic
- Add `DRIVE_FOLDER_ID` and `SHEET_ID` env var validation

### `src/youtube.js` (no changes)

`uploadVideo(oauth2Client, row, videoPath)` already accepts an `oauth2Client` — the channel is determined by which client is passed in. With a shared account and OAuth tokens, the same client works for all channels.

---

## Testing Strategy

- `tests/drive.test.js` — mock Drive API; verify file listing and streaming
- `tests/sheets.test.js` — mock Sheets API; verify row read and cell update
- `tests/index.test.js` — extend existing; test `"ALL"` fan-out, idempotency, partial success
- Dry-run mode (`--dry-run`) preserved — logs what would happen without making API calls

---

## Out of Scope

- Moving videos out of Drive after upload
- Deleting Drive files after successful upload
- Re-udating video metadata after initial upload
- YouTube Studio integrations beyond upload
- Per-channel OAuth token management (single shared account)
