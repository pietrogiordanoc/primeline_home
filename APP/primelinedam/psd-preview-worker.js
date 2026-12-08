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
    for (const source of [psd.canvas, psd.imageResources?.thumbnail]) {
      if (!source || !source.width || !source.height) continue;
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
      if (!visible || allWhite) continue;
      const preview = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 });
      if (preview.type !== 'image/webp') throw new Error('WebP conversion is unavailable.');
      self.postMessage({ preview });
      return;
    }
    self.postMessage({ preview: null });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
