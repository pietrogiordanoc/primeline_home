importScripts('./vendor/ag-psd.bundle.js');

agPsd.initializeCanvas((width, height) => new OffscreenCanvas(width, height));

self.onmessage = async ({ data }) => {
  const options = { skipLayerImageData: true, skipLinkedFilesData: true, totalMemoryLimit: 128 * 1024 * 1024 };
  try {
    let psd;
    try {
      psd = agPsd.readPsd(data, options);
    } catch (error) {
      psd = agPsd.readPsd(data, { ...options, skipCompositeImageData: true });
    }
    const source = psd.canvas || psd.imageResources?.thumbnail;
    if (!source || !source.width || !source.height) { self.postMessage({ preview: null }); return; }
    const scale = Math.min(1, 1200 / Math.max(source.width, source.height));
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    const preview = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 });
    if (preview.type !== 'image/webp') throw new Error('WebP conversion is unavailable.');
    self.postMessage({ preview });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
