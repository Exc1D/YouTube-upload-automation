import { google } from 'googleapis';

const MAX_RETRIES = 3;
const TRANSIENT_STATUS_CODES = new Set([403, 500, 502, 503]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createDriveClient(auth) {
  const drive = google.drive({ version: 'v3', auth });
  return drive;
}

async function withRetry(fn) {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = err?.response?.status;
      if (attempt === MAX_RETRIES || !TRANSIENT_STATUS_CODES.has(status)) {
        throw err;
      }
      await sleep(Math.pow(2, attempt) * 100);
    }
  }
  throw lastErr;
}

export async function streamVideoFile(drive, fileId) {
  try {
    const response = await withRetry(() =>
      drive.files.get({ fileId, alt: 'media' })
    );
    return response.data;
  } catch (err) {
    const status = err?.response?.status;
    if (status === 404) {
      throw new Error(`Drive file not found: ${fileId}`);
    }
    throw err;
  }
}
