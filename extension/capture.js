// Use inward rounding so adjacent pixels cannot spill into the crop.
export function cropRect(rect, viewport, bitmap) {
  const sx = bitmap.width / viewport.width;
  const sy = bitmap.height / viewport.height;
  const x = Math.max(0, Math.ceil(rect.left * sx));
  const y = Math.max(0, Math.ceil(rect.top * sy));
  const right = Math.min(bitmap.width, Math.floor((rect.left + rect.width) * sx));
  const bottom = Math.min(bitmap.height, Math.floor((rect.top + rect.height) * sy));
  if (![x,y,right,bottom].every(Number.isFinite) || right <= x || bottom <= y) return null;
  return {x, y, width:right-x, height:bottom-y};
}

export async function captureCrop(tab, region, signal) {
  async function checkActive() {
    const [current] = await chrome.tabs.query({windowId:tab.windowId, active:true});
    signal.throwIfAborted();
    if (current?.id !== tab.id) throw Error('tab changed');
  }
  await checkActive();
  const screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, {format:'png'});
  await checkActive();
  // Decode the local screenshot only in the worker, then discard everything outside the image.
  const bitmap = await createImageBitmap(await (await fetch(screenshot)).blob());
  try {
    const area = cropRect(region.rect, region.viewport, bitmap);
    if (!area) throw Error('outside viewport');
    const { x,y,width,height } = area;
    const scale = Math.min(1, 2560 / Math.max(width, height));
    const out = new OffscreenCanvas(Math.max(1,Math.round(width * scale)), Math.max(1,Math.round(height * scale)));
    out.getContext('2d').drawImage(bitmap, x,y,width,height, 0,0,out.width,out.height);
    const blob = await out.convertToBlob({type:'image/png'});
    const reader = new FileReader();
    const url = await new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    await checkActive();
    return url;
  } finally {
    bitmap.close();
  }
}
