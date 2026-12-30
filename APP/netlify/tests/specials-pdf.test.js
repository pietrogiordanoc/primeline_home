import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSpecialsPdf, fetchSpecialsPdf, jpegPageInfo } from '../../catalog-pdf/specials-pdf.js';

const first = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAYABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDyKiiiv1s/LwooooA//9k=', 'base64');
const second = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wgARCAAQABgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAVAQEBAAAAAAAAAAAAAAAAAAAABv/aAAwDAQACEAMQAAABkCRqAP/EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAQUCX//EABQRAQAAAAAAAAAAAAAAAAAAABD/2gAIAQMBAT8BP//EABQRAQAAAAAAAAAAAAAAAAAAABD/2gAIAQIBAT8BP//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEABj8CX//EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEAAT8hX//aAAwDAQACAAMAAAAQ++//xAAUEQEAAAAAAAAAAAAAAAAAAAAQ/9oACAEDAQE/ED//xAAUEQEAAAAAAAAAAAAAAAAAAAAQ/9oACAECAQE/ED//xAAUEAEAAAAAAAAAAAAAAAAAAAAg/9oACAEBAAE/EF//2Q==', 'base64');

test('specials PDF keeps the original JPEG bytes, page order, and aspect ratios', async () => {
  assert.deepEqual(jpegPageInfo(first), {width:16,height:24,components:3,adobe:false});
  assert.deepEqual(jpegPageInfo(second), {width:24,height:16,components:3,adobe:false});
  const pdf = buildSpecialsPdf([first,second]);
  assert.equal(pdf.type,'application/pdf');
  const bytes = Buffer.from(await pdf.arrayBuffer()), source = bytes.toString('latin1');
  assert.match(source,/\/Count 2/);
  assert.match(source,/\/MediaBox \[0 0 528.0000 792.0000\]/);
  assert.match(source,/\/MediaBox \[0 0 612.0000 408.0000\]/);
  assert.ok(bytes.indexOf(first) > 0 && bytes.indexOf(first) < bytes.indexOf(second));
  const offset = Number(source.match(/startxref\n(\d+)/)[1]);
  assert.equal(source.slice(offset,offset+4),'xref');
  const entries = source.slice(offset).split('\n').slice(3,11);
  entries.forEach((entry,index) => assert.equal(source.slice(Number(entry.slice(0,10)),Number(entry.slice(0,10))+7), `${index+1} 0 obj`));
  assert.throws(()=>buildSpecialsPdf([]),/No specials/);
  assert.throws(()=>buildSpecialsPdf([new Uint8Array([0,1,2])]),/Invalid JPEG/);
});

test('download uses displayed URL order and rejects incomplete or cancelled issues', async () => {
  const oldFetch = globalThis.fetch, requested = [];
  try {
    globalThis.fetch = async url => {requested.push(url);return new Response(url==='first'?first:second)};
    const pdf = await fetchSpecialsPdf(['first','second']);
    assert.equal(pdf.type,'application/pdf');
    assert.deepEqual(requested,['first','second']);
    globalThis.fetch = async url => url==='first'?new Response(first):new Response('not found',{status:404});
    await assert.rejects(fetchSpecialsPdf(['first','second']),/could not be downloaded/);
    const ctrl = new AbortController();ctrl.abort();
    await assert.rejects(fetchSpecialsPdf(['first'],ctrl.signal),/cancelled/);
  } finally {globalThis.fetch=oldFetch}
});
