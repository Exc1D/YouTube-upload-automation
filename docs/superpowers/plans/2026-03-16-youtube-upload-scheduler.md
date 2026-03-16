# YouTube CSV Auto-Uploader Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Node.js CLI script that reads `content_calendar.csv`, finds matching `.mp4` files, and uploads them to YouTube as privately-scheduled videos, with a `--dry-run` preview mode.

**Architecture:** Four focused modules (`auth`, `database`, `youtube`, `index`) communicating through well-defined function exports. Only `index.js` imports other modules — no cross-module dependencies. CSV state is held in memory and written after each video to ensure crash-safe status tracking.

**Tech Stack:** Node.js ES Modules, `googleapis`, `csv-parser`, `csv-writer`, `date-fns-tz`, `dotenv`, `node:test` (built-in test runner — no extra framework)

---

## Chunk 1: Scaffolding + Database Module

### Task 1: Project Scaffolding

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `content_calendar.csv`
- Create: `videos/.gitkeep`

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "youtube-upload-scheduler",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "node src/index.js",
    "dry-run": "node src/index.js --dry-run",
    "test": "node --test"
  },
  "dependencies": {
    "csv-parser": "^3.0.0",
    "csv-writer": "^1.6.0",
    "date-fns": "^3.6.0",
    "date-fns-tz": "^3.1.3",
    "dotenv": "^16.4.5",
    "googleapis": "^140.0.0"
  }
}
```

- [ ] **Step 2: Install dependencies**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler && npm install
```

Expected: `node_modules/` created, no errors.

- [ ] **Step 3: Create `.gitignore`**

```
node_modules/
.env
tokens.json
videos/
```

- [ ] **Step 4: Create `.env.example`**

```
GOOGLE_CLIENT_ID=your_client_id_here
GOOGLE_CLIENT_SECRET=your_client_secret_here
GOOGLE_REDIRECT_URI=http://localhost:8080
```

- [ ] **Step 5: Create `content_calendar.csv` template with one example row**

```
Filename,Title,Description,Tags,PublishDateTime,Status
etch-a-sketch-demo.mp4,Etch-a-Sketch Demo,A fun demo of the etch-a-sketch project.,"coding,javascript,webdev",2026-03-20 18:00,Pending
```

- [ ] **Step 6: Create `videos/` directory**

```bash
mkdir -p /home/exxeed/werk/YouTube-upload-scheduler/videos
touch /home/exxeed/werk/YouTube-upload-scheduler/videos/.gitkeep
```

- [ ] **Step 7: Commit**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler
git init
git add package.json package-lock.json .gitignore .env.example content_calendar.csv videos/.gitkeep
git commit -m "chore: initial project scaffolding"
```

---

### Task 2: Database Module (TDD)

**Files:**
- Create: `src/database.js`
- Create: `tests/database.test.js`

The database module reads the CSV into memory, filters rows by status, mutates statuses, and writes the full array back to disk.

- [ ] **Step 1: Write failing tests**

Create `tests/database.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readCSV, writeCSV, filterPending, updateRowStatus } from '../src/database.js';

const CSV_HEADER = 'Filename,Title,Description,Tags,PublishDateTime,Status\n';
const CSV_ROW_1 = 'vid1.mp4,Title One,Desc One,"tag1,tag2",2026-03-20 18:00,Pending\n';
const CSV_ROW_2 = 'vid2.mp4,Title Two,Desc Two,"tag3,tag4",2026-03-21 18:00,Uploaded\n';

let tmpDir;

test('setup', async () => {
  tmpDir = await mkdtemp(path.join(tmpdir(), 'yt-test-'));
});

test('readCSV parses all rows', async () => {
  const file = path.join(tmpDir, 'test.csv');
  await writeFile(file, CSV_HEADER + CSV_ROW_1 + CSV_ROW_2);
  const rows = await readCSV(file);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].Filename, 'vid1.mp4');
  assert.equal(rows[0].Status, 'Pending');
  assert.equal(rows[1].Status, 'Uploaded');
});

