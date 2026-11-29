'use client'
import type { ChartBlock } from '@opentimeline/events'

const colors = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)']
const format = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
export function EventBars({ block }: { block: ChartBlock }) {
  const maximum = Math.max(
    1,
    ...block.labels.map((_, i) =>
      block.chart === 'stacked'
        ? block.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0)
        : Math.max(...block.series.map((s) => s.values[i] ?? 0)),
    ),
  )
  const value = (n: number | null) =>
    n === null ? 'Not measured' : `${format.format(n)}${block.unit ? ` ${block.unit}` : ''}`
  return (
    <figure className={`content-chart categorical-chart chart-${block.chart}`}>
      <figcaption>
        <strong>{block.title}</strong>
        <p>{block.summary}</p>
      </figcaption>
      <div className="categorical-legend">
        {block.series.map((s, i) => (
          <span key={s.name}>
            <i style={{ background: colors[i] }} aria-hidden="true" />
            {s.name}
          </span>
        ))}
      </div>
      <dl className="categorical-values">
        {block.labels.map((label, i) => (
          <div key={label}>
            <dt>{label}</dt>
            {block.chart === 'stacked' && (
              <div className="categorical-stack" aria-hidden="true">
                {block.series.map((series, j) => (
                  <i
                    key={series.name}
                    style={{ width: `${(100 * (series.values[i] ?? 0)) / maximum}%`, background: colors[j] }}
                  />
                ))}
              </div>
            )}
            <dd className={block.chart === 'stacked' ? 'stacked-values' : ''}>
              {block.series.map((s, j) => (
                <div className="categorical-value" key={s.name}>
                  <span>
                    {s.name}: <b>{value(s.values[i])}</b>
                  </span>
                  {block.chart !== 'stat' && block.chart !== 'stacked' && (
                    <div
                      className="categorical-track"
                      aria-hidden="true"
                      style={
                        block.chart === 'bar' ? { height: `${(140 * (s.values[i] ?? 0)) / maximum}px` } : undefined
                      }
                    >
                      <i
                        style={{
                          width: block.chart === 'bar' ? '100%' : `${(100 * (s.values[i] ?? 0)) / maximum}%`,
                          background: colors[j],
                        }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <details className="chart-data">
        <summary>View data table</summary>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: wide tables need keyboard scrolling */}
        <section className="data-table-scroll chart-table-scroll" tabIndex={0} aria-label={`${block.title} data`}>
          <table>
            <caption>{block.title}</caption>
            <thead>
              <tr>
                <th scope="col">Label</th>
                {block.series.map((s) => (
                  <th key={s.name} scope="col">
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
                    <td key={s.name}>{value(s.values[i])}</td>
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
          <a href={block.source.url} target="_blank" rel="noreferrer">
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
