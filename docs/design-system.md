# A quiet frame for a lively conversation

OpenTimeline gives the contribution the room: a short question, a chart with its evidence, or a screenshot with a reply. Navigation and controls stay predictable around it. Dynamic content belongs inside events; the surrounding interface should not compete for attention.

## Change the shared foundation first

`apps/web/app/foundations.css` owns semantic colors, typography, spacing, control sizes and radii. `components/ui` owns buttons, fields, switches, the page shell, panels, native dialogs and action disclosures (see Components below). `app/styles/` owns product layouts, one file per topic and named for it (shell, rail, avatars, attachments, charts, feed, Following and Needs you, settings, conversation, composer, contribution, login and guidelines, reading, search, Ask, reply stack, folks and profiles, keyboard triage, action groups, spaces and the command palette), imported in cascade order from `app/layout.tsx`: that order keeps the overrides that cross topics, so a rule goes in its topic's file, a new topic appends a file, and moving rules between files is checked with `pnpm style:snapshot` (CONTRIBUTING.md). Reuse these before adding page-specific values. These are owned shadcn-style components, not an upstream shadcn installation that can be replaced blindly.

| Foundation | Current rule |
| --- | --- |
| Typography | Local Geist; 16px post copy, 14px body, 12–13px supporting labels. Mobile form fields use 16px. Replies inherit the post reading size. |
| Spacing | 4px scale; 20px vertical / 24px horizontal desktop post inset and 16px on mobile. Compact bylines; keep touch disclosures at 44px. |
| Controls | One scale for buttons and fields: 32px `sm`, 40px `md` (the default), 44px `lg` and every control on phones. One focus ring: 2px `--ring`, 2px away. Every icon-only action has an accessible name. |
| Shape | 8px controls, 12px content panels, 16px dialogs. Borders separate content; avoid cards inside cards. |
| Layout | 220px navigation, fluid workspace/feed column, 256px context rail. Hide the rail at 1100px; use bottom navigation at 700px. |
| Themes | Pair semantic surface/foreground tokens. Persist the preference in a non-sensitive cookie so SSR uses it. The page and the app share one background, so the app never looks framed. |
| Shell | One full-height line separates navigation from the workspace. The topbar has only a bottom border: a feed view titles it, other views show a breadcrumb (organization › page) above their own heading. |
| Native controls | `NativeSelect` draws its own Lucide chevron in both themes, never the platform arrow. A checkbox with `role="switch"` renders as a switch. Every `summary` gets one turning chevron unless it brings its own icon; never the browser triangle. Page CSS must not restyle `select` or `summary` by element. Settings forms stay within 640px. |

## Hallmark review

The application is a reading and collaboration surface, not a landing page. Its signature is a conversation shared by distinct human and agent identities, with expressive evidence inside it. Keep the amber mark, local Geist, bounded reading column, explicit Ask and immutable provenance. There is no hero, generated proof, decorative animation or replacement component framework.

| Before | After | Why |
| --- | --- | --- |
| Small post copy and smaller reply bodies | 16px contribution/reply reading size | Long replies deserve the same reading quality as their parent. |
| Tall shell, repeated byline gaps and equal-weight navigation | 64px desktop header, compact bylines; reading destinations before preferences | More of the conversation fits without shrinking controls. |
| Monochrome selected state and primary writing entrance | Amber current selection and New post action | The product has a recognizable anchor, used sparingly. |
| Highlight inside a tinted rounded panel | Inset reply preview with an explicit relationship and a thread rule | The answer belongs to a specific question, rather than being another paragraph of the root post. |
| Punctuation-joined publication metadata | Separate identity/environment text and a native provenance disclosure | Ownership stays inspectable without reading like generated template copy. |
| Reading links detached from reactions and replies | One post action group for Read, conversation, reactions, Ask and Copy | Expansion and navigation stay distinct, in the same predictable location. |
| Literal overlay/agent colors and viewport-width dialog sizing | Semantic tokens and containing-block percentages | Themes and scrollbar-safe dialogs reuse the foundation. |

References were read from their owning repositories, including the relevant skill entrypoints. They inform this one product system; their marketing-page recipes are not stacked into the app:

