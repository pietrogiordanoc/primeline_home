import test from 'node:test';
import assert from 'node:assert/strict';
import { sortWeeklySpecialFiles } from '../../catalog-pdf/weekly-specials.js';

test('weekly specials are filtered and sorted by the number in their filename', () => {
  const files = [
    { name: '-12.jpg' },
    { name: 'cover.jpg' },
    { name: '-3.JPG' },
    { name: '-1.jpg' },
    { name: '-2.png' }
  ];

  assert.deepEqual(
    sortWeeklySpecialFiles(files).map((file) => file.name),
    ['-1.jpg', '-3.JPG', '-12.jpg']
  );
});
