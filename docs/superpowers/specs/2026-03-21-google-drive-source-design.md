# Google Drive Video Source — Design Spec

## Overview

Replace the local filesystem (`videos/` folder) and CSV scheduler (`content_calendar.csv`) with Google Drive and Google Sheets as the video source and source of truth for the YouTube upload scheduler.

**Drive folder**: `1aTn20r9MdwqNTxMQ9sTAMBzx1K8drn6V` (flat structure, all video files)
**Sheet**: `1_v8apPQdmhS3BY8HOy402FWHQtwQSFYQm9r5jyABFnE`
**Channels**: 13 YouTube channels owned by a single shared Google account

> **Note on multi-channel uploads**: YouTube's `videos.insert` API has no `channelId` parameter — it always uploads to the channel associated with the OAuth token. Since all 13 channels share one Google account, each channel still requires its **own OAuth token file** (one per channel, e.g. `tokens/CH_01.json` through `tokens/CH_13.json`). The first run will require 13 one-time OAuth authorization flows to be completed. After that, the orchestrator loads the appropriate token per channel during fan-out.

---

## Architecture

```
Google Sheet (source of truth)
    │
    ├── Read pending rows via Sheets API
    ├── Channel = "ALL" → expand to all 13 channels
    ├── Channel = "CH_01,CH_03" → fan out to subset
    │
Google Drive (video source)
    │
    ├── Stream video file by File ID
    │
tokens/CH_01.json ... tokens/CH_13.json (one per channel)
    │
YouTube API (upload target)
    │
    ├── Per channel: load channel's OAuth token → uploadVideo()
    └── Update Status + UploadedTo via Sheets API
```

### Components

| File | Responsibility |
|------|----------------|
| `src/auth.js` | OAuth2 client; add Drive + Sheets scopes |
| `src/drive.js` (new) | Stream video file from Drive by File ID |
| `src/sheets.js` (new) | Read sheet rows; update `Status` and `UploadedTo` cells |
| `src/youtube.js` | No changes — already per-channel upload via `oauth2Client` |
| `src/index.js` | Orchestrator: read Sheet → fan out per-channel jobs → update Sheet |

---

## Sheet Schema

**Columns** (header row, row 1):

| Column | Google Sheets API Column Letter | Description |
|--------|------------------------------- |-------------|
| `FileId` | A | Google Drive **file ID** (e.g., `1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs`) — used to stream the video from Drive |
| `Channel` | B | `"ALL"` or comma-separated channel IDs (e.g., `"CH_01,CH_03,CH_07"`) |
| `Title` | C | YouTube video title |
| `Description` | D | YouTube video description |
| `Tags` | E | Comma-separated tags |
| `PublishDateTime` | F | Schedule time in Manila timezone (`yyyy-MM-dd HH:mm`) |
| `Status` | G | `Pending`, `Uploaded`, `Partial`, `Failed` |
| `UploadedTo` | H | Accumulated upload results — see parsing convention below |

### Status Values

- `Pending` — not yet processed (or partially processed with more channels remaining)
- `Uploaded` — all requested channels have been uploaded successfully
- `Partial` — some channels uploaded, some failed
- `Failed` — all channels failed (or video file not found / no valid channels)

### Channel IDs

Channel IDs are short string identifiers defined in config (e.g., `CH_01` through `CH_13`). These must match exactly between the Sheet and the configuration.

### UploadedTo Parsing Convention

`UploadedTo` entries use one of two formats:

- **Success**: bare channel ID, e.g. `CH_01`, `CH_03`
- **Failure with reason**: `CH_XX:reason`, e.g. `CH_05:quota_exceeded`, `CH_07:file_not_found`

The idempotency check parses `UploadedTo` as follows:
1. For each target channel, check if the bare channel ID appears anywhere in `UploadedTo`
2. If bare `CH_XX` is found → **skip** (already succeeded)
3. If bare `CH_XX` is **not** found but `CH_XX:reason` is found → **re-attempt** (transient failure, retry)
4. After retry, on success: bare `CH_XX` is added; on permanent failure: `CH_XX:quota_exceeded` or similar remains without a bare entry → treated as permanent in future runs only if paired with a bare success elsewhere (or implementation may re-attempt on every run — acceptable trade-off)

Example: `UploadedTo = "CH_01,CH_03:network_error,CH_05:quota_exceeded"`
- `CH_01` → skip (succeeded)
- `CH_03` → re-attempt (network error — transient)
- `CH_05` → re-attempt on next run (quota_exceeded — transient by default, admin can manually resolve)

