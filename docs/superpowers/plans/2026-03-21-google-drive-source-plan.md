# Google Drive Video Source — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the local filesystem + CSV scheduler with Google Drive (video source) and Google Sheets (source of truth), supporting upload to 13 YouTube channels via per-channel OAuth token files.

**Architecture:** A new `src/sheets.js` module reads rows from the scheduler Sheet via the Google Sheets API. A new `src/drive.js` module streams video files from Drive by File ID. `src/index.js` is rewritten as the orchestrator: it fans out upload jobs per channel (loading each channel's token from `tokens/CH_XX.json`), accumulates results in an `UploadedTo` column, and updates `Status` after each row.

**Tech Stack:** Node.js ESM, `googleapis`, `@googleapis/drive`, `@googleapis/sheets`, `node:test` (built-in), `dotenv`, `csv-parser`, `csv-writer`

---

## File Map

| File | Action | Responsibility |
|------|--------|----------------|
| `src/auth.js` | Modify | Add Drive/Sheets scopes; add `getClientForChannel(channelId)` |
| `src/drive.js` | Create | `streamVideoFile(drive, fileId)` — returns Readable stream |
| `src/sheets.js` | Create | `readSheetRows()`, `updateRow()` |
| `src/youtube.js` | Modify | `uploadVideo()` — accept Readable stream as `videoBody` param |
| `src/index.js` | Rewrite | Orchestrator: Sheet read → fan-out → Drive stream → Sheet write |
| `.env.example` | Modify | Add `DRIVE_FOLDER_ID`, `SHEET_ID` |
| `tokens/` | Create | Directory for per-channel token files (`CH_01.json` … `CH_13.json`) |
| `tests/drive.test.js` | Create | Test `streamVideoFile` with mocked Drive API |
| `tests/sheets.test.js` | Create | Test `readSheetRows`, `updateRow`, `UploadedTo` parsing |
| `tests/index.test.js` | Modify | Test orchestrator fan-out, idempotency, partial success |

---

## Phase 1: Foundation — Auth and Drive/Sheets clients

### Task 1: Extend `src/auth.js` for per-channel tokens and new scopes

**Files:**
- Modify: `src/auth.js`

- [ ] **Step 1: Write the failing test**

```javascript
// tests/auth.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getClientForChannel, TOKENS_DIR } from '../src/auth.js';
import { readFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const testTokensDir = './test-tokens';

test('getClientForChannel loads token file for known channel', async () => {
  // create test token file
  mkdirSync(testTokensDir, { recursive: true });
  const tokenFile = join(testTokensDir, 'CH_99.json');
  const fakeTokens = { access_token: 'test', refresh_token: 'test', expiry_date: Date.now() + 3600000 };
  writeFileSync(tokenFile, JSON.stringify(fakeTokens));
  try {
    const client = await getClientForChannel('CH_99');
    assert.ok(client.credentials.access_token);
  } finally {
    rmSync(testTokensDir, { recursive: true });
  }
});
```

- [ ] **Step 2: Run test to verify it fails**
```
node --test tests/auth.test.js
```
Expected: FAIL — `getClientForChannel` not exported

- [ ] **Step 3: Implement `getClientForChannel` in auth.js**

In `src/auth.js`, after `getAuthenticatedClient()`:
```javascript
import { mkdirSync, readFileSync, existsSync, writeFile } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const TOKENS_DIR = join(__dirname, '../tokens');

const SCOPES = [
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
];

export function getClientForChannel(channelId) {
  const tokenPath = join(TOKENS_DIR, `${channelId}.json`);
  const oauth2Client = createOAuth2Client();
  if (existsSync(tokenPath)) {
    const tokens = JSON.parse(readFileSync(tokenPath, 'utf-8'));
    oauth2Client.setCredentials(tokens);
  }
  return oauth2Client;
}
```

Also add a helper to ensure the tokens directory exists and a `saveTokens` function that writes to `tokens/CH_XX.json`.

```javascript
export async function saveTokens(channelId, tokens) {
  if (!existsSync(TOKENS_DIR)) mkdirSync(TOKENS_DIR, { recursive: true });
  const tokenPath = join(TOKENS_DIR, `${channelId}.json`);
  await writeFile(tokenPath, JSON.stringify(tokens, null, 2));
}
```

- [ ] **Step 4: Run test to verify it passes**
```
node --test tests/auth.test.js
```
Expected: PASS

- [ ] **Step 5: Commit**
```bash
git add src/auth.js tests/auth.test.js
git commit -m "feat: add per-channel getClientForChannel and new OAuth scopes"
```

---

### Task 2: Create `src/drive.js`

**Files:**
- Create: `src/drive.js`
- Create: `tests/drive.test.js`

- [ ] **Step 1: Write the failing test**

```javascript
// tests/drive.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { streamVideoFile } from '../src/drive.js';

test('streamVideoFile returns a Readable stream', () => {
  const mockDrive = {
    files: {
      get: (params) => ({
        data: { name: 'vid.mp4' },
        createReadStream: () => 'mock-stream',
      }),
    },
  };
  const result = streamVideoFile(mockDrive, 'test-file-id');
  assert.equal(result, 'mock-stream');
});

test('streamVideoFile throws when file not found (404)', () => {
  const mockDrive = {
    files: {
      get: () => {
        const err = new Error('Not Found');
        err.code = 404;
        throw err;
      },
    },
  };
  assert.throws(() => streamVideoFile(mockDrive, 'nonexistent'), /not found/i);
});
```

- [ ] **Step 2: Run test to verify it fails**
```
node --test tests/drive.test.js
```
Expected: FAIL — `streamVideoFile` not exported

- [ ] **Step 3: Write minimal implementation**

```javascript
// src/drive.js
import { google } from 'googleapis';

export function streamVideoFile(drive, fileId) {
  try {
    const response = drive.files.get({
      fileId,
      alt: 'media',
    });
    return response.data;
  } catch (err) {
    if (err.code === 404) {
      throw new Error(`Drive file not found: ${fileId}`);
    }
    throw err;
  }
}

export function createDriveClient(auth) {
  return google.drive({ version: 'v3', auth });
}
```

- [ ] **Step 4: Run test to verify it passes**
```
node --test tests/drive.test.js
```
Expected: PASS

- [ ] **Step 5: Commit**
```bash
git add src/drive.js tests/drive.test.js
git commit -m "feat: add drive module for streaming video files by File ID"
```

---

### Task 3: Create `src/sheets.js`

**Files:**
- Create: `src/sheets.js`
- Create: `tests/sheets.test.js`

The Sheet column layout (A–H):
```
A: FileId   B: Channel   C: Title   D: Description   E: Tags
F: PublishDateTime   G: Status   H: UploadedTo
```
Row index in Sheets API is 1-based. Row 1 is the header. Data starts at row 2.

- [ ] **Step 1: Write the failing test**

```javascript
// tests/sheets.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRow, buildStatusUpdate, parseUploadedTo } from '../src/sheets.js';

test('parseUploadedTo returns array of channel IDs and failures', () => {
  assert.deepEqual(parseUploadedTo('CH_01,CH_03:network_error,CH_05:quota_exceeded'),
    [
      { channelId: 'CH_01', succeeded: true },
      { channelId: 'CH_03', succeeded: false, reason: 'network_error' },
      { channelId: 'CH_05', succeeded: false, reason: 'quota_exceeded' },
    ]);
});

test('parseUploadedTo handles empty string', () => {
  assert.deepEqual(parseUploadedTo(''), []);
});

test('parseUploadedTo handles undefined', () => {
  assert.deepEqual(parseUploadedTo(undefined), []);
});

test('buildStatusUpdate returns correct Sheets batch values structure', () => {
  const result = buildStatusUpdate(5, 'Partial', 'CH_01,CH_03:network_error');
  assert.equal(result.G, 'Partial');
  assert.equal(result.H, 'CH_01,CH_03:network_error');
});
```

- [ ] **Step 2: Run test to verify it fails**
```
node --test tests/sheets.test.js
```
Expected: FAIL — functions not exported

- [ ] **Step 3: Write implementation**

```javascript
// src/sheets.js
import { google } from 'googleapis';

export const SHEETS_COLUMNS = {
  fileId: 'A',
  channel: 'B',
  title: 'C',
  description: 'D',
  tags: 'E',
  publishDateTime: 'F',
  status: 'G',
  uploadedTo: 'H',
};

export function parseUploadedTo(value) {
  if (!value) return [];
  return value.split(',').map((entry) => {
    const [channelId, ...reasonParts] = entry.trim().split(':');
    return {
      channelId,
      succeeded: !reasonParts.length,
      reason: reasonParts.join(':') || undefined,
    };
  });
}

export function parseRow(row, rowIndex) {
  // row is keyed by column header name from Sheets API
  return {
    rowIndex,         // 1-based Sheets row index
    fileId: row['FileId'] || row[SHEETS_COLUMNS.fileId],
    channel: row['Channel'] || row[SHEETS_COLUMNS.channel],
    title: row['Title'] || row[SHEETS_COLUMNS.title],
    description: row['Description'] || row[SHEETS_COLUMNS.description],
    tags: row['Tags'] || row[SHEETS_COLUMNS.tags],
    publishDateTime: row['PublishDateTime'] || row[SHEETS_COLUMNS.publishDateTime],
    status: row['Status'] || row[SHEETS_COLUMNS.status],
    uploadedTo: row['UploadedTo'] || row[SHEETS_COLUMNS.uploadedTo],
  };
}

export function buildStatusUpdate(rowIndex, status, uploadedTo) {
  // Returns a map of column letter -> value for batch update
  return {
    [SHEETS_COLUMNS.status]: status,
    [SHEETS_COLUMNS.uploadedTo]: uploadedTo,
  };
}

export function createSheetsClient(auth) {
  return google.sheets({ version: 'v4', auth });
}

export async function readSheetRows(sheets, spreadsheetId, sheetName = 'Sheet1') {
  const range = `${sheetName}!A:H`;
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range,
    valueRenderOption: 'UNFORMATTED_VALUE',
  });
  const rows = response.data.values || [];
  if (rows.length < 2) return []; // no data rows

  const [header, ...dataRows] = rows;
  return dataRows.map((row, idx) => {
    const keyed = {};
    header.forEach((col, i) => { keyed[col] = row[i] ?? ''; });
    return parseRow(keyed, idx + 2); // +2: idx is 0-based, +1 for header, +1 for 1-based row
  });
}

export async function updateRowStatus(sheets, spreadsheetId, rowIndex, status, uploadedTo, sheetName = 'Sheet1') {
  const statusRange = `${sheetName}!G${rowIndex}`;
  const uploadedToRange = `${sheetName}!H${rowIndex}`;
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    resource: {
      data: [
        { range: statusRange, values: [[status]] },
        { range: uploadedToRange, values: [[uploadedTo]] },
      ],
      valueInputOption: 'USER_ENTERED',
    },
  });
}
```

- [ ] **Step 4: Run test to verify it passes**
```
node --test tests/sheets.test.js
```
Expected: PASS

- [ ] **Step 5: Commit**
```bash
git add src/sheets.js tests/sheets.test.js
git commit -m "feat: add sheets module for reading and updating scheduler sheet"
```

---

## Phase 2: Core Logic — youtube.js stream support and index.js orchestrator

### Task 4: Update `src/youtube.js` to accept a Readable stream

**Files:**
- Modify: `src/youtube.js`

The existing `uploadVideo` uses `createReadStream(videoPath)`. We need it to also accept a `Readable` stream directly so the orchestrator can pass a Drive stream.

- [ ] **Step 1: Write the failing test**

```javascript
// tests/youtube-stream.test.js  (new)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadVideo } from '../src/youtube.js';
import { Readable } from 'node:stream';

// uploadVideo accepts { body: Readable } as third argument
test('uploadVideo accepts a Readable stream as videoBody', async () => {
  const fakeStream = Readable.from(['fake video data']);
  const fakeClient = { credentials: {} };
  const row = { Title: 'T', Description: 'D', Tags: '', PublishDateTime: '2026-03-20 18:00' };

  // Mock google.youtube to return immediately without real upload
  const originalGoogle = await import('googleapis');
  const mockVideosInsert = () => ({
    media: () => ({ body: fakeStream }),
  });

  // The existing code path uses createReadStream(videoPath).
  // We need to make it also accept a stream directly.
  // Test the new behavior: passing { body: stream }
  const result = await uploadVideo(fakeClient, row, { body: fakeStream });
  assert.ok(result); // no-op with mock
});
```

> **Note**: This test will need the actual `googleapis` mocked. Write a simpler integration test that verifies the code path where `body` is already a stream (not a file path) doesn't call `createReadStream`.

- [ ] **Step 2: Run test — verify it fails because current code calls createReadStream on the third arg**

```
node --test tests/youtube-stream.test.js
```

- [ ] **Step 3: Modify `uploadVideo` signature**

Change `videoPath` param to `videoBody` — accept either a file path string OR an object `{ body: ReadableStream }`:

```javascript
export async function uploadVideo(oauth2Client, row, videoBody) {
  let body;
  if (typeof videoBody === 'string') {
    if (!existsSync(videoBody)) throw new Error(`Video file not found: ${videoBody}`);
    body = createReadStream(videoBody);
  } else if (videoBody && typeof videoBody.body === 'object') {
    body = videoBody.body;
  } else {
    throw new Error('videoBody must be a file path string or { body: Readable }');
  }
  // ... rest unchanged
}
```

- [ ] **Step 4: Run test to verify it passes**

```
node --test tests/youtube-stream.test.js
```

- [ ] **Step 5: Commit**
```bash
git add src/youtube.js tests/youtube-stream.test.js
git commit -m "feat: youtube uploadVideo accepts Readable stream or file path"
```

---

### Task 5: Rewrite `src/index.js` as the orchestrator

**Files:**
- Rewrite: `src/index.js`
- Modify: `.env.example`

The channel list (13 channels) should be defined at the top of the file:

```javascript
const CHANNELS = [
  { id: 'CH_01' }, { id: 'CH_02' }, { id: 'CH_03' }, { id: 'CH_04' },
  { id: 'CH_05' }, { id: 'CH_06' }, { id: 'CH_07' }, { id: 'CH_08' },
  { id: 'CH_09' }, { id: 'CH_10' }, { id: 'CH_11' }, { id: 'CH_12' },
  { id: 'CH_13' },
];
```

Key logic blocks to implement (test each before proceeding):

1. Load env vars (`DRIVE_FOLDER_ID`, `SHEET_ID`), validate present
2. Read all rows from Sheet → filter `Status === 'Pending'` or `Status === 'Partial'`
3. For each row: parse `Channel` field (`"ALL"` → all 13, else split by comma)
4. Compute remaining channels to upload (parse `UploadedTo`, skip if bare ID present, re-attempt if only `CH_XX:reason`)
5. Drive file validation: call `drive.files.get` with `fileId` — check for 404
6. Per-channel fan-out: load `getClientForChannel(channelId)`, call `uploadVideo(client, row, { body: stream })`
7. On success: append `CH_XX` to `UploadedTo` accumulator
8. On failure: append `CH_XX:reason` to `UploadedTo` accumulator
9. After all channels: compute `Status` (`Uploaded` / `Partial` / `Failed`) and write to Sheet
10. Dry-run mode: print what would happen without making any API calls

- [ ] **Step 1: Write the failing test for channel expansion**

```javascript
// tests/index-channel.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandChannels, parseUploadedTo, remainingChannels } from '../src/index.js';

const CHANNELS = [
  { id: 'CH_01' }, { id: 'CH_02' }, { id: 'CH_03' },
];

test('expandChannels "ALL" returns all channels', () => {
  assert.deepEqual(expandChannels('ALL', CHANNELS), ['CH_01', 'CH_02', 'CH_03']);
});

test('expandChannels "CH_01" returns single channel', () => {
  assert.deepEqual(expandChannels('CH_01', CHANNELS), ['CH_01']);
});

test('expandChannels "CH_01,CH_03" returns subset', () => {
  assert.deepEqual(expandChannels('CH_01,CH_03', CHANNELS), ['CH_01', 'CH_03']);
});

test('remainingChannels filters out already-succeeded bare IDs', () => {
  const targetChannels = ['CH_01', 'CH_02', 'CH_03'];
  const uploadedTo = 'CH_01,CH_03:network_error';
  const remaining = remainingChannels(targetChannels, uploadedTo);
  assert.deepEqual(remaining, ['CH_02', 'CH_03']); // CH_01 skipped (bare=success), CH_03 re-attempt
});

test('remainingChannels re-attempts CH_XX:reason entries', () => {
  const remaining = remainingChannels(['CH_05'], 'CH_05:quota_exceeded');
  assert.deepEqual(remaining, ['CH_05']); // re-attempt
});
```

- [ ] **Step 2: Run test — verify functions not exported yet**
Expected: FAIL

- [ ] **Step 3: Implement `expandChannels` and `remainingChannels` in index.js**

```javascript
export function expandChannels(channelField, channels) {
  if (!channelField) return [];
  if (channelField.trim().toUpperCase() === 'ALL') {
    return channels.map((c) => c.id);
  }
  return channelField.split(',').map((c) => c.trim()).filter(Boolean);
}

export function parseUploadedTo(value) {
  if (!value) return [];
  return value.split(',').map((e) => {
    const idx = e.indexOf(':');
    if (idx === -1) return { channelId: e.trim(), hasReason: false };
    return { channelId: e.slice(0, idx).trim(), hasReason: true, reason: e.slice(idx + 1) };
  });
}

export function remainingChannels(targetChannels, uploadedTo) {
  const parsed = parseUploadedTo(uploadedTo);
  const bareIds = new Set(parsed.filter((e) => !e.hasReason).map((e) => e.channelId));
  return targetChannels.filter((ch) => !bareIds.has(ch));
}
```

- [ ] **Step 3b: Write the full index.js orchestrator**

Write the complete `src/index.js` with:
- Env var loading and validation (`DRIVE_FOLDER_ID`, `SHEET_ID`)
- `createDriveClient` and `createSheetsClient` initialization
- Row filtering logic
- Channel expansion
- Drive file existence check
- Per-channel upload loop with token loading
- `UploadedTo` accumulation
- Status computation and Sheet write
- `--dry-run` mode

- [ ] **Step 4: Run tests — verify index tests pass**
```
node --test tests/index-channel.test.js
```
Expected: PASS

Also run existing tests to make sure nothing broke:
```
node --test tests/*.test.js
```

- [ ] **Step 5: Update `.env.example`**

```env
# Google OAuth (same as before)
GOOGLE_CLIENT_ID=your_client_id
GOOGLE_CLIENT_SECRET=your_client_secret
GOOGLE_REDIRECT_URI=http://localhost:8080

# New
DRIVE_FOLDER_ID=1aTn20r9MdwqNTxMQ9sTAMBzx1K8drn6V
SHEET_ID=1_v8apPQdmhS3BY8HOy402FWHQtwQSFYQm9r5jyABFnE
```

- [ ] **Step 6: Commit**
```bash
git add src/index.js .env.example
git commit -m "feat: replace CSV orchestrator with Drive+Sheet orchestrator

- Sheets API as source of truth (replaces CSV)
- Drive API for video streaming (replaces local videos/ folder)
- Per-channel OAuth token loading for 13-channel fan-out
- UploadedTo accumulation with idempotent re-run support
- Status lifecycle: Pending → Uploaded/Partial/Failed
- Dry-run mode preserved"
```

---

## Phase 3: Integration Tests

### Task 6: Write integration tests for the orchestrator

**Files:**
- Create: `tests/orchestrator.test.js`

- [ ] **Step 1: Write failing integration tests**

```javascript
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeStatus } from '../src/index.js';

test('computeStatus returns Uploaded when all channels succeeded (bare IDs)', () => {
  const requested = ['CH_01', 'CH_02', 'CH_03'];
  const uploadedTo = 'CH_01,CH_02,CH_03';
  assert.equal(computeStatus(requested, uploadedTo), 'Uploaded');
});

test('computeStatus returns Partial when some succeeded and some have reason', () => {
  const requested = ['CH_01', 'CH_02'];
  const uploadedTo = 'CH_01,CH_02:quota_exceeded';
  assert.equal(computeStatus(requested, uploadedTo), 'Partial');
});

test('computeStatus returns Failed when none succeeded', () => {
  const requested = ['CH_01', 'CH_02'];
  const uploadedTo = 'CH_01:network_error,CH_02:quota_exceeded';
  assert.equal(computeStatus(requested, uploadedTo), 'Failed');
});

test('computeStatus returns Partial when mix of bare success and reason entries', () => {
  const requested = ['CH_01', 'CH_02', 'CH_03'];
  const uploadedTo = 'CH_01,CH_02:network_error,CH_03:quota_exceeded';
  assert.equal(computeStatus(requested, uploadedTo), 'Partial');
});
```

- [ ] **Step 2: Run test — verify computeStatus is not exported**
Expected: FAIL

- [ ] **Step 3: Implement `computeStatus` in index.js**

```javascript
export function computeStatus(requestedChannels, uploadedTo) {
  const parsed = parseUploadedTo(uploadedTo);
  const bareIds = new Set(parsed.filter((e) => !e.hasReason).map((e) => e.channelId));
  const reasons = parsed.filter((e) => e.hasReason);

  const allBare = requestedChannels.every((ch) => bareIds.has(ch));
  const anyBare = [...bareIds].some((id) => requestedChannels.includes(id));

  if (allBare) return 'Uploaded';
  if (anyBare) return 'Partial';
  return 'Failed';
}
```

- [ ] **Step 4: Run tests**
```
node --test tests/orchestrator.test.js tests/index-channel.test.js
```
Expected: PASS

- [ ] **Step 5: Commit**
```bash
git add tests/orchestrator.test.js
git commit -m "test: add orchestrator integration tests for status computation"
```

---

## Phase 4: Cleanup

### Task 7: Remove or deprecate `src/database.js`

**Files:**
- `src/database.js` — kept for backwards compatibility (re-exported from sheets) OR removed

Since `src/index.js` no longer uses `database.js`, decide whether to:
- Keep it as a utility module (CSV still used elsewhere?), or
- Remove it and add a note in the commit

- [ ] **Decision: Remove database.js** — CSV scheduler is fully replaced. Remove and delete.
```bash
git rm src/database.js
git commit -m "chore: remove database.js — CSV scheduler replaced by Sheets"
```

---

## Summary of Commits

| # | Message |
|---|---------|
| 1 | `feat: add per-channel getClientForChannel and new OAuth scopes` |
| 2 | `feat: add drive module for streaming video files by File ID` |
| 3 | `feat: add sheets module for reading and updating scheduler sheet` |
| 4 | `feat: youtube uploadVideo accepts Readable stream or file path` |
| 5 | `feat: replace CSV orchestrator with Drive+Sheet orchestrator` |
| 6 | `test: add orchestrator integration tests for status computation` |
| 7 | `chore: remove database.js — CSV scheduler replaced by Sheets` |
