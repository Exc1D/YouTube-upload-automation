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

test('buildResource returns empty tags array when Tags is empty string', () => {
  const row = { Title: '', Description: '', Tags: '' };
  const resource = buildResource(row, '2026-03-20T10:00:00.000Z');
  assert.deepEqual(resource.snippet.tags, []);
});
