const SUPABASE_URL = 'https://fcdrjlzqrbvnbsehkqgm.supabase.co';
const SUPABASE_PUBLIC_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZjZHJqbHpxcmJ2bmJzZWhrcWdtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk3Nzk5MDcsImV4cCI6MjA4NTM1NTkwN30.oVPleULJvOVHjNk0k8qw7ItM8539oShgCuE9dkCLFCc';
const STORAGE_LIST_URL = `${SUPABASE_URL}/storage/v1/object/list/images`;

export const sortWeeklySpecialFiles = (files) => files
  .filter((file) => /^-\d+\.jpg$/i.test(file.name))
  .sort((left, right) => Number(left.name.match(/\d+/)[0]) - Number(right.name.match(/\d+/)[0]));

export const fetchWeeklySpecialFiles = async () => {
  const response = await fetch(STORAGE_LIST_URL, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLIC_KEY,
      Authorization: `Bearer ${SUPABASE_PUBLIC_KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      prefix: 'weekly_special',
      limit: 1000,
      offset: 0,
      sortBy: { column: 'name', order: 'asc' }
    })
  });

  if (!response.ok) throw new Error(`Storage listing failed with status ${response.status}`);
  const files = await response.json();
  if (!Array.isArray(files)) throw new Error('Storage returned an invalid file listing');
  return sortWeeklySpecialFiles(files);
};

export const getWeeklySpecialUrl = (fileName) =>
  `${SUPABASE_URL}/storage/v1/object/public/images/weekly_special/${encodeURIComponent(fileName)}`;
