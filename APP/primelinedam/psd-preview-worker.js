importScripts('./vendor/ag-psd.bundle.js');

agPsd.initializeCanvas((width, height) => new OffscreenCanvas(width, height));

function jpegSize(bytes) {
  if (!bytes || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 7) return null;
      return { width: (bytes[offset + 5] << 8) | bytes[offset + 6], height: (bytes[offset + 3] << 8) | bytes[offset + 4] };
    }
    offset += length;
  }
  return null;
}

async function previewImage(source) {
  if (!source || !source.width || !source.height) return null;
  const scale = Math.min(1, 1200 / Math.max(source.width, source.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const context = canvas.getContext('2d');
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let visible = false;
  let allWhite = true;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]) visible = true;
    if (pixels[i] !== 255 || pixels[i + 1] !== 255 || pixels[i + 2] !== 255 || pixels[i + 3] !== 255) allWhite = false;
    if (visible && !allWhite) break;
  }
  if (!visible || allWhite) return null;
  const preview = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 });
  if (preview.type !== 'image/webp') throw new Error('WebP conversion is unavailable.');
  return preview;
}

self.onmessage = async ({ data: { data, skipComposite } }) => {
  const options = { skipLayerImageData: true, skipLinkedFilesData: true, useRawThumbnail: true, totalMemoryLimit: 128 * 1024 * 1024 };
  try {
    let raw;
    try {
      raw = agPsd.readPsd(data, { ...options, skipCompositeImageData: true }).imageResources?.thumbnailRaw;
    } catch (error) {
      console.debug('Embedded PSD thumbnail unavailable:', error.message);
    }
    const size = jpegSize(raw?.data);
    if (size?.width && size.height && size.width <= 4096 && size.height <= 4096 && size.width * size.height <= 4 * 1000 * 1000) {
      let bitmap;
      try {
        bitmap = await createImageBitmap(new Blob([raw.data], { type: 'image/jpeg' }));
        const preview = await previewImage(bitmap);
        if (preview) { self.postMessage({ preview }); return; }
      } catch (error) {
        console.debug('Embedded PSD thumbnail could not be decoded:', error.message);
      } finally {
        bitmap?.close();
      }
    }
    if (!skipComposite) {
      const psd = agPsd.readPsd(data, options);
      const preview = await previewImage(psd.canvas);
      if (preview) { self.postMessage({ preview }); return; }
    }
    self.postMessage({ preview: null });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
