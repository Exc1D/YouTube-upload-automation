# Design: YouTube CSV Auto-Uploader

**Date:** 2026-03-16
**Status:** Approved

---

## Overview

A Node.js CLI script that reads a `content_calendar.csv` spreadsheet, locates the corresponding `.mp4` files, and uploads them to YouTube via the YouTube Data API v3 as privately-scheduled videos. Run manually on demand.

---

## Tech Stack

- **Runtime:** Node.js (ES Modules)
- **YouTube API:** `googleapis`
- **CSV:** `csv-parser` (read), `csv-writer` (write)
- **Timezone:** `date-fns-tz`
- **Env vars:** `dotenv`

---

## Directory Structure

```
/youtube-auto-uploader
├── /src
│   ├── index.js       # Orchestrator — parses args, coordinates modules
│   ├── auth.js        # OAuth2 login, token caching, auto-refresh
│   ├── database.js    # CSV read/write, status filtering and updating
│   └── youtube.js     # Upload payload, timezone conversion, progress logging
├── /videos            # Drop .mp4 files here (gitignored — large binaries)
├── content_calendar.csv
├── tokens.json        # Cached OAuth2 tokens (gitignored)
├── .env               # API credentials (gitignored)
├── .gitignore         # Must include: tokens.json, .env, node_modules/, videos/
└── package.json
```

---

## package.json

Minimum required fields:

```json
{
  "type": "module",
  "scripts": {
    "start": "node src/index.js",
    "dry-run": "node src/index.js --dry-run"
  },
  "dependencies": {
    "csv-parser": "^3",
    "csv-writer": "^1",
    "date-fns": "^3",
    "date-fns-tz": "^3",
    "dotenv": "^16",
    "googleapis": "^140"
  }
}
```

`"type": "module"` is required for all ES Module syntax (`import`/`export`) used throughout the project.

---

## CSV Schema

| Column | Format | Example |
|---|---|---|
| `Filename` | exact filename in `/videos` | `etch-a-sketch-demo.mp4` |
| `Title` | string | `Etch-a-Sketch Demo` |
| `Description` | string | `A fun demo...` |
| `Tags` | comma-separated, quoted in CSV | `"coding,javascript,webdev"` |
| `PublishDateTime` | `YYYY-MM-DD HH:mm` (Asia/Manila) | `2026-03-20 18:00` |
| `Status` | `Pending` \| `Uploaded` \| `Failed` | `Pending` |

> Tags are quoted automatically when exporting from Google Sheets.
> `PublishDateTime` has no seconds in the CSV; seconds and milliseconds (`:00.000Z`) are appended during UTC conversion.
> `Status` is set manually by the user when adding new rows. The script only reads and updates it — it never creates new rows.

**PublishDateTime validation:** A row is considered invalid if `date-fns-tz` cannot parse the string or if the result is `Invalid Date`. Past dates are **not** an error — YouTube accepts them and schedules the video for immediate publishing. Only malformed strings trigger the `Failed` status.

---

## Data Flow

```
index.js
  ├── parse --dry-run flag from process.argv
  ├── auth.js → get authenticated OAuth2 client
  ├── database.js → read CSV, filter Status === "Pending"
  │
  ├── [no pending rows] → log "No pending uploads found" → exit
  │
  └── for each pending row:
        ├── verify .mp4 exists in /videos
        │     └── [missing, NOT dry-run] → log error, mark Failed, write CSV, skip
        │     └── [missing, dry-run]     → log warning only, skip (CSV unchanged)
        │
        ├── parse & validate PublishDateTime
        │     └── [invalid, NOT dry-run] → log error, mark Failed, write CSV, skip
        │     └── [invalid, dry-run]     → log warning only, skip (CSV unchanged)
        │
        ├── [--dry-run] → log preview (title, file, scheduled UTC time) → next row
        │
        └── youtube.js → upload to YouTube API
              ├── [success] → log OK line, mark Uploaded, write CSV
              └── [error]   → log error line, mark Failed, write CSV
```

**CSV write strategy:** All rows are held in memory after the initial read. After each video is processed, the full in-memory array is written back to `content_calendar.csv` (overwrite). The header row is always written as the first line.

**Dry-run:** The CSV is never modified during a `--dry-run`. Status remains `Pending` for all rows.

---

## Upload Payload

