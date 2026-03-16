# Architecture Blueprint: YouTube CSV Auto-Uploader

## 1. Project Overview

Build a Node.js automation script that reads a local CSV spreadsheet containing video metadata, locates the corresponding `.mp4` files, and uploads them to YouTube via the YouTube Data API v3.

## 2. Tech Stack & Dependencies

- **Environment:** Node.js (ES Modules)
- **APIs:** Google APIs (`googleapis`) for YouTube Data API v3.
- **Data Parsing:** `csv-parser` to read the database, and `csv-writer` to update the database after uploading.
- **Timezone Handling:** `date-fns` and `date-fns-tz` to convert local publish times to UTC.
- **Environment Variables:** `dotenv` for API credentials.

## 3. Directory Structure

```text
/youtube-auto-uploader
├── /src
│   ├── index.js          # Main orchestrator
│   ├── auth.js           # Handles OAuth2 login, token generation, and caching
│   ├── database.js       # Reads, parses, and updates the CSV file
│   └── youtube.js        # Handles the YouTube API upload payload and logic
├── /videos               # Folder where the .mp4 files are dropped
├── content_calendar.csv  # The spreadsheet database
├── tokens.json           # Cached OAuth2 tokens (gitignored)
├── .env                  # Client ID and Client Secret (gitignored)
└── package.json
4. Data Schema (content_calendar.csv)
The script must expect a CSV with the following exact headers:

Filename: The exact name of the file in the /videos folder (e.g., etch-a-sketch-demo.mp4).

Title: The YouTube video title.

Description: The YouTube video description.

Tags: Comma-separated tags (e.g., coding, javascript, webdev).

PublishDateTime: The scheduled time formatted as YYYY-MM-DD HH:mm (e.g., 2026-03-20 18:00).

Status: Either Pending or Uploaded.

5. Core Module Logic & Constraints
Module A: Authentication (auth.js)
Must use google.auth.OAuth2.

If tokens.json does not exist, generate an auth URL, prompt the user in the terminal to visit it, paste the code back, and save the resulting tokens to tokens.json.

Must request the https://www.googleapis.com/auth/youtube.upload scope.

Must automatically handle token refreshing using the refresh token.

Module B: Database Handling (database.js)
Read content_calendar.csv.

Filter for rows where Status strict-equals Pending.

After a successful upload from Module C, overwrite the CSV to change that specific video's status from Pending to Uploaded so it does not trigger again on the next run.

Module C: YouTube Uploader (youtube.js)
Timezone Conversion: The PublishDateTime in the CSV is assumed to be in the Asia/Manila timezone. Use date-fns-tz to parse this local time and convert it to a strict ISO 8601 UTC string.

Upload Payload Details: * snippet.title: Mapped from CSV.

snippet.description: Mapped from CSV.

snippet.tags: Mapped from CSV (split string into an array).

status.privacyStatus: MUST be set to private (required for scheduling).

status.publishAt: Mapped to the converted UTC ISO string.

Implement a visual progress bar or terminal logs using readline or standard console.log to track the file stream upload progress.

6. Execution Flow (index.js)
Initialize OAuth2.

Parse content_calendar.csv.

If no Pending videos, log "No pending uploads found" and exit.

For each Pending video, verify the .mp4 exists in the /videos directory. If missing, log an error and skip to the next row.

Upload the video to YouTube.

On successful API response, update the CSV Status to Uploaded.

Exit script gracefully.
```
