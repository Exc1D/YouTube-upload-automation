import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { streamVideoFile, createDriveClient } from '../src/drive.js';

describe('streamVideoFile', () => {
  let mockDrive;
  let callCount;

  beforeEach(() => {
    callCount = 0;
  });

  it('returns the response data stream on success', async () => {
    const mockStream = { pipe: () => {} };
    mockDrive = {
      files: {
        get: () => ({
          data: mockStream,
        }),
      },
    };

    const result = await streamVideoFile(mockDrive, 'test-file-id');
    assert.strictEqual(result, mockStream, 'should return the data stream');
  });

  it('throws "not found" for 404 (gaxios error with err.response.status = 404)', async () => {
    const gaxiosError = new Error('Not Found');
    gaxiosError.response = { status: 404 };
    mockDrive = {
      files: {
        get: () => {
          throw gaxiosError;
        },
      },
    };

    await assert.rejects(
      streamVideoFile(mockDrive, 'nonexistent-file-id'),
      (err) => {
        return (
          err.message === 'Drive file not found: nonexistent-file-id' ||
          err.message.includes('not found')
        );
      },
      'should throw error with "not found" message'
    );
  });

  it('retries 3 times on transient 503 error before succeeding', async () => {
    let attempts = 0;
    const gaxiosError503 = new Error('Service Unavailable');
    gaxiosError503.response = { status: 503 };

    const mockStream = { pipe: () => {} };
    mockDrive = {
      files: {
        get: () => {
          attempts++;
          if (attempts < 3) {
            throw gaxiosError503;
          }
          return { data: mockStream };
        },
      },
    };

    const result = await streamVideoFile(mockDrive, 'test-file-id');
    assert.strictEqual(attempts, 3, 'should retry 3 times before succeeding');
    assert.strictEqual(result, mockStream, 'should return the stream on success');
  });
});

describe('createDriveClient', () => {
  it('returns a drive client from googleapis', () => {
    const mockAuth = {};
    const drive = createDriveClient(mockAuth);
    assert.ok(drive, 'should return a drive client');
    assert.ok(drive.files, 'drive client should have files property');
  });
});
