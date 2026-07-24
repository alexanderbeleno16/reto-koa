export function readDownscaledVideoFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  analysisWidth: number,
): ImageData {
  canvas.width = analysisWidth;
  canvas.height = Math.max(1, Math.round((analysisWidth * video.videoHeight) / video.videoWidth));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) {
    throw new Error('Canvas analysis is unavailable.');
  }

  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}
