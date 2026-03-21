import { google } from 'googleapis';

const SHEET_COLUMNS = ['FileId', 'Channel', 'Title', 'Description', 'Tags', 'PublishDateTime', 'Status', 'UploadedTo'];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createSheetsClient(auth) {
  const sheets = google.sheets({ version: 'v4', auth });
  return sheets;
}

export function parseUploadedTo(value) {
  if (!value) {
    return [];
  }
  const entries = value.split(',');
  return entries.map((entry) => {
    const colonIdx = entry.indexOf(':');
    if (colonIdx === -1) {
      return { channelId: entry.trim(), succeeded: true };
    }
    return {
      channelId: entry.slice(0, colonIdx).trim(),
      succeeded: false,
      reason: entry.slice(colonIdx + 1).trim(),
    };
  });
}

export function buildStatusUpdate(rowIndex, status, uploadedTo) {
  return { G: status, H: uploadedTo };
}

function parseRow(row, rowIndex) {
  const obj = {};
  for (let i = 0; i < SHEET_COLUMNS.length; i++) {
    obj[SHEET_COLUMNS[i]] = row[i] ?? '';
  }
  return {
    rowIndex,
    fileId: obj['FileId'] ?? '',
    channel: obj['Channel'] ?? '',
    title: obj['Title'] ?? '',
    description: obj['Description'] ?? '',
    tags: obj['Tags'] ?? '',
    publishDateTime: obj['PublishDateTime'] ?? '',
    status: obj['Status'] ?? '',
    uploadedTo: obj['UploadedTo'] ?? '',
  };
}

export async function readSheetRows(sheets, spreadsheetId, sheetName = 'Sheet1') {
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!A:H`,
    valueRenderOption: 'UNFORMATTED_VALUE',
  });
  const rows = response.data.values;
  if (!rows || rows.length <= 1) {
    return [];
  }
  // Skip header row (index 0)
  const dataRows = rows.slice(1);
  return dataRows.map((row, idx) => parseRow(row, idx + 2)); // rowIndex starts at 2 (1-indexed)
}

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;

export async function updateRowStatus(sheets, spreadsheetId, rowIndex, status, uploadedTo, sheetName = 'Sheet1') {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const statusUpdate = buildStatusUpdate(rowIndex, status, uploadedTo);
      const data = await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId,
        resource: {
          valueInputOption: 'USER_ENTERED',
          data: [
            {
              range: `${sheetName}!G${rowIndex}`,
              values: [[statusUpdate.G]],
            },
            {
              range: `${sheetName}!H${rowIndex}`,
              values: [[statusUpdate.H]],
            },
          ],
        },
      });
      return data;
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES) {
        await sleep(RETRY_DELAY_MS * attempt); // linear backoff
      }
    }
  }
  throw lastErr;
}