> **Note**: The retry-vs-permanent distinction is based on the error `reason` string (e.g., `quota_exceeded` = likely permanent, `network_error` = transient). Implementations may use the HTTP status code for a more precise classification.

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
   b. Determine which channels still need upload: for each target channel, strip any `:reason` suffix and check if bare ID is in `UploadedTo`. If bare ID is absent → needs upload.
   c. If no channels remain → skip row (already done)
   d. Validate: get video file metadata from Drive (file must exist)
      - If file not found → set Status = "Failed", write Sheet, continue
   e. For each target channel (in parallel or sequential):
      - Load OAuth client with that channel's token file (`tokens/CH_XX.json`)
      - Upload to YouTube (same uploadVideo function)
      - On success: append bare channel ID (e.g., `CH_01`) to UploadedTo
      - On failure: append `CH_XX:reason` (e.g., `CH_01:quota_exceeded`) to UploadedTo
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
  'https://www.googleapis.com/auth/youtube',         // YouTube upload
  'https://www.googleapis.com/auth/drive.readonly',  // read video files from Drive
  'https://www.googleapis.com/auth/spreadsheets',    // read/write scheduler sheet
];
```

> **Drive scope note**: `drive.readonly` grants access to all Drive files accessible by the account. Since the shared Google account will only have access to the designated `DRIVE_FOLDER_ID`, this is scoped in practice by account permissions — not by the OAuth scope itself.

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
3. Map channel IDs to their OAuth token file path (`tokens/CH_XX.json`)

---

## Error Handling

| Error | Action |
|-------|--------|
| Video file not found in Drive (`404`) | `Status = "Failed"`, log, continue to next row |
| Drive API transient error (`403` rate limit, `500`, `503`) | Retry up to 3 times with exponential backoff |
| Drive API permanent error (`403` access denied to file) | `Status = "Failed"`, log, continue to next row |
| YouTube upload fails (retriable — `500`, `503`, `403` quota) | Retry up to 3 times with exponential backoff |
| YouTube upload fails (permanent — `400` bad request, `401` auth) | Append `"CH_XX:error_reason"` to `UploadedTo`, continue |
| Channel ID not in CHANNELS config | Log warning, skip row, set `Status = "Failed"` |
| Sheet write fails | Retry 3x with 1s backoff; log and continue if persistent |
| `PublishDateTime` invalid | Log error, mark `Status = "Failed"` |

### Partial Status Lifecycle

`Status = "Partial"` is set when at least one channel succeeded and at least one channel failed. On subsequent scheduler runs:
- Channels with bare IDs in `UploadedTo` are skipped
- Channels with only `CH_XX:reason` are re-attempted (transient errors retried)
- If all channels reach a terminal state (bare success or permanent failure), the row's `Status` is updated to `"Uploaded"` (all bare IDs) or remains `"Partial"` if some permanent failures remain

`Status = "Pending"` rows are always processed. `Status = "Uploaded"` and `Status = "Failed"` rows are skipped. |

> **Sheet write atomicity**: `Status` and `UploadedTo` are updated together in one batch call. If the batch write fails mid-write (e.g., partial `UploadedTo` written), the row will be picked up on the next run and re-processed for the missing channels.

---

## Modules

### `src/drive.js` (new)

```javascript
// Stream a video file from Drive by file ID
// Returns a Readable stream suitable for piping to YouTube's media body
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

- Add `drive.readonly` and `spreadsheets` scopes to `SCOPES`
- Add `getAuthenticatedClient(channelId)` — loads the OAuth client with credentials from `tokens/CH_XX.json` (one token file per channel)
- First-time auth for a new channel: runs the OAuth flow once, saves to the channel's token file

### `src/index.js` (modify)

- Replace CSV `readCSV` / `writeCSV` with Sheet equivalents
- Replace local `path.join(VIDEOS_DIR, row.Filename)` with `streamVideoFile(drive, row.FileId)`
- Add channel fan-out and `UploadedTo` accumulation logic (using the parsing convention above)
- Add `DRIVE_FOLDER_ID` and `SHEET_ID` env var validation
- Add per-channel token loading via `getAuthenticatedClient(channelId)`

### `src/youtube.js` (no changes)

`uploadVideo(oauth2Client, row, videoStream)` already accepts an `oauth2Client` and a video stream. The orchestrator passes the Drive file stream instead of a local file stream. Channel targeting is handled by the OAuth client passed in.

---

## Testing Strategy

- `tests/drive.test.js` — mock Drive API; verify streaming by File ID
- `tests/sheets.test.js` — mock Sheets API; verify row read, `UploadedTo` parsing, and cell update
- `tests/index.test.js` — extend existing; test `"ALL"` fan-out, idempotency, partial success
- Dry-run mode (`--dry-run`) preserved — logs what would happen without making API calls

---

## Out of Scope

- Moving videos out of Drive after upload
- Deleting Drive files after successful upload
- Re-updating video metadata after initial upload
- YouTube Studio integrations beyond upload
- Auto-detection of new files added to Drive (sheet-driven only)
- Setup of the 13 OAuth token files (done once during deployment via a setup script)
