// Build a PDF directly from the displayed JPEG files, without rasterizing or
// recompressing them. No new dependencies or storage changes are needed.
const encoder = new TextEncoder();
const utf8 = text => encoder.encode(text);
const MAX_BYTES = 100 * 1024 * 1024;

export function jpegPageInfo(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Invalid JPEG page.');
  let pos = 2, adobe = false, info;
  const sof = new Set([0xc0, 0xc1, 0xc2]);
  while (pos < bytes.length) {
    if (bytes[pos++] !== 0xff) break;
    while (bytes[pos] === 0xff) pos++;
    const marker = bytes[pos++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > bytes.length) break;
    const length = bytes[pos] * 256 + bytes[pos + 1];
    if (length < 2 || pos + length > bytes.length) break;
    const start = pos + 2;
    if (marker === 0xee && length >= 14 && String.fromCharCode(...bytes.slice(start, start + 5)) === 'Adobe') adobe = true;
    if (sof.has(marker) && length >= 8) {
      const height = bytes[start + 1] * 256 + bytes[start + 2];
      const width = bytes[start + 3] * 256 + bytes[start + 4];
      const components = bytes[start + 5];
      if (bytes[start] !== 8 || !width || !height || ![1, 3, 4].includes(components)) throw new Error('Unsupported JPEG page.');
      info = { width, height, components };
    }
    pos += length;
  }
  if (!info) throw new Error('JPEG page dimensions could not be read.');
  return { ...info, adobe };
}

export function buildSpecialsPdf(pages) {
  if (!pages.length) throw new Error('No specials available.');
  const chunks = [], offsets = [0];
  let size = 0;
  const append = value => {
    const part = typeof value === 'string' ? utf8(value) : value;
    chunks.push(part); size += part.byteLength;
  };
  const object = (id, body, stream) => {
    offsets[id] = size;
    append(`${id} 0 obj\n${body}`);
    if (stream) { append('\nstream\n'); append(stream); append('\nendstream'); }
    append('\nendobj\n');
  };
  append('%PDF-1.4\n'); append(new Uint8Array([37, 226, 227, 207, 211, 10]));
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  for (const [i, bytes] of pages.entries()) {
    const { width, height, components, adobe } = jpegPageInfo(bytes);
    const scale = Math.min(612 / width, 792 / height);
    const w = (width * scale).toFixed(4), h = (height * scale).toFixed(4);
    const page = 3 + i * 3, image = page + 1, content = page + 2;
    const color = components === 1 ? 'DeviceGray' : components === 4 ? 'DeviceCMYK' : 'DeviceRGB';
    const decode = components === 4 && adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
    object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`);
    object(image, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /${color} /BitsPerComponent 8 /Filter /DCTDecode${decode} /Length ${bytes.byteLength} >>`, bytes);
    const commands = utf8(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q\n`);
    object(content, `<< /Length ${commands.byteLength} >>`, commands);
  }
  const xref = size;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) append(`${String(offset).padStart(10, '0')} 00000 n \n`);
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

export async function fetchSpecialsPdf(urls, signal) {
  if (!urls.length) throw new Error('No specials available.');
  let total = 0;
  const pages = [];
  for (const url of urls) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('A specials page could not be downloaded.');
    const page = new Uint8Array(await response.arrayBuffer());
    total += page.byteLength;
    if (total > MAX_BYTES) throw new Error('The specials PDF is too large to download in this browser.');
    jpegPageInfo(page);
    pages.push(page);
  }
  if (signal?.aborted) throw new DOMException('Download cancelled.', 'AbortError');
  return buildSpecialsPdf(pages);
}

export function saveSpecialsPdf(pdf) {
  const url = URL.createObjectURL(pdf);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Prime-Line-Weekly-Specials.pdf';
  document.body.append(link);
  try { link.click(); } finally {
    link.remove();
    // Let browsers (including mobile Safari) access the URL before cleanup.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
