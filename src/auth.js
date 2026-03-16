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
