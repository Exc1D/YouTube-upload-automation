import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync, unlinkSync, readFileSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Import from src/auth.js
import {
  getClientForChannel,
  saveTokens,
  TOKENS_DIR,
  SCOPES
} from '../src/auth.js';

describe('auth.js exports', () => {
  it('exports TOKENS_DIR as join(__dirname, ../tokens)', () => {
    const expected = path.join(__dirname, '..', 'tokens');
    assert.strictEqual(TOKENS_DIR, expected);
  });

  it('SCOPES includes youtube, drive.readonly, and spreadsheets', () => {
    const expectedScopes = [
      'https://www.googleapis.com/auth/youtube',
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/spreadsheets'
    ];
    for (const scope of expectedScopes) {
      assert.ok(SCOPES.includes(scope), `SCOPES should include ${scope}`);
    }
  });
});

describe('getClientForChannel', () => {
  const testChannelId = 'test_channel_XX';
  const testTokensDir = path.join(__dirname, '..', 'tokens');
  const testTokenPath = path.join(testTokensDir, `${testChannelId}.json`);

  beforeEach(() => {
    // Ensure tokens dir exists
    if (!existsSync(testTokensDir)) {
      mkdirSync(testTokensDir, { recursive: true });
    }
    // Create a temp token file for channel
    const tempTokens = {
      access_token: 'test_access_token',
      refresh_token: 'test_refresh_token',
      expiry_date: Date.now() + 3600000
    };
    writeFileSync(testTokenPath, JSON.stringify(tempTokens));
  });

  afterEach(() => {
    // Clean up temp token file
    if (existsSync(testTokenPath)) {
      unlinkSync(testTokenPath);
    }
  });

  it('loads token file for known channel and sets credentials', () => {
    const client = getClientForChannel(testChannelId);

    // Check that credentials are set on the returned client
    assert.ok(client.credentials, 'client should have credentials');
    assert.strictEqual(client.credentials.access_token, 'test_access_token');
    assert.strictEqual(client.credentials.refresh_token, 'test_refresh_token');
  });

  it('returns oauth2Client with no credentials if token file does not exist', () => {
    const client = getClientForChannel('nonexistent_channel_XX');

    assert.ok(client, 'client should be returned');
    assert.ok(!client.credentials || Object.keys(client.credentials).length === 0,
      'client should have no credentials for nonexistent channel');
  });
});

describe('saveTokens', () => {
  const testChannelId = 'test_channel_XX';
  const testTokensDir = path.join(__dirname, '..', 'tokens');
  const testTokenPath = path.join(testTokensDir, `${testChannelId}.json`);

  afterEach(() => {
    // Clean up temp token file
    if (existsSync(testTokenPath)) {
      unlinkSync(testTokenPath);
    }
  });

  it('writes tokens to tokens/CH_XX.json', async () => {
    const tokens = {
      access_token: 'saved_access_token',
      refresh_token: 'saved_refresh_token',
      expiry_date: Date.now() + 3600000
    };

    await saveTokens(testChannelId, tokens);

    assert.ok(existsSync(testTokenPath), 'token file should be created');
    const saved = JSON.parse(readFileSync(testTokenPath, 'utf-8'));
    assert.strictEqual(saved.access_token, 'saved_access_token');
    assert.strictEqual(saved.refresh_token, 'saved_refresh_token');
  });
});