```js
// Resource metadata
const resource = {
  snippet: {
    title,
    description,
    tags: tagsString.split(',').map(t => t.trim()),
    categoryId: '22'  // People & Blogs — fixed default; not a CSV column
  },
  status: {
    privacyStatus: 'private',  // MUST be 'private' for publishAt to be honored
    publishAt: utcIsoString    // converted from Asia/Manila → UTC ISO 8601
  }
};

// Media body
const media = {
  mimeType: 'video/mp4',
  body: fs.createReadStream(videoFilePath)
};

// API call — part must list every top-level key present in requestBody
const fileSize = fs.statSync(videoFilePath).size;
const response = await youtube.videos.insert(
  { part: ['snippet', 'status'], requestBody: resource, media },
  {
    onUploadProgress: evt => {
      const pct = Math.round((evt.bytesRead / fileSize) * 100);
      process.stdout.write(`\rUploading... ${pct}%`);
    }
  }
);
```

> **Scheduling constraint:** `privacyStatus` must be `'private'` for `publishAt` to take effect. Setting it to `'public'` publishes immediately. YouTube automatically changes the video to `public` at the scheduled time — no second API call is needed.

> **Progress tracking:** Pass `onUploadProgress` as a second argument to `youtube.videos.insert`. This is the correct googleapis approach — do not use `.on('progress', ...)` which is not part of the public API.

---

## Error Handling

| Scenario | Terminal Log | CSV Status | During dry-run |
|---|---|---|---|
| Upload success | `[OK] Title — scheduled for <UTC time>` | `Uploaded` | N/A |
| Missing `.mp4` file | `[SKIP] filename.mp4 not found in /videos` | `Failed` | Log only, no CSV change |
| Invalid `PublishDateTime` | `[ERROR] Title — invalid PublishDateTime` | `Failed` | Log only, no CSV change |
| YouTube API error | `[ERROR] Title — <HTTP status>: <API error reason>` | `Failed` | N/A (no API call) |

For YouTube API errors, log the HTTP status code and the `error.errors[0].reason` field (e.g., `403: uploadLimitExceeded`).

`Failed` rows are **never automatically reset** — the user manually fixes the CSV and changes status back to `Pending`.

---

## Dry-Run Mode

```
node src/index.js --dry-run
```

Example output:
```
[DRY RUN] Would upload: "Etch-a-Sketch Demo"
  File:      etch-a-sketch-demo.mp4 ✓ exists
  Scheduled: 2026-03-20T10:00:00.000Z
  Tags:      coding, javascript, webdev
```

Missing files and invalid dates are logged as warnings. The CSV is not modified.

---

## Authentication Flow

**Required OAuth scope:**
- `https://www.googleapis.com/auth/youtube` — covers both upload and scheduling. This is a superset of `youtube.upload`; requesting only this scope is sufficient.

**Redirect URI:** `http://localhost:8080` (loopback with fixed port). The OOB copy-paste flow (`urn:ietf:wg:oauth:2.0:oob`) was deprecated by Google in October 2022 and fails for new projects.

> **Google Cloud Console setup:** Create an OAuth2 credential of type **Desktop app**. Register `http://localhost:8080` as an authorized redirect URI.

**Environment variables (`.env`):**
```
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=http://localhost:8080
```

**First-run auth flow:**
1. Script generates an OAuth2 authorization URL with `redirect_uri=http://localhost:8080`
2. Prints the URL and prompts the user to open it in a browser
3. `auth.js` starts a temporary `http.createServer` on port 8080
4. User grants access; Google redirects to `http://localhost:8080/?code=<auth_code>`
5. Server captures the `code` query parameter, closes itself, exchanges code for tokens
6. Tokens saved to `tokens.json`

**Subsequent runs:** tokens loaded from `tokens.json`. The `googleapis` OAuth2 client handles refresh automatically when a valid `refresh_token` is present in `tokens.json`.

**`googleapis` auth client setup (auth.js):**
```js
import { google } from 'googleapis';

const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

// Load cached tokens
oauth2Client.setCredentials(JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf-8')));

// Auto-save refreshed tokens
oauth2Client.on('tokens', (tokens) => {
  if (tokens.refresh_token) {
    fs.writeFileSync(TOKENS_PATH, JSON.stringify(tokens));
  }
});
```

**`tokens.json` path** — resolved relative to `auth.js` using `fileURLToPath` for cross-platform safety:
```js
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOKENS_PATH = path.resolve(__dirname, '../tokens.json');
```

---

## ES Module / CommonJS Notes

`csv-writer` is a CommonJS package. Use the default import and destructure:

```js
import csvWriterPkg from 'csv-writer';
const { createObjectCsvWriter } = csvWriterPkg;
```

Node's native CJS interop only guarantees the `default` export; named-export destructuring directly from the module specifier is not safe.