test('readCSV preserves quoted tag fields', async () => {
  const file = path.join(tmpDir, 'tags.csv');
  await writeFile(file, CSV_HEADER + CSV_ROW_1);
  const rows = await readCSV(file);
  assert.equal(rows[0].Tags, 'tag1,tag2');
});

test('filterPending returns only Pending rows', () => {
  const rows = [
    { Status: 'Pending', Filename: 'a.mp4' },
    { Status: 'Uploaded', Filename: 'b.mp4' },
    { Status: 'Failed', Filename: 'c.mp4' },
    { Status: 'Pending', Filename: 'd.mp4' },
  ];
  const pending = filterPending(rows);
  assert.equal(pending.length, 2);
  assert.equal(pending[0].Filename, 'a.mp4');
  assert.equal(pending[1].Filename, 'd.mp4');
});

test('updateRowStatus mutates the matching row in the array', () => {
  const rows = [
    { Filename: 'a.mp4', Status: 'Pending' },
    { Filename: 'b.mp4', Status: 'Pending' },
  ];
  updateRowStatus(rows, 'a.mp4', 'Uploaded');
  assert.equal(rows[0].Status, 'Uploaded');
  assert.equal(rows[1].Status, 'Pending');
});

test('writeCSV writes all rows with correct headers and can be read back', async () => {
  const file = path.join(tmpDir, 'write.csv');
  const rows = [
    { Filename: 'vid1.mp4', Title: 'T1', Description: 'D1', Tags: 'tag1,tag2', PublishDateTime: '2026-03-20 18:00', Status: 'Pending' },
    { Filename: 'vid2.mp4', Title: 'T2', Description: 'D2', Tags: 'tag3', PublishDateTime: '2026-03-21 18:00', Status: 'Uploaded' },
  ];
  await writeCSV(file, rows);
  const written = await readCSV(file);
  assert.equal(written.length, 2);
  assert.equal(written[0].Tags, 'tag1,tag2');
  assert.equal(written[1].Status, 'Uploaded');
});

