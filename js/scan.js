// Reads product barcodes from the camera or from a photo. Nothing is uploaded.
'use strict';

const Scanner = (() => {
  const options = { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'], tryHarder: true, maxNumberOfSymbols: 1 };
  let prepared = false;
  let stream = null;
  let session = 0;

  function prepare() {
    if (prepared) return;
    // Load the decoder from our own folder, never from the internet.
    ZXingWASM.prepareZXingModule({
      overrides: {
        locateFile: (path, prefix) => (path.endsWith('.wasm')
          ? new URL('vendor/zxing/zxing_reader.wasm', document.baseURI).href
          : prefix + path),
      },
    });
    prepared = true;
  }

  async function decode(image) {
    prepare();
    const [hit] = await ZXingWASM.readBarcodes(image, options);
    if (!hit?.text) return null;
    const digits = hit.text.replace(/\D/g, '');
    return /upc-?e/i.test(hit.format) ? Lookup.expandUpcE(digits) : digits;
  }

  function stop() {
    session += 1;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
  }

  async function start(video, onCode, onError) {
    stop();
    const mine = session;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera');
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      if (mine !== session) { media.getTracks().forEach((t) => t.stop()); return; }
      stream = media;
      video.srcObject = media;
      await video.play();

      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      let previous = null;
      while (mine === session) {
        if (video.videoWidth) {
          // Only the middle band, which matches the guide on screen.
          const width = Math.round(video.videoWidth * 0.9);
          const height = Math.round(video.videoHeight * 0.5);
          canvas.width = width;
          canvas.height = height;
          context.drawImage(video,
            (video.videoWidth - width) / 2, (video.videoHeight - height) / 2, width, height,
            0, 0, width, height);
          const code = await decode(context.getImageData(0, 0, width, height));
          if (mine !== session) return;
          // Two matching reads in a row, to avoid misreads.
          if (code && code === previous) { stop(); onCode(code); return; }
          if (code) previous = code;
        }
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    } catch (error) {
      if (mine !== session) return;
      stop();
      onError(error);
    }
  }

  return { start, stop, decode };
})();
