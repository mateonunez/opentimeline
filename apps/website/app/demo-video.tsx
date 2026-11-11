'use client'
import { useEffect, useRef } from 'react'
import { site } from '@/content/site'

/** The demo plays muted on a loop, with controls; people who ask for reduced motion get the still until they press play. */
export function DemoVideo() {
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) video.current?.pause()
  }, [])
  return (
    <video
      ref={video}
      className="demo-video"
      src={site.video.src}
      poster={site.video.poster}
      width={site.video.width}
      height={site.video.height}
      autoPlay
      muted
      loop
      playsInline
      controls
      preload="metadata"
      aria-label={`${site.video.title}. ${site.video.description}`}
    />
  )
}
