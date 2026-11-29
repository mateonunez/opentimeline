import type { TableBlock } from '@opentimeline/events'
import { previewTableRows } from '@/lib/event-preview'

export function EventTable({ block, preview = false }: { block: TableBlock; preview?: boolean }) {
  const rows = preview ? block.rows.slice(0, previewTableRows) : block.rows
  const numericColumns = block.columns.map(
    (_, column) =>
      block.rows.some((row) => typeof row[column] === 'number') &&
      block.rows.every((row) => row[column] === null || typeof row[column] === 'number'),
  )
  return (
    <figure className="content-chart">
      <figcaption>
        <strong>{block.title}</strong>
      </figcaption>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: wide tables need keyboard scrolling */}
      <section className="data-table-scroll content-table" tabIndex={0} aria-label={`${block.title} data`}>
        <table>
          <caption className="visually-hidden">{block.title}</caption>
          <thead>
            <tr>
              {block.columns.map((column, index) => (
                <th key={column} scope="col" className={numericColumns[index] ? 'numeric' : undefined}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={String(index)}>
                {row.map((value, column) => (
                  <td key={block.columns[column]} className={numericColumns[column] ? 'numeric' : undefined}>
                    {value === null ? 'Not measured' : value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <footer>
        Source:{' '}
        {block.source.url ? (
          <a href={block.source.url} target="_blank" rel="noreferrer">
            {block.source.label}
          </a>
        ) : (
          block.source.label
        )}
      </footer>
    </figure>
  )
}
