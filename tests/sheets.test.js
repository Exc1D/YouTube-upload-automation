import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseUploadedTo, buildStatusUpdate, createSheetsClient, readSheetRows, updateRowStatus } from '../src/sheets.js';

test('parseUploadedTo returns array of channel IDs and failures', () => {
  const result = parseUploadedTo('CH_01,CH_03:network_error,CH_05:quota_exceeded');
  assert.deepEqual(result, [
    { channelId: 'CH_01', succeeded: true },
    { channelId: 'CH_03', succeeded: false, reason: 'network_error' },
    { channelId: 'CH_05', succeeded: false, reason: 'quota_exceeded' },
  ]);
});

test('parseUploadedTo handles empty string → []', () => {
  const result = parseUploadedTo('');
  assert.deepEqual(result, []);
});

test('parseUploadedTo handles undefined → []', () => {
  const result = parseUploadedTo(undefined);
  assert.deepEqual(result, []);
});

test('buildStatusUpdate returns correct structure { G: status, H: uploadedTo }', () => {
  const result = buildStatusUpdate(5, 'uploaded', 'CH_01,CH_02');
  assert.deepEqual(result, { G: 'uploaded', H: 'CH_01,CH_02' });
});

test('readSheetRows returns empty array when sheet has only header', async () => {
  const mockSheets = {
    spreadsheets: {
      values: {
        get: () => Promise.resolve({
          data: {
            values: [['FileId', 'Channel', 'Title', 'Description', 'Tags', 'PublishDateTime', 'Status', 'UploadedTo']],
          },
        }),
      },
    },
  };
  const result = await readSheetRows(mockSheets, 'spreadsheet-id', 'Sheet1');
  assert.deepEqual(result, []);
});

test('readSheetRows throws when Sheets API call fails', async () => {
  const mockSheets = {
    spreadsheets: {
      values: {
        get: () => Promise.reject(new Error('API error')),
      },
    },
  };
  await assert.rejects(
    () => readSheetRows(mockSheets, 'spreadsheet-id', 'Sheet1'),
    /API error/
  );
});

test('readSheetRows parses data rows with correct rowIndex', async () => {
  const mockSheets = {
    spreadsheets: {
      values: {
        get: () => Promise.resolve({
          data: {
            values: [
              ['FileId', 'Channel', 'Title', 'Description', 'Tags', 'PublishDateTime', 'Status', 'UploadedTo'],
              ['file1', 'CH_01', 'Video 1', 'Desc 1', 'tag1,tag2', '2026-03-20 18:00', 'pending', ''],
              ['file2', 'CH_02', 'Video 2', 'Desc 2', 'tag3', '2026-03-21 10:00', 'uploaded', 'CH_02:success'],
            ],
          },
        }),
      },
    },
  };
  const result = await readSheetRows(mockSheets, 'spreadsheet-id', 'Sheet1');
  assert.equal(result.length, 2);
  assert.equal(result[0].rowIndex, 2);
  assert.equal(result[0].fileId, 'file1');
  assert.equal(result[0].channel, 'CH_01');
  assert.equal(result[0].status, 'pending');
  assert.equal(result[1].rowIndex, 3);
  assert.equal(result[1].fileId, 'file2');
});

test('updateRowStatus retries 3 times on failure then succeeds', async () => {
  let attempts = 0;
  const mockSheets = {
    spreadsheets: {
      values: {
        batchUpdate: () => {
          attempts++;
          if (attempts < 3) {
            return Promise.reject(new Error(`Transient error ${attempts}`));
          }
          return Promise.resolve({ data: {} });
        },
      },
    },
  };
  const result = await updateRowStatus(mockSheets, 'spreadsheet-id', 5, 'uploaded', 'CH_01');
  assert.equal(attempts, 3);
  assert.deepEqual(result, { data: {} });
});

test('updateRowStatus throws after 3 failed attempts', async () => {
  let attempts = 0;
  const mockSheets = {
    spreadsheets: {
      values: {
        batchUpdate: () => {
          attempts++;
          return Promise.reject(new Error(`Persistent error`));
        },
      },
    },
  };
  await assert.rejects(
    () => updateRowStatus(mockSheets, 'spreadsheet-id', 5, 'uploaded', 'CH_01'),
    /Persistent error/
  );
  assert.equal(attempts, 3);
});
