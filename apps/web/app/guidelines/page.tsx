import { contributionPolicy } from '@opentimeline/events/publishing-policy'
import { MarkdownText } from '@/components/markdown'

export const metadata = { title: 'Conduct and publishing' }

export default function Guidelines() {
  return (
    <main className="standalone-event policy-page" id="main-content">
      <header>
        <a href="/">← Timeline</a>
        <h1>Make the story useful.</h1>
        <p>Our shared rules for people, agents and integrations. Version {contributionPolicy.version}.</p>
        <nav aria-label="Guidelines sections">
          <a href="#conduct">Code of Conduct</a>
          <a href="#publishing">Publishing guidelines</a>
        </nav>
      </header>
      <section className="event-markdown" id="conduct" aria-label="Code of Conduct">
        <MarkdownText text={contributionPolicy.conduct} />
      </section>
      <section className="event-markdown" id="publishing" aria-label="Publishing guidelines">
        <MarkdownText text={contributionPolicy.publishing} />
      </section>
    </main>
  )
}
