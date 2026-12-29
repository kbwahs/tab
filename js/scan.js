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

  // Android phones often need help to focus. iPhones manage on their own.
  const CAMERA = 'tab.camera';
  const isAndroid = () => /Android/i.test(navigator.userAgent);
  const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };

  async function openCamera() {
    const chosen = isAndroid() && localStorage.getItem(CAMERA);
    if (chosen) {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: false, video: { deviceId: { exact: chosen }, ...size } });
      } catch { localStorage.removeItem(CAMERA); } // that camera is gone; use the usual one
    }
    return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, ...size } });
  }

  // Keeps the camera focusing, and offers what else this phone allows: tap, zoom, another lens.
  async function helpFocus(media, video, tools, restart) {
    const [track] = media.getVideoTracks();
    const can = track.getCapabilities?.() || {};
    const modes = can.focusMode || [];
    let zoom = null;
    const apply = (focusMode) => {
      const wanted = { ...(modes.includes(focusMode) ? { focusMode } : {}), ...(zoom ? { zoom } : {}) };
      return track.applyConstraints({ advanced: [wanted] }).catch(() => {});
    };
    await apply('continuous');

    video.onclick = async () => {
      if (!modes.includes('single-shot')) return;
      await apply('single-shot');
      setTimeout(() => apply('continuous'), 1500);
    };

    if (can.zoom && can.zoom.max >= 2) {
      // Zoomed in, you can hold the phone farther back, where it focuses better.
      const closer = button('Zoom 2×', () => {
        zoom = zoom === 2 ? Math.max(1, can.zoom.min) : 2;
        closer.textContent = zoom === 2 ? 'Zoom out' : 'Zoom 2×';
        apply('continuous');
      });
      tools.append(closer);
    }

    const devices = await navigator.mediaDevices.enumerateDevices?.().catch(() => []) || [];
    const backs = devices.filter((d) => d.kind === 'videoinput' && /back|rear|environment/i.test(d.label));
    if (backs.length < 2 || stream !== media) return;
    tools.append(button('Blurry? Try another camera', () => {
      const at = backs.findIndex((d) => d.deviceId === track.getSettings().deviceId);
      localStorage.setItem(CAMERA, backs[(at + 1) % backs.length].deviceId);
      restart();
    }));
  }

  async function start(video, onCode, onError, tools) {
    stop();
    tools?.replaceChildren();
    const mine = session;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera');
      const media = await openCamera();
      if (mine !== session) { media.getTracks().forEach((t) => t.stop()); return; }
      stream = media;
      video.srcObject = media;
      await video.play();
      if (mine !== session) return;
      if (isAndroid() && tools) helpFocus(media, video, tools, () => start(video, onCode, onError, tools));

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
