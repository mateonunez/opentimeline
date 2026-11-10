const settle = (video: HTMLVideoElement, event: string, ms: number) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    video.addEventListener(
      event,
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
    video.addEventListener('error', () => reject(new Error('decode')), { once: true })
  })

/** Draws one early frame of a chosen local video as a JPEG poster; null when this browser cannot decode it. */
export async function capturePoster(file: File, maxWidth = 1280): Promise<Blob | null> {
  const url = URL.createObjectURL(file),
    video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = url
  try {
    await settle(video, 'loadeddata', 10000)
    video.currentTime = Math.min(3, (video.duration || 0) / 4)
    await settle(video, 'seeked', 10000)
    const scale = Math.min(1, maxWidth / video.videoWidth),
      canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  } catch {
    return null
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}
