'use client'
import type { ChartBlock } from '@opentimeline/events'
import { useEffect, useId, useRef, useState } from 'react'

import { EventBars } from './event-bars'

const colors = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)']
const dashes = [undefined, '8 4', '2 4', '10 3 2 3']
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

export function EventChart({ block }: { block: ChartBlock }) {
  return block.chart === 'line' ? <LineChart block={block} /> : <EventBars block={block} />
}
function LineChart({ block }: { block: ChartBlock }) {
  const id = useId()
  const svg = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(600)
  useEffect(() => {
    const element = svg.current
    if (!element) return
    const resize = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)))
    resize.observe(element)
    return () => resize.disconnect()
  }, [])
  const right = width - 16
  const plotWidth = right - 48
  const [point, setPoint] = useState(block.labels.length - 1)
  const [hidden, setHidden] = useState<string[]>([])
  const visible = block.series.filter((s) => !hidden.includes(s.name))
  const values = visible.flatMap((s) => s.values.filter((v): v is number => v !== null))
  const low = Math.min(0, ...values),
    high = Math.max(0, ...values)
  const span = high - low || 1
  const x = (i: number) => 48 + (i * plotWidth) / (block.labels.length - 1)
  const y = (value: number) => 200 - ((value - low) / span) * 168
  const valueLabel = (value: number | null) =>
    value === null ? 'Not measured' : `${number.format(value)}${block.unit ? ` ${block.unit}` : ''}`
  return (
    <figure className="content-chart" aria-labelledby={`${id}-title`}>
      <figcaption>
        <strong id={`${id}-title`}>{block.title}</strong>
        <p>{block.summary}</p>
      </figcaption>
      <div className="chart-legend">
        {block.series.map((series, index) => (
          <button
            type="button"
            key={series.name}
            aria-pressed={!hidden.includes(series.name)}
            disabled={visible.length === 1 && !hidden.includes(series.name)}
            onClick={() =>
              setHidden((current) =>
                current.includes(series.name) ? current.filter((n) => n !== series.name) : [...current, series.name],
              )
            }
          >
            <svg width="18" height="10" aria-hidden="true">
              <path d="M0 5H18" stroke={colors[index]} strokeWidth="3" strokeDasharray={dashes[index]} />
            </svg>
            {series.name}
          </button>
        ))}
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${width} 232`}
        role="img"
        aria-label={`${block.title}. ${block.summary} Full values in the data table below.`}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          setPoint(
            Math.max(
              0,
              Math.min(
                block.labels.length - 1,
                Math.round(
                  ((((e.clientX - rect.left) / rect.width) * width - 48) / plotWidth) * (block.labels.length - 1),
                ),
              ),
            ),
          )
        }}
      >
        {[0, 1, 2, 3, 4].map((tick) => {
          const value = low + (span * tick) / 4
          return (
            <g key={tick}>
              <path d={`M48 ${y(value)}H${right}`} className="chart-grid" />
              <text x="40" y={y(value) + 4} textAnchor="end">
                {compact.format(value)}
              </text>
            </g>
          )
        })}
        {block.series.map((series, index) => {
          if (hidden.includes(series.name)) return null
          const path = series.values
            .map((value, i) =>
              value === null ? '' : `${i === 0 || series.values[i - 1] === null ? 'M' : 'L'}${x(i)} ${y(value)}`,
            )
            .join(' ')
          return (
            <g key={series.name}>
              <path d={path} fill="none" stroke={colors[index]} strokeWidth="2.5" strokeDasharray={dashes[index]} />
              {series.values.map((value, i) =>
                value === null ? null : (
                  <circle
                    key={block.labels[i]}
                    cx={x(i)}
                    cy={y(value)}
                    r={i === point ? 4.5 : 2}
                    fill={colors[index]}
                  />
                ),
              )}
            </g>
          )
        })}
        <path d={`M${x(point)} 24V200`} className="chart-cursor" />
        <text x="48" y="224">
          {block.labels[0]}
        </text>
        <text x={right} y="224" textAnchor="end">
          {block.labels.at(-1)}
        </text>
      </svg>
      <div className="chart-readout" role="status" aria-live="off">
        <strong>{block.labels[point]}</strong>
        {visible.map((series) => (
          <span key={series.name}>
            {series.name} <b>{valueLabel(series.values[point])}</b>
          </span>
        ))}
      </div>
      <label className="chart-scrubber">
        <span>Explore values</span>
        <input
          type="range"
          min="0"
          max={block.labels.length - 1}
          value={point}
          aria-valuetext={`${block.labels[point]}. ${visible.map((s) => `${s.name}: ${valueLabel(s.values[point])}`).join('. ')}`}
          onChange={(e) => setPoint(Number(e.target.value))}
        />
      </label>
      <details className="chart-data">
        <summary>View data table</summary>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: scrolling wide data tables must be keyboard accessible */}
        <section className="data-table-scroll chart-table-scroll" tabIndex={0} aria-label={`${block.title} data`}>
          <table>
            <caption>
              {block.title}
              {block.unit ? ` (${block.unit})` : ''}
            </caption>
            <thead>
              <tr>
                <th scope="col">Label</th>
                {block.series.map((s) => (
                  <th scope="col" key={s.name}>
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.labels.map((label, i) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {block.series.map((s) => (
                    <td key={s.name}>{valueLabel(s.values[i])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </details>
      <footer>
        Source:{' '}
        {block.source.url ? (
          <a href={block.source.url} target="_blank" rel="noopener noreferrer">
            {block.source.label}
          </a>
        ) : (
          block.source.label
        )}
        {block.caveat && <p>{block.caveat}</p>}
      </footer>
    </figure>
  )
}
