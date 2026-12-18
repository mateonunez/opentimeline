'use client'

import type { ChartBlock, ContentBlock, TableBlock, VideoBlock } from '@opentimeline/events'
import { ArrowUpRight, FileText } from 'lucide-react'
import Image from 'next/image'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from './ui/button'

const asset = (id: string) => `/api/timeline/assets/${id}`

export function ImmersiveEvidence({ block, active, story }: { block: ContentBlock; active: boolean; story: string }) {
  if (block.type === 'video') return <ImmersiveVideo block={block} active={active} />
  if (block.type === 'image')
    return (
      <figure className="immersive-picture">
        <a href={asset(block.assetId)} target="_blank" rel="noopener noreferrer">
          <Image src={asset(block.assetId)} alt={block.alt} width={1200} height={800} unoptimized />
        </a>
        {block.caption && <figcaption>{block.caption}</figcaption>}
      </figure>
    )
  if (block.type === 'table') return <ImmersiveTable block={block} />
  if (block.type === 'chart') return <ImmersiveChart block={block} />
  if (block.type === 'artifact')
    return (
      <a href={story} className="immersive-document">
        <FileText size={30} aria-hidden="true" />
        <span>
          <strong>{block.title}</strong>
          <span>{block.description}</span>
        </span>
        <ArrowUpRight size={18} aria-hidden="true" />
      </a>
    )
  return null
}

function ImmersiveVideo({ block, active }: { block: VideoBlock; active: boolean }) {
  const player = useRef<HTMLVideoElement>(null)
  const description = useId()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const video = player.current
    if (!video || !active || failed) return
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const pauseIfHidden = () => {
      if (document.hidden || motion.matches) video.pause()
    }
    if (!document.hidden && !motion.matches) void video.play().catch(() => {})
    document.addEventListener('visibilitychange', pauseIfHidden)
    motion.addEventListener('change', pauseIfHidden)
    return () => {
      video.pause()
      document.removeEventListener('visibilitychange', pauseIfHidden)
      motion.removeEventListener('change', pauseIfHidden)
    }
  }, [active, failed])

  return (
    <figure className="immersive-film">
      {failed ? (
        <div className="immersive-media-error">
          <p role="alert">Could not load this video.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setAttempt((value) => value + 1)
              setFailed(false)
            }}
          >
            Retry video
          </Button>
        </div>
      ) : (
        <video
          key={attempt}
          ref={player}
          preload="metadata"
          playsInline
          muted
          controls
          poster={block.posterAssetId ? asset(block.posterAssetId) : undefined}
          src={attempt ? `${asset(block.assetId)}?attempt=${attempt}` : asset(block.assetId)}
          aria-describedby={description}
          onError={() => setFailed(true)}
        />
      )}
      <figcaption id={description}>{block.description}</figcaption>
    </figure>
  )
}

function ImmersiveSource({ source }: { source: TableBlock['source'] }) {
  return (
    <figcaption className="immersive-source">
      {source.url ? (
        <a href={source.url} target="_blank" rel="noopener noreferrer">
          {source.label}
        </a>
      ) : (
        source.label
      )}
    </figcaption>
  )
}

function ImmersiveTable({ block }: { block: TableBlock }) {
  return (
    <figure className="immersive-data">
      <h3>{block.title}</h3>
      <div className="immersive-records">
        {block.rows.slice(0, 2).map((row, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: immutable ordered table rows
          <dl key={index}>
            {row.map((value, column) => (
              <div key={block.columns[column]}>
                <dt>{block.columns[column]}</dt>
                <dd>{value ?? 'Not measured'}</dd>
              </div>
            ))}
          </dl>
        ))}
      </div>
      <ImmersiveSource source={block.source} />
    </figure>
  )
}

function ImmersiveChart({ block }: { block: ChartBlock }) {
  const end = block.labels.length - 1
  const unit = block.unit ? ` ${block.unit}` : ''
  return (
    <figure className="immersive-data">
      <h3>{block.title}</h3>
      <p className="immersive-data-period">{block.labels[end]}</p>
      <dl className="immersive-values">
        {block.series.map((series) => (
          <div key={series.name}>
            <dt>{series.name}</dt>
            <dd>{series.values[end] === null ? 'Not measured' : `${series.values[end]}${unit}`}</dd>
          </div>
        ))}
      </dl>
      <p className="immersive-data-summary">{block.summary}</p>
      <ImmersiveSource source={block.source} />
    </figure>
  )
}
