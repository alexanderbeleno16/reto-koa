export function setVideoState(video: HTMLVideoElement): void {
  Object.defineProperties(video, {
    videoWidth: { configurable: true, value: 640 },
    videoHeight: { configurable: true, value: 480 },
    readyState: { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA },
  });
}

export function alternatingPixels(width: number, height: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const value = index % 2 === 0 ? 40 : 210;
    pixels.set([value, value, value, 255], index * 4);
  }
  return pixels;
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

export function restoreStyle(element: HTMLElement, style: string | null): void {
  if (style === null) {
    element.removeAttribute('style');
  } else {
    element.setAttribute('style', style);
  }
}
