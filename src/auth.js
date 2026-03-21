import { google } from 'googleapis';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path, { join } from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOKENS_PATH = path.resolve(__dirname, '../tokens.json');
export const TOKENS_DIR = join(__dirname, '../tokens');
export const SCOPES = [
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
];

function createOAuth2Client() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

function waitForAuthCode() {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      server.close();
      reject(new Error('OAuth timeout: no redirect received within 5 minutes'));
    }, 5 * 60 * 1000);

    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost:8080');

      const error = url.searchParams.get('error');
      if (error) {
        res.on('finish', () => server.close());
        res.end(`<h1>Authorization failed: ${error}</h1>`);
        clearTimeout(timeout);
        reject(new Error(`OAuth error: ${error}`));
        return;
      }

      const code = url.searchParams.get('code');
      res.on('finish', () => server.close());
      res.end('<h1>Authorization successful! You can close this tab.</h1>');
      clearTimeout(timeout);
      if (code) resolve(code);
      else reject(new Error('No auth code in redirect URL'));
    });
    server.listen(8080, () => {
      console.log('Waiting for OAuth redirect on http://localhost:8080 ...\n');
    });
    server.on('error', (err) => { clearTimeout(timeout); reject(err); });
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
  await writeFile(TOKENS_PATH, JSON.stringify(tokens, null, 2));
  console.log('Tokens saved to tokens.json\n');
}

export function getClientForChannel(channelId) {
  const tokenPath = join(TOKENS_DIR, `${channelId}.json`);
  const oauth2Client = createOAuth2Client();
  if (existsSync(tokenPath)) {
    const tokens = JSON.parse(readFileSync(tokenPath, 'utf-8'));
    oauth2Client.setCredentials(tokens);
  }
  return oauth2Client;
}

export async function saveTokens(channelId, tokens) {
  if (!existsSync(TOKENS_DIR)) mkdirSync(TOKENS_DIR, { recursive: true });
  const tokenPath = join(TOKENS_DIR, `${channelId}.json`);
  await writeFile(tokenPath, JSON.stringify(tokens, null, 2));
}

export async function getAuthenticatedClient() {
  const missing = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'].filter(k => !process.env[k]);
  if (missing.length) throw new Error(`Missing required env vars: ${missing.join(', ')}. Copy .env.example to .env and fill in your credentials.`);

  const oauth2Client = createOAuth2Client();

  if (!existsSync(TOKENS_PATH)) {
    await runFirstTimeAuth(oauth2Client);
  } else {
    const tokens = JSON.parse(readFileSync(TOKENS_PATH, 'utf-8'));
    oauth2Client.setCredentials(tokens);
    oauth2Client.on('tokens', async (newTokens) => {
      try {
        const stored = existsSync(TOKENS_PATH) ? JSON.parse(readFileSync(TOKENS_PATH, 'utf-8')) : {};
        await writeFile(TOKENS_PATH, JSON.stringify({ ...stored, ...newTokens }, null, 2));
      } catch (err) {
        console.error('Failed to save tokens:', err);
      }
    });
  }

  return oauth2Client;
}
