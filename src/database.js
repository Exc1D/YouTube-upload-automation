import { createReadStream } from 'node:fs';
import csvParser from 'csv-parser';
import csvWriterPkg from 'csv-writer';
const { createObjectCsvWriter } = csvWriterPkg;

const CSV_HEADERS = [
  { id: 'Filename', title: 'Filename' },
  { id: 'Title', title: 'Title' },
  { id: 'Description', title: 'Description' },
  { id: 'Tags', title: 'Tags' },
  { id: 'PublishDateTime', title: 'PublishDateTime' },
  { id: 'Status', title: 'Status' },
];

export function readCSV(filePath) {
  return new Promise((resolve, reject) => {
    const rows = [];
    createReadStream(filePath)
      .pipe(csvParser())
      .on('data', (row) => rows.push(row))
      .on('end', () => resolve(rows))
      .on('error', reject);
  });
}

export function filterPending(rows) {
  return rows.filter((row) => row.Status === 'Pending');
}

export function updateRowStatus(rows, filename, newStatus) {
  const row = rows.find((r) => r.Filename === filename);
  if (row) row.Status = newStatus;
}

export async function writeCSV(filePath, rows) {
  const writer = createObjectCsvWriter({ path: filePath, header: CSV_HEADERS });
  await writer.writeRecords(rows);
}