test('teardown', async () => {
  await rm(tmpDir, { recursive: true });
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler && node --test tests/database.test.js
```

Expected: FAIL — `Cannot find module '../src/database.js'`

- [ ] **Step 3: Implement `src/database.js`**

```js
import { createReadStream } from 'node:fs';
import csvParser from 'csv-parser';
import csvWriterPkg from 'csv-writer';
const { createObjectCsvWriter } = csvWriterPkg;

const CSV_HEADERS = [
  { id: 'Filename', title: 'Filename' },
  { id: 'Title', title: 'Title' },
  { id: 'Description', title: 'Description' },
  { id: 'Tags', title: 'Tags' },
  { id: 'PublishDateTime', title: 'PublishDateTime' },
  { id: 'Status', title: 'Status' },
];

export function readCSV(filePath) {
  return new Promise((resolve, reject) => {
    const rows = [];
    createReadStream(filePath)
      .pipe(csvParser())
      .on('data', (row) => rows.push(row))
      .on('end', () => resolve(rows))
      .on('error', reject);
  });
}

export function filterPending(rows) {
  return rows.filter((row) => row.Status === 'Pending');
}

export function updateRowStatus(rows, filename, newStatus) {
  const row = rows.find((r) => r.Filename === filename);
  if (row) row.Status = newStatus;
}

export async function writeCSV(filePath, rows) {
  const writer = createObjectCsvWriter({ path: filePath, header: CSV_HEADERS });
  await writer.writeRecords(rows);
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler && node --test tests/database.test.js
```

Expected: All 6 tests PASS.

- [ ] **Step 5: Commit**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler
git add src/database.js tests/database.test.js
git commit -m "feat: add database module with CSV read/write/filter/update"
```

---

## Chunk 2: Auth + YouTube Modules

### Task 3: Auth Module

**Files:**
- Create: `src/auth.js`

The auth module handles OAuth2 client construction, token loading/saving, and first-run interactive flow via a temporary localhost HTTP server. Not unit-tested (requires live OAuth interaction); verified in Task 6.

- [ ] **Step 1: Create `src/auth.js`**

```js
import { google } from 'googleapis';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOKENS_PATH = path.resolve(__dirname, '../tokens.json');
const SCOPES = ['https://www.googleapis.com/auth/youtube'];

function createOAuth2Client() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

function waitForAuthCode() {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost:8080');
      const code = url.searchParams.get('code');
      res.end('<h1>Authorization successful! You can close this tab.</h1>');
      server.close();
      if (code) resolve(code);
      else reject(new Error('No auth code in redirect URL'));
    });
    server.listen(8080, () => {
      console.log('Waiting for OAuth redirect on http://localhost:8080 ...\n');
    });
    server.on('error', reject);
  });
}

async function runFirstTimeAuth(oauth2Client) {
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
  });
  console.log('Open this URL in your browser to authorize the app:\n');
  console.log(authUrl + '\n');

  const code = await waitForAuthCode();
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);
  writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2));
  console.log('Tokens saved to tokens.json\n');
}

export async function getAuthenticatedClient() {
  const oauth2Client = createOAuth2Client();

  if (!existsSync(TOKENS_PATH)) {
    await runFirstTimeAuth(oauth2Client);
  } else {
    const tokens = JSON.parse(readFileSync(TOKENS_PATH, 'utf-8'));
    oauth2Client.setCredentials(tokens);
    oauth2Client.on('tokens', (newTokens) => {
      if (newTokens.refresh_token) {
        writeFileSync(TOKENS_PATH, JSON.stringify(newTokens, null, 2));
      }
    });
  }

  return oauth2Client;
}
```

- [ ] **Step 2: Commit**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler
git add src/auth.js
git commit -m "feat: add auth module with OAuth2 first-run and token caching"
```

---

### Task 4: YouTube Module (TDD)

**Files:**
- Create: `src/youtube.js`
- Create: `tests/youtube.test.js`

The YouTube module handles timezone conversion (pure, testable), payload construction (pure, testable), and the API upload call.

- [ ] **Step 1: Write failing tests**

Create `tests/youtube.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertToUTC, buildResource } from '../src/youtube.js';

test('convertToUTC converts Asia/Manila 18:00 to UTC 10:00', () => {
  // Manila is UTC+8, so 18:00 Manila = 10:00 UTC same day
  const result = convertToUTC('2026-03-20 18:00');
  assert.equal(result, '2026-03-20T10:00:00.000Z');
});

test('convertToUTC handles midnight (rolls back to previous day UTC)', () => {
  // 00:00 Manila = 16:00 previous day UTC
  const result = convertToUTC('2026-03-20 00:00');
  assert.equal(result, '2026-03-19T16:00:00.000Z');
});

test('convertToUTC throws on non-date string', () => {
  assert.throws(() => convertToUTC('not-a-date'), /invalid/i);
});

test('convertToUTC throws on date-only string (missing time)', () => {
  assert.throws(() => convertToUTC('2026-03-20'), /invalid/i);
});

test('buildResource constructs correct API payload shape', () => {
  const row = {
    Title: 'My Video',
    Description: 'A description',
    Tags: 'coding,javascript,webdev',
  };
  const resource = buildResource(row, '2026-03-20T10:00:00.000Z');
  assert.equal(resource.snippet.title, 'My Video');
  assert.equal(resource.snippet.description, 'A description');
  assert.deepEqual(resource.snippet.tags, ['coding', 'javascript', 'webdev']);
  assert.equal(resource.snippet.categoryId, '22');
  assert.equal(resource.status.privacyStatus, 'private');
  assert.equal(resource.status.publishAt, '2026-03-20T10:00:00.000Z');
});

test('buildResource trims whitespace from each tag', () => {
  const row = { Title: '', Description: '', Tags: ' tag1 , tag2 , tag3 ' };
  const resource = buildResource(row, '2026-03-20T10:00:00.000Z');
  assert.deepEqual(resource.snippet.tags, ['tag1', 'tag2', 'tag3']);
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler && node --test tests/youtube.test.js
```

Expected: FAIL — `Cannot find module '../src/youtube.js'`

- [ ] **Step 3: Implement `src/youtube.js`**

```js
import { createReadStream, statSync } from 'node:fs';
import { parse } from 'date-fns';
import { fromZonedTime } from 'date-fns-tz';
import { google } from 'googleapis';

const MANILA_TZ = 'Asia/Manila';

export function convertToUTC(dateTimeStr) {
  const parsed = parse(dateTimeStr, 'yyyy-MM-dd HH:mm', new Date());
  if (isNaN(parsed.getTime())) {
    throw new Error(`invalid PublishDateTime: "${dateTimeStr}"`);
  }
  return fromZonedTime(parsed, MANILA_TZ).toISOString();
}

export function buildResource(row, utcIsoString) {
  return {
    snippet: {
      title: row.Title,
      description: row.Description,
      tags: row.Tags.split(',').map((t) => t.trim()),
      categoryId: '22',
    },
    status: {
      privacyStatus: 'private',
      publishAt: utcIsoString,
    },
  };
}

export async function uploadVideo(oauth2Client, row, videoPath) {
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
  const utcIsoString = convertToUTC(row.PublishDateTime);
  const resource = buildResource(row, utcIsoString);
  const fileSize = statSync(videoPath).size;

  const response = await youtube.videos.insert(
    {
      part: ['snippet', 'status'],
      requestBody: resource,
      media: {
        mimeType: 'video/mp4',
        body: createReadStream(videoPath),
      },
    },
    {
      onUploadProgress: (evt) => {
        const pct = Math.round((evt.bytesRead / fileSize) * 100);
        process.stdout.write(`\rUploading... ${pct}%`);
      },
    }
  );

  process.stdout.write('\n');
  return response;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler && node --test tests/youtube.test.js
```

Expected: All 6 tests PASS.

- [ ] **Step 5: Run all tests**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler && node --test
```

Expected: All tests PASS.

- [ ] **Step 6: Commit**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler
git add src/youtube.js tests/youtube.test.js
git commit -m "feat: add youtube module with timezone conversion and upload"
```

---

## Chunk 3: Orchestrator + Smoke Test

### Task 5: Orchestrator (`index.js`)

**Files:**
- Create: `src/index.js`

`index.js` coordinates all modules: parses `--dry-run`, runs auth, reads the CSV, validates each pending row, and uploads or previews.

- [ ] **Step 1: Create `src/index.js`**

```js
import 'dotenv/config';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAuthenticatedClient } from './auth.js';
import { readCSV, writeCSV, filterPending, updateRowStatus } from './database.js';
import { convertToUTC, uploadVideo } from './youtube.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CSV_PATH = path.resolve(__dirname, '../content_calendar.csv');
const VIDEOS_DIR = path.resolve(__dirname, '../videos');
const DRY_RUN = process.argv.includes('--dry-run');

async function main() {
  if (DRY_RUN) console.log('[DRY RUN MODE — no uploads will be made]\n');

  const oauth2Client = DRY_RUN ? null : await getAuthenticatedClient();

  const allRows = await readCSV(CSV_PATH);
  const pending = filterPending(allRows);

  if (pending.length === 0) {
    console.log('No pending uploads found.');
    return;
  }

  console.log(`Found ${pending.length} pending video(s).\n`);

  for (const row of pending) {
    const videoPath = path.join(VIDEOS_DIR, row.Filename);

    // Validate file exists
    if (!existsSync(videoPath)) {
      console.log(`[SKIP] ${row.Filename} not found in /videos`);
      if (!DRY_RUN) {
        updateRowStatus(allRows, row.Filename, 'Failed');
        await writeCSV(CSV_PATH, allRows);
      }
      continue;
    }

    // Validate PublishDateTime
    let utcTime;
    try {
      utcTime = convertToUTC(row.PublishDateTime);
    } catch {
      console.log(`[ERROR] "${row.Title}" — invalid PublishDateTime`);
      if (!DRY_RUN) {
        updateRowStatus(allRows, row.Filename, 'Failed');
        await writeCSV(CSV_PATH, allRows);
      }
      continue;
    }

    // Dry-run preview
    if (DRY_RUN) {
      const formattedTags = row.Tags.split(',').map((t) => t.trim()).join(', ');
      console.log(`[DRY RUN] Would upload: "${row.Title}"`);
      console.log(`  File:      ${row.Filename} ✓ exists`);
      console.log(`  Scheduled: ${utcTime}`);
      console.log(`  Tags:      ${formattedTags}\n`);
      continue;
    }

    // Live upload
    console.log(`Uploading: "${row.Title}" ...`);
    try {
      await uploadVideo(oauth2Client, row, videoPath);
      console.log(`[OK] "${row.Title}" — scheduled for ${utcTime}`);
      updateRowStatus(allRows, row.Filename, 'Uploaded');
    } catch (err) {
      const reason = err?.errors?.[0]?.reason ?? err.message;
      const status = err?.code ?? '???';
      console.log(`[ERROR] "${row.Title}" — ${status}: ${reason}`);
      updateRowStatus(allRows, row.Filename, 'Failed');
    }

    await writeCSV(CSV_PATH, allRows);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
```

- [ ] **Step 2: Run all tests**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler && node --test
```

Expected: All tests PASS.

- [ ] **Step 3: Commit**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler
git add src/index.js
git commit -m "feat: add orchestrator — wires auth, database, and youtube modules"
```

---

### Task 6: Smoke Test (Manual Dry-Run Verification)

Manual end-to-end check that the wiring works without touching the YouTube API.

- [ ] **Step 1: Run `--dry-run` with missing video file (tests skip behavior)**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler && node src/index.js --dry-run
```

Expected output (the example row's video doesn't exist yet):
```
[DRY RUN MODE — no uploads will be made]

Found 1 pending video(s).

[SKIP] etch-a-sketch-demo.mp4 not found in /videos
```

- [ ] **Step 1b: Verify the CSV was not modified**

```bash
cat content_calendar.csv
```

Expected: The `Status` column on the example row still shows `Pending` (not `Failed`). Dry-run must never write the CSV.

- [ ] **Step 2: Copy a small `.mp4` into `/videos/` and re-run dry-run**

```bash
# Use any small .mp4 file you have
cp /path/to/any/video.mp4 /home/exxeed/werk/YouTube-upload-scheduler/videos/etch-a-sketch-demo.mp4

node src/index.js --dry-run
```

Expected output:
```
[DRY RUN MODE — no uploads will be made]

Found 1 pending video(s).

[DRY RUN] Would upload: "Etch-a-Sketch Demo"
  File:      etch-a-sketch-demo.mp4 ✓ exists
  Scheduled: 2026-03-20T10:00:00.000Z
  Tags:      coding, javascript, webdev
```

- [ ] **Step 3: Create `.env` from template and verify the app loads without crashing**

```bash
cp .env.example .env
# Leave placeholder values — auth is skipped in dry-run mode
node src/index.js --dry-run
```

Expected: Same dry-run output as Step 2, no crash.

- [ ] **Step 4: Final commit**

```bash
cd /home/exxeed/werk/YouTube-upload-scheduler
git add src/index.js
git commit -m "chore: smoke test verified — dry-run end-to-end works"
```

---

## Setup Instructions (For First Real Upload)

Before running `node src/index.js` (without `--dry-run`) for the first time:

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a project → Enable **YouTube Data API v3**
3. Create credentials → **OAuth 2.0 Client ID** → Application type: **Desktop app**
4. Add `http://localhost:8080` as an authorized redirect URI
5. Download the credentials, copy `client_id` and `client_secret` into `.env`
6. Run `node src/index.js` — it will open a browser auth URL, wait for the redirect, and save `tokens.json`
7. Subsequent runs reuse the cached tokens automatically
