import { createReadStream, statSync, existsSync } from 'node:fs';
import { parse } from 'date-fns';
import { fromZonedTime } from 'date-fns-tz';
import { google } from 'googleapis';

const MANILA_TZ = 'Asia/Manila';

export function convertToUTC(dateTimeStr) {
  const parsed = parse(dateTimeStr, 'yyyy-MM-dd HH:mm', new Date());
  if (isNaN(parsed.getTime())) {
    throw new Error(`invalid PublishDateTime: "${dateTimeStr}"`);
  }
  return fromZonedTime(parsed, MANILA_TZ).toISOString();
}

export function buildResource(row, utcIsoString) {
  return {
    snippet: {
      title: row.Title,
      description: row.Description,
      tags: row.Tags ? row.Tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
      categoryId: '22',
    },
    status: {
      privacyStatus: 'private',
      publishAt: utcIsoString,
    },
  };
}

export async function uploadVideo(oauth2Client, row, videoPath) {
  if (!existsSync(videoPath)) {
    throw new Error(`Video file not found: ${videoPath}`);
  }
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
  const utcIsoString = convertToUTC(row.PublishDateTime);
  const resource = buildResource(row, utcIsoString);
  const fileSize = statSync(videoPath).size;

  const response = await youtube.videos.insert(
    {
      part: ['snippet', 'status'],
      requestBody: resource,
      media: {
        mimeType: 'video/mp4',
        body: createReadStream(videoPath),
      },
    },
    {
      onUploadProgress: (evt) => {
        const pct = Math.round((evt.bytesRead / fileSize) * 100);
        process.stdout.write(`\rUploading... ${pct}%`);
      },
    }
  );

  process.stdout.write('\n');
  return response;
}