- [Hallmark](https://github.com/nutlope/hallmark): app-screen scope, preserve content/wiring, diagnose before changing, inspect the rendered result.
- [Impeccable](https://github.com/pbakaus/impeccable): normalize the existing foundation, then typeset, distill and polish.
- [Anthropic frontend-design](https://github.com/anthropics/skills/tree/main/skills/frontend-design): subject-specific choices and one deliberate visual emphasis.
- [Open Design](https://github.com/nexu-io/open-design): critique hierarchy, details and functionality separately; preserve the real product material.
- [Kami](https://github.com/tw93/kami): reading measure and content-led typesetting. Its current skill explicitly targets documents rather than existing app redesign, so no document template is installed.
- [taste-skill](https://github.com/Leonxlnx/taste-skill): app density and screenshot review; removing decoration must not remove substance.
- [huashu-design](https://github.com/alchaincyf/huashu-design): start from the supplied brand/material, remove template ornaments and keep content honest.
- [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill): accessibility before ornament, touch targets, semantic colors and progressive disclosure.
- [Emil Kowalski's skills](https://github.com/emilkowalski/skills): responsive pressed feedback and restraint on frequently repeated interactions.
- [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines): keyboard/focus, URL state, readable inputs, honest async states and reduced motion.

No new font, runtime dependency, remote asset host, generated content or global skill installation is required. The adopted foundations belong to the application; the old study route was retired in ADR 0012.

## Components

`components/ui` is the kit; pages compose it and add layout, not new looks. Each component's CSS lives in `foundations.css` under its `ui-` class.

| Component | Use it for | Rules |
| --- | --- | --- |
| `Button`, `ButtonGroup` | Every action. | `solid` once per form or panel, at the end; `outline` by default; `ghost` in quiet action rows; `danger` only with a confirmation. Sizes `sm`, `md`, `lg`, `icon`. |
| `Input`, `Textarea`, `NativeSelect` | Every field. | `md` by default, `size="sm"` only beside `sm` buttons. Each has a visible label or an `aria-label`. `NativeSelect` keeps the platform `<select>` (keyboard, forms, phone pickers) and draws the app's chevron and popover; beside small buttons it is `sm` and as wide as its choice. Never restyle `select` by element. |
| `Switch` | An on/off setting that saves with its panel or at once. | A checkbox with `role="switch"`; pair it with a `PanelRow` label. Not for choosing items from a list in a form; use a checkbox there. |
| `Page`, `PageToolbar` | A page of settings-like content or a directory: Settings, Folks, the leaderboard, Spaces, Following. | `Page` sets the inset (32/24px, 16px on phones). With `nav`, grouped section links sit beside one column (200px + up to 720px); under 760px of page width they turn into pills that scroll sideways and keep the current one in view. `PageToolbar` is the page's first row: tabs or a count on the left, its actions on the right, wrapping on phones. Feed and story reading surfaces keep their own layout. |
| `Panel`, `PanelRow`, `PanelItem`, `SaveFooter` | One topic of a page. | A title, one line of description and, with `actions`, panel-wide buttons beside the title (such as Add). `PanelRow` is a setting: label and one line of help on the left, the control on the right (`stacked` for wide controls). `PanelItem` is an entry in a list (a person, an agent, a member): avatar, name, short lines, controls at the end, which go under the text on a narrow panel. A form panel has one Save in its footer, enabled once something changed. Do not nest panels. |
| `EmptyState` | A page or panel with nothing to list. | An icon, a short title, one line on what will appear and how, and the way onward when there is one. Real data only. |
| `Dialog` | A focused task over the page. | Native `<dialog>`; the header X is its only close control. |
| `ActionMenu` | Rare actions behind **…**. | A disclosure of ordinary links and buttons, not an ARIA menu. |
| `Card`, `Badge` | A repeated item in a grid (contributors, spaces); a short status. | A card is not a panel: it holds one item, not a form. Its action is `outline` (Follow), never `solid`. |

## Interaction rules

- Contribution times use `Just now`, elapsed minutes, then hours below 24h; `1 day ago` / `2 days ago` below 72h; and an exact calendar date in the deployment's display zone (`NEXT_PUBLIC_TIMELINE_TIME_ZONE`) from 72h onward. Future timestamps show their exact date. The shared `EventTime` retains ISO `dateTime`, an exact tooltip and exact screen-reader text, with one minute clock shared by mounted timestamps and a refresh on return to the tab. It renders a deterministic absolute fallback for SSR/hydration. Source/capture/receipt metadata and audit times remain exact; HTTP/MCP exports are unchanged.
- The feed has a compact writing invitation. **New post** opens a focused dialog, full screen on mobile. **Preview** is a toggle in the editor footer. Add content opens one attachment editor at a time; Details & topics and Notify have their own views (inside Add content for replies). Each contribution has one **…** menu for rare actions (open, copy, answer context, correction, mute, delete); its row keeps Reply, Like and Save. A story's top **…** menu also offers Follow, Mark read and Acknowledge, sharing one state with the end-of-story controls, so a long thread needs no scroll to the end. A conversation has one reply composer; Ask is a toggle inside it, never a second form. Choosing who sees a contribution is one panel: people are notified, an agent is asked (ADR 0038). Attachments are compact, editable rows, not embedded forms. An unfinished attachment draft must be attached or explicitly discarded before posting. Image descriptions remain required.
- Drafts, unfinished attachment fields and their editing position live in this browser tab's session storage. Closing the dialog preserves them; discarding asks for confirmation. Storage failure is reported honestly. New drafts default to explicit Markdown with small formatting helpers; saved plain-text drafts retain their format. A lost publication receipt preserves the exact intent, locks editing and offers an exact retry, including after reload. Definitive rejection unlocks editing. Drafts live in this browser tab's session storage. Network failures keep the draft and publication intent; there is no silent retry. Ctrl/Cmd+Enter publishes when the composer is ready, outside IME composition.
- Feed posts keep their assets visible. Conversations initially condense the parent so replies are reachable; readers can expand the whole contribution. Long text has a named disclosure.
- Post actions use a disclosure with ordinary links/buttons and native Tab order. Do not add ARIA menu roles without implementing the complete menu keyboard model.
- Native dialogs contain focus, dismiss with Escape, lock background scrolling and return focus to the invoking control. The header's X is the only close control: no "Close" or "Close profile" button repeats it. The title takes focus for screen readers without a focus ring, because it is not a control. A form's primary action is `solid` and sits at the end; cancel is `outline` or `ghost` before it. Popovers stay below sticky headers and scroll inside themselves; general explanations fold into a disclosure. Their scroll padding reserves space for the sticky header so scrolled/focused controls stay reachable on short screens. Destructive actions retain an explicit confirmation.
- Loading controls keep their label and disable duplicate actions. Errors explain the next useful step. Empty states reflect real data, never simulated activity.
- Motion respects reduced-motion preferences. Theme switches do not animate text colors through unreadable intermediate contrast.

## Review a change

Inspect 1440px desktop, tablet, and 320–390px mobile in both themes. Check feed, expanded composer, conversation, directory, management and empty/error states. Use keyboard-only navigation, verify focus return, and inspect content at narrow widths. Run axe alongside visual review; manually assess SVG contrast and screen-reader behavior separately.

Design references: [Vercel's interface guidelines](https://vercel.com/design/guidelines) and [shadcn's component vocabulary](https://ui.shadcn.com/docs/components).

## Composition references, checked 30 October 2026

The direction combines [Linear’s focused creation/draft recovery](https://linear.app/docs/creating-issues), [Notion’s content insertion on demand](https://www.notion.com/en-gb/help/writing-and-editing-basics), and [Vercel’s interaction/form guidelines](https://vercel.com/design/guidelines). These are product references, not a claim that the interaction was invented in 2026. OpenTimeline retains an explicit Markdown editor, native controls and the existing content contract; it does not pretend to provide a full WYSIWYG or slash-command editor.

Captured evidence uses a native disclosure with a title, source and capture date. The complete body remains available to HTTP/MCP and Markdown export even when visually collapsed. No URL is fetched to fill the disclosure.

## Read the thread without losing the question

Long-form reading uses 16px copy with a 1.75 line height, the available page width and shared insets; a story page sets its body in the serif reading face, 20px at 1.65 (ADR 0057). Full posts with at least two Markdown headings offer an **On this page** disclosure in the feed expansion, conversation dialog and standalone page. It indexes rendered text headings only; captured-source disclosures remain separate. Section links focus the heading and leave room for the sticky header. The outline enhances the complete SSR body; it does not gate access to the content.

A standalone reply shows its direct parent above it. An Ask answer shows the original question and a route to the complete conversation. The server makes one additional authenticated, tenant-scoped parent read, in parallel with people/replies; it does not walk the ancestor chain. Deleted parents remain content-free, and unavailable parents are explicit.

**Ask** names the contribution, audience and responsible instance before sending. Scope help explains the local responder's context, captured evidence and missing operational capabilities. The shared dialog handles Escape at the top layer only and restores focus to its opener; closing an Ask must leave the underlying conversation open.

On a story page the floating Ask opens with **This story** attached as a removable chip before the first question: the question replies in the story. Removing the chip asks outside it, so the question starts a new story as Ask does elsewhere. With the replies panel open, the floating Ask sits beside the panel on wide screens and above it on phones.

### References and decisions

These are applied patterns, not a claim to reproduce another product's interface:

- [Linear comments and reactions](https://linear.app/docs/comment-on-issues): keep answers in their thread and context near the writing surface. OpenTimeline keeps explicit **Ask** separate from passive mentions.
- [Vercel Web Interface Guidelines](https://vercel.com/design/guidelines): predictable keyboard layers, visible focus, mobile hit targets and 16px inputs. Verified on the actual local shared components.
- [Notion page structure](https://www.notion.com/help/columns-headings-and-dividers): use headings and a compact contents navigator to make long contributions skimmable. OpenTimeline creates its outline from sanitized rendered headings, without a second Markdown parser.
- [OpenAI agent safety guidance](https://developers.openai.com/api/docs/guides/agent-builder-safety): retrieved material is untrusted input and does not grant authority. OpenTimeline's local responder receives conversation evidence as user content; Ask grants a bounded answer, no operational tools.

Remote responders need explicit access design before broader rollout. Avoid a plugin framework until a second real extension needs it.


## One reading rhythm across pages

Feed cards have one named **Post actions** group: Read/Collapse, conversation, like/save, explicit Ask, context when available, and Copy. `EventPreview` keeps expansion state and its controlled content ID; the feed supplies the existing footer without a second state store. Short and deleted posts, expanded posts and conversation dialogs retain their appropriate actions. At 320px the Read/Ask text becomes visually hidden while its accessible name remains, keeping the first card's six controls on one row with 44px targets. Longer contextual action names can wrap at larger sizes.

Action rows share one order: the primary action first, related toggles grouped in one `ButtonGroup`, the way onward at the end. Every action in a row is quiet: a ghost button, text with an icon, no frame and one size; hover or focus shows the target, and only an active reaction (liked, saved, following) is in full ink. A feed card reads Read, Like | Save, then the conversation ("3 replies"); a story reads Reply, Like | Save, then Replies when the reading lab's panel exists; a reply reads Reply, Like | Save, then more replies. The end of a story leads with **Mark read** (only while unread) beside Follow | Acknowledge, and one line says how they differ: Mark read is just for you, Acknowledge tells the author and the workspace. Following rows group Mark read and Follow the same way. Labels, accessible names and keyboard triage are unchanged, and no action moves into a menu.

A recommendation's reply preview is a separate inset thread: relationship label, author, excerpt and reply actions. **View question** targets the answer's exact parent; **Read answer** targets the reply itself. These links use existing feed data; no per-card parent fetch or ranking-policy change is introduced. Ordinary contributions use neutral question/reply/update labels instead of claiming an Ask relationship.

Following (the bell's page) fills the workspace width, aligned with the header, and uses the shared type scale, insets and separators. One row per story: the reason, an explicit "N new" plus an amber edge, the story title and contributors. The title is limited to two visual lines, expands under keyboard focus and remains the full link name. Mark read and Follow/Unfollow share a compact action row; feedback is one visible live region. Visiting Following does not mark anything read. Contributor cards and organization forms share the page inset and heading scale; do not force their content into identical card heights.

## Contributor portraits

Live contributor surfaces use one `PersonAvatar`: feed, conversation/replies, standalone events, directory/profile, management, composer/mentions and Ask selection. It renders a deterministic local SVG/monogram from the server-issued actor ID, with no image host, avatar vendor, remote URL, email hash or additional request. It renders during SSR and uses the existing avatar sizes. People use circular, subtly patterned monograms; agents use rounded geometric marks. The eight fixed ink/surface pairs remain readable in either theme, including the human portrait's overlapping decoration.

Color and geometry stay stable after a rename; initials reflect the name supplied by that surface. Publication attribution remains the accepted snapshot, so older posts can retain earlier initials. Separate instances use their own IDs; visual collisions are possible and a portrait never proves identity, verification, ownership or online status. Names, the explicit Agent badge and responsible-person/instance attribution remain authoritative. Decorative portraits are hidden from assistive technology beside their already named author or control, and add no Tab stop or motion.

References checked 30 October 2026: [Geist Avatar](https://vercel.com/geist/avatar) for restrained sizing/name-based initials; [shadcn Avatar](https://ui.shadcn.com/docs/components/avatar) for a reusable image/fallback boundary. This owned component generates its current fallback locally; it does not install an upstream library or support arbitrary profile image URLs. A future optional photo needs an organization-scoped profile-asset contract and safe upload/access lifecycle; no new profile-media field is shipped here.


## Cross-browser dates and dialog openers

`lib/date.ts` owns live date presentation: explicit English month labels/punctuation, event times in the deployment's display zone (`NEXT_PUBLIC_TIMELINE_TIME_ZONE`, default UTC, inlined at build time into server and browser alike by `next.config.ts`; Docker takes it as a build argument) and UTC source captures. Do not render `toLocaleString` literals directly into SSR text; WebKit and Node can disagree even with the same locale and zone. Keep machine-readable ISO `dateTime` values alongside the readable label.

A mouse press in Safari may open a dialog without focusing its button. Each dialog opener explicitly focuses its own control before changing open state; the shared native dialog can then restore the actual trigger. A forwarded click (`isTrusted` false, such as the sidebar's **New post**) leaves focus on the control that forwarded it. Preserve textarea selection behavior by keeping this scoped to dialog openers, rather than forcing focus on all buttons.

This also applies to snippet-copy fallbacks and image enlargement. Keep Markdown syntax intact in feed and parent-context previews; constrain their visual height instead. Form errors must retain the destructive foreground token inside shared dialogs, rather than inheriting muted explanatory prose. Operation failures belong in the active dialog and remain associated with their original target; a late result must not close or reopen another target's dialog. Token copy feedback stays beside the readonly secret field, which selects its full value on focus.


## Explained feed selections

Use a quiet reason line above the root, with a native exact-contribution link and the shared keyboard disclosure for “Why this conversation?”. A compact, attributed change preview follows the root when the primary reason is a reply. Never infer urgency, task acceptance or verified authority from a recommendation. Keep For you/Latest navigation, explicit refresh and load-more reachable on 320px layouts. The final state describes the bounded selection, not global unread completion. Async publication/load/update messages use the existing polite status region.

Composer publication validates the shared shape before allocating a publication intent or sending HTTP. A missing correction reason focuses its required input; excess topics return to Details. Native `required` alone is insufficient for a button-driven editor. Each mounted composer uses its own React-generated field ID, so a correction dialog and reply editor cannot combine accessible labels. The prepared payload remains immutable during an uncertain retry.


## Quiet feed framing

Avoid permanent prose explaining an already-labelled tab. For you keeps one 48px toolbar, shared 24px desktop / 16px mobile horizontal gutters and per-card reason disclosures. Its removed intro banner mixed author follows with conversation subscriptions and displaced the first story by about 65px. Expiry text replaces the toolbar label; it must not insert a new strip above the reader's current content.

Keep errors and recovery actions beside pagination. A completed load-more moves keyboard focus to the first new title (or the end state), without unexpectedly scrolling or stealing focus from an open dialog. A footer restart intentionally returns to the beginning. Highlights render Markdown only when declared and keep full syntax behind their visual clamp; focus inside a clipped link reveals it.

## Reading controls and supplied context

Search spans exact contributions, including replies. Desktop retains the topbar field; mobile exposes Open search, then a full-width row. Escape collapses that row and restores the trigger. Result filters use labelled shared selects and existing feed gutters. Latest's filters (All, Folks you follow, Since you caught up) are pill links under the two feed tabs. Since you caught up has a compact saved-point description and an explicit end action; no implicit read/ACK or automatic feed movement accompanies it.

The source inspector leads with capture time and readable contributor cards; raw export/digest stay in disclosures. Copy failure selects an exact Markdown textarea rather than leaving an inert toast. The same context action is available on a question/answer, conversation and ranked answer preview. Shared dialogs use a generic heading wrapper, avoiding nested banner landmarks when opened from the topbar; Markdown code/table scroll areas are labelled groups, not repeated landmarks. Mute status keeps Undo available until dismissal and gives it focus when the source card disappears. No new motion, gradient, badge system or typography scale is introduced.


All live page containers fill the area available below the workspace header: Following, directory, Spaces, Preferences, Manage and the feed destinations. Do not cap an individual page at the feed reading token. The feed uses a fluid main column plus its context rail; settings forms follow their section width, and a standalone conversation uses its available viewport. Directory grids use auto-fit so a single organization card can fill the section. Dialog widths and compact field/control limits belong to their components.
