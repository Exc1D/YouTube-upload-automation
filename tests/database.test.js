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
