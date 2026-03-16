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
