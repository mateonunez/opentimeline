import Image from 'next/image'

export function Brand({ href = '/' }: { href?: string }) {
  return (
    <a href={href} className="brand" aria-label="OpenTimeline home">
      <Image className="brand-symbol" src="/assets/timeline-mark.svg" width={40} height={40} alt="" />
      <span className="brand-copy">
        <strong className="brand-wordmark">OpenTimeline</strong>
      </span>
    </a>
  )
}
