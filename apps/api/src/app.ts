import { readFileSync } from 'node:fs'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import {
  ActorInput,
  AgentEnrollmentInput,
  type AgentEnrollmentRedeem,
  AgentEnrollmentRedeemInput,
  type AgentEnrollmentRequest,
  ArtifactAssetInput,
  AskAnswerInput,
  AskFailureInput,
  AskJobName,
  AskJobsInput,
  AskLeaseInput,
  AskPermissionInput,
  AskProgressInput,
  AssetInput,
  type AttentionAck,
  AttentionAckInput,
  artifactLimits,
  askClaimWaitMs,
  BranchInput,
  type BranchWrite,
  type CardActivity,
  CardActivityInput,
  type CatchUpInput,
  CatchUpQuery,
  CheckpointInput,
  type ConversationChangesInput,
  ConversationChangesQuery,
  ConversationInput,
  DecisionInput,
  DecisionsQuery,
  deploymentTier,
  type EventRead,
  EventReadInput,
  ExportQuery,
  FeaturePreviewInput,
  type FeaturePreviewKey,
  FeaturePreviewUseInput,
  FeedQuery,
  FlagInput,
  Id,
  IdentityInput,
  type IdentityUpdate,
  LaneInput,
  type NewActor,
  OrganizationInput,
  type OrganizationSettings,
  type Preferences,
  PreferencesInput,
  type Principal,
  ProfileInput,
  type ProfileUpdate,
  type Publish,
  PublishInput,
  PublishingAllowanceInput,
  type PublishingAllowanceUpdate,
  RankedFeedQuery,
  type Reading,
  ReadingInput,
  RecapSourcesQuery,
  RefQuery,
  RelevanceInput,
  type RelevanceValue,
  RetiredInput,
  type Role,
  RoleInput,
  SavedSearchInput,
  type SavedSearchWrite,
  type SearchInput,
  SearchQuery,
  SessionUpdateInput,
  SignalQuery,
  SignalsInput,
  type SignalWrite,
  type SourceLookup,
  SourceQuery,
  SpaceArchiveInput,
  SpaceFollowInput,
  SpaceInput,
  SpaceMemberInput,
  SpaceRef,
  type SpaceRole,
  SpacesQuery,
  type SpaceUpdate,
  SpaceUpdateInput,
  type SpaceWrite,
  type StoryState,
  StoryStatusInput,
  SuccessorInput,
  TokenInput,
  type TokenScope,
  videoLimits,
} from '@opentimeline/events'
import { schemaReady } from '@opentimeline/events/database'
import { contributionPolicy } from '@opentimeline/events/publishing-policy'
import {
  createService,
  type Embedder,
  type Result,
  TimelineError,
  type TimelineService,
} from '@opentimeline/events/service'
import { type Static, Type } from '@sinclair/typebox'
import Fastify, { type FastifyError, type FastifyReply, type FastifyRequest, LogController } from 'fastify'
import fp from 'fastify-plugin'
import type pg from 'pg'
import { createAskWake } from './ask-wake.ts'
import { authConfiguration, type ExternalAuth, verifyExternal } from './auth.ts'
import { previewGitHubPull, versionGitHubPull } from './github-pull.ts'
import { postgresRateLimitStore } from './rate-limit-store.ts'

/** One `bytes=` range. Other or malformed forms are ignored and the whole file is served (RFC 9110 §14.2). */
export function byteRange(header: string | undefined, size: number): [number, number] | 'unsatisfiable' | null {
  const match = header?.match(/^bytes=(\d{0,16})-(\d{0,16})$/)
  if (!match || (!match[1] && !match[2])) return null
  if (!match[1]) {
    const suffix = Number(match[2])
    return suffix > 0 ? [Math.max(0, size - suffix), size - 1] : 'unsatisfiable'
  }
  const start = Number(match[1])
  if (match[2] && Number(match[2]) < start) return null
  return start >= size ? 'unsatisfiable' : [start, match[2] ? Math.min(Number(match[2]), size - 1) : size - 1]
}
/** RFC 6266: an ASCII fallback plus the exact UTF-8 name; quotes and controls never reach the header. */
const disposition = (kind: 'attachment' | 'inline', filename: string) =>
  `${kind}; filename="${filename.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
function origin(name: string, fallback: string) {
  const value = process.env[name] || fallback
  if (URL.parse(value)?.origin !== value) throw new Error(`${name} must be an origin such as https://example.com.`)
  return value
}
declare module 'fastify' {
  interface FastifyInstance {
    timeline: TimelineService
    withTimeline(): FastifyInstance & { timeline: TimelineService }
  }
  interface FastifyRequest {
    principal: Principal
    rateLimitRejection: { errorCode: string; limitReason?: string } | null
  }
}
const timelinePlugin = fp(
  async (app, options: { pool: pg.Pool; embedder?: Embedder | null }) => {
    if (app.hasDecorator('timeline')) throw new Error('Timeline is already registered')
    app.decorate('timeline', createService(options.pool, { embedder: options.embedder }))
    app.decorate('withTimeline', function () {
      return this
    })
  },
  { name: 'timeline', fastify: '5.x' },
)
// Query parameters are strings; JSON bodies keep their exact types (null is never zero).
const HttpFeedQuery = Type.Object(
  {
    ...FeedQuery.properties,
    limit: Type.Optional(Type.String({ pattern: '^(?:[1-9]|[1-4][0-9]|50)$' })),
  },
  { additionalProperties: false },
)
const HttpRankedFeedQuery = Type.Object(
  {
    ...RankedFeedQuery.properties,
    surface: Type.Optional(Type.Literal('immersive')),
    after: Type.Optional(Type.String({ pattern: '^(?:0|[1-9][0-9]?|[1-4][0-9]{2})$' })),
    limit: Type.Optional(Type.String({ pattern: '^(?:[1-9]|[1-4][0-9]|50)$' })),
  },
  { additionalProperties: false },
)
const httpReadingQuery = (schema: typeof SearchQuery | typeof CatchUpQuery) =>
  Type.Object(
    {
      ...schema.properties,
      limit: Type.Optional(Type.String({ pattern: '^(?:[1-9]|[1-4][0-9]|50)$' })),
    },
    { additionalProperties: false },
  )
const params = { type: 'object', required: ['id'], properties: { id: Id }, additionalProperties: false }
const memberParams = {
  type: 'object',
  required: ['id', 'actorId'],
  properties: { id: Id, actorId: Id },
  additionalProperties: false,
}
function send<T>(request: FastifyRequest, reply: FastifyReply, result: Result<T>, status = 200) {
  if (result.ok) return reply.code(status).send(result.value)
  if (result.error.status >= 500)
    request.log.error(
      { err: result.error, organizationId: request.principal?.organization.id },
      'Timeline operation failed',
    )
  const { code, message, retryAt, limitReason, status: errorStatus } = result.error
  if (errorStatus === 429) request.rateLimitRejection = { errorCode: code, limitReason }
  if (retryAt) reply.header('Retry-After', new Date(Math.ceil(Date.parse(retryAt) / 1000) * 1000).toUTCString())
  return reply.code(errorStatus).send({ error: { code, message, requestId: request.id, ...(retryAt && { retryAt }) } })
}
export async function buildApp(
  pool: pg.Pool,
  logger = false,
  external: ExternalAuth | undefined = authConfiguration(),
  // Semantic search (ADR 0055): the local model when its files are present, otherwise lexical search only.
  services: { embedder?: Embedder | null } = {},
) {
  const deployment = deploymentTier()
  // Supplied HTML renders only here, under a CSP sandbox (opaque origin) that only the web app may frame (ADR 0032).
  const artifactOrigin = origin('TIMELINE_ARTIFACT_ORIGIN', 'http://127.0.0.1:4431'),
    artifactPolicy = `sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-ancestors ${origin('WEB_ORIGIN', 'http://127.0.0.1:4430')}`
  const app = Fastify({
    logger: logger
      ? {
          level: process.env.LOG_LEVEL ?? 'info',
          redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
        }
      : false,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    bodyLimit: 12 * 1024 * 1024,
    // Uploads stream through the web proxy at the browser's pace; 120 s allows a 50 MB video at about 3.5 Mbit/s.
    requestTimeout: 120000,
    connectionTimeout: 10000,
    logController: new LogController({ disableRequestLogging: true }),
  })
  const askWake = createAskWake(pool)
  app.addHook('preClose', async () => askWake.close())
  app.decorateRequest('rateLimitRejection', null)
  app.setErrorHandler((cause, request, reply) => {
    const error = cause as FastifyError
    const status = error.validation ? 400 : (error.statusCode ?? 500)
    if (status >= 500) request.log.error({ err: error }, 'Request failed')
    if (status === 429) request.rateLimitRejection = { errorCode: 'RATE_LIMITED' }
    reply.code(status).send({
      error: {
        code: error.validation
          ? 'INVALID_INPUT'
          : status === 429
            ? 'RATE_LIMITED'
            : status === 413
              ? 'PAYLOAD_TOO_LARGE'
              : 'REQUEST_FAILED',
        message:
          status >= 500
            ? 'The service could not complete the request.'
            : error.validation
              ? 'The request does not match the API schema.'
              : error.message,
        requestId: request.id,
      },
    })
  })
  app.addHook('onSend', async (_request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    if (!reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store')
  })
  app.addHook('onResponse', async (request, reply) => {
    request.log.info(
      {
        requestId: request.id,
        method: request.method,
        route: request.routeOptions.url,
        statusCode: reply.statusCode,
        elapsedMs: reply.elapsedTime,
        ...request.rateLimitRejection,
      },
      'request completed',
    )
  })
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'OpenTimeline API',
        version: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
        description:
          'Organization-scoped events. Dedicated Timeline bearer credentials and optional verified external JWTs resolve to the same membership rules.',
      },
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
      security: [{ bearerAuth: [] }],
    },
  })
  await app.register(swaggerUi, { routePrefix: '/docs' })
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 1, parts: 2 } })
  // Memory by default; `postgres` shares one budget across API instances (ADR 0069).
  const limits = process.env.TIMELINE_RATE_LIMIT_STORE ?? 'memory'
  if (limits !== 'memory' && limits !== 'postgres')
    throw new Error('TIMELINE_RATE_LIMIT_STORE must be memory or postgres.')
  await app.register(rateLimit, {
    global: false,
    max: 120,
    timeWindow: '1 minute',
    ...(limits === 'postgres' ? { store: postgresRateLimitStore(pool), skipOnError: true } : {}),
  })
  await app.register(timelinePlugin, { pool, embedder: services.embedder })
  app.post<{ Body: AgentEnrollmentRedeem }>(
    '/v1/agent-enrollments/redeem',
    {
      bodyLimit: 2048,
      schema: { body: AgentEnrollmentRedeemInput, security: [] },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (r, s) => send(r, s, await app.timeline.redeemAgentEnrollment(r.body), 201),
  )
  app.get('/health/live', async () => ({ status: 'ok' }))
  app.get('/health/ready', async (_request, reply) => {
    try {
      if (!(await schemaReady(pool))) {
        reply.code(503)
        return { status: 'unavailable' }
      }
      return { status: 'ready' }
    } catch {
      reply.code(503)
      return { status: 'unavailable' }
    }
  })
  // Outside the bearer-authenticated /v1 scope: the signed link is the whole authorization.
  app.get<{ Params: { id: string }; Querystring: Record<string, unknown> }>(
    '/artifacts/:id',
    { schema: { params }, config: { rateLimit: { max: 300, timeWindow: '1 minute' } } },
    async (r, s) => {
      const result = await app.timeline.signedArtifact(
        r.params.id,
        String(r.query.exp ?? ''),
        String(r.query.sig ?? ''),
      )
      if (!result.ok) return send(r, s, result)
      const { mediaType, bytes, filename } = result.value
      s.header('X-Content-Type-Options', 'nosniff')
        .header('Referrer-Policy', 'no-referrer')
        .header('Cache-Control', 'private, max-age=300')
      // A PDF opens in its own tab; the browser viewer is never framed.
      if (mediaType === 'application/pdf')
        return s
          .header('Content-Type', 'application/pdf')
          .header('Content-Disposition', disposition('inline', filename))
          .header('Content-Security-Policy', "frame-ancestors 'none'")
          .send(bytes)
      return s
        .header('Content-Type', `${mediaType === 'text/html' ? 'text/html' : 'text/plain'}; charset=utf-8`)
        .header('Content-Security-Policy', artifactPolicy)
        .send(bytes)
    },
  )
  await app.register(
    async (api) => {
      api.decorateRequest('principal')
      api.addHook('onRequest', async (request, reply) => {
        const token = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_.-]{1,16384})$/)?.[1]
        if (!token)
          return reply.code(401).send({
            error: { code: 'UNAUTHENTICATED', message: 'A bearer access token is required.', requestId: request.id },
          })
        const identity = external && !token.startsWith('tln_') ? await verifyExternal(token, external) : null
        const auth = /^tln_[A-Za-z0-9_-]{43}$/.test(token)
          ? await api.timeline.authenticate(
              token,
              request.headers['opentimeline-client']?.toString(),
              request.headers['opentimeline-capabilities']?.toString(),
            )
          : identity && external
            ? await api.timeline.authenticateExternal(identity, external)
            : null
        if (!auth)
          return reply.code(401).send({
            error: { code: 'UNAUTHENTICATED', message: 'Sign in with a valid credential.', requestId: request.id },
          })
        if (!auth.ok) return send(request, reply, auth)
        request.principal = auth.value
      })
      api.addHook(
        'onRequest',
        api.rateLimit({
          // Each MCP action also verifies the agent's identity against the API.
          max: (r) => ({ human: 300, agent: 240, system: 120 })[r.principal.actor.kind],
          timeWindow: '1 minute',
          keyGenerator: (r) => r.principal.actor.id,
        }),
      )
      api.addHook('onRequest', async (request, reply) => {
        const scopes = request.principal.credential?.scopes
        if (scopes) {
          const route = request.routeOptions.url?.replace(/^\/v1/, '') ?? ''
          const permission: TokenScope | undefined =
            ['GET', 'HEAD'].includes(request.method) ||
            (request.method === 'POST' &&
              [
                '/events/read',
                '/me/credential',
                '/events/:id/reading',
                '/reading/cards',
                '/feature-previews/usage',
              ].includes(route))
              ? 'read'
              : (request.method === 'DELETE' && route === '/asks/:id') ||
                  (request.method === 'POST' &&
                    [
                      '/events',
                      '/session-updates',
                      '/sources/github-preview',
                      '/me/lanes',
                      '/assets',
                      '/assets/base64',
                      '/assets/video',
                      '/assets/artifact',
                      '/assets/artifact/base64',
                    ].includes(route))
                ? 'publish'
                : request.method === 'POST' && route === '/signals'
                  ? 'signal'
                  : (request.method === 'POST' &&
                        [
                          '/asks/claim',
                          '/asks/:id/context',
                          '/asks/:id/answer',
                          '/asks/:id/permission',
                          '/asks/:id/fail',
                          '/asks/:id/progress',
                        ].includes(route)) ||
                      (request.method === 'PUT' && route === '/asks/jobs')
                    ? 'respond'
                    : (request.method === 'DELETE' &&
                          [
                            '/saved-searches/:id',
                            '/reading/searches',
                            '/spaces/:id/members/:actorId',
                            '/spaces/:id/pins/:eventId',
                          ].includes(route)) ||
                        (request.method === 'POST' && route === '/spaces') ||
                        (request.method === 'PATCH' && route === '/spaces/:id') ||
                        (request.method === 'PUT' &&
                          [
                            '/preferences',
                            '/me/profile',
                            '/feature-previews',
                            '/inbox/read',
                            '/catch-up/checkpoint',
                            '/events/:id/conversation',
                            '/events/:id/branch',
                            '/events/:id/ack',
                            '/events/:id/like',
                            '/events/:id/save',
                            '/people/:id/follow',
                            '/saved-searches/:id',
                            '/events/:id/relevance',
                            '/attention/ack',
                            '/spaces/:id/archived',
                            '/spaces/:id/members/:actorId',
                            '/spaces/:id/follow',
                            '/spaces/:id/pins/:eventId',
                            '/events/:id/decision',
                            '/events/:id/status',
                          ].includes(route))
                      ? 'participate'
                      : undefined
          // A responder uploads what its Ask job produced (ADR 0035); it can attach the asset only to its answer.
          const answering = permission === 'publish' && route.startsWith('/assets') && scopes.includes('respond')
          // A person answering an agent's Ask is participation, not responding (ADR 0039).
          const answeringPerson =
            request.principal.actor.kind === 'human' && route === '/asks/:id/answer' && scopes.includes('participate')
          // A responder cancels the permission Ask it opened (ADR 0043); the service checks it is the requester.
          const cancellingOwn = request.method === 'DELETE' && route === '/asks/:id' && scopes.includes('respond')
          if (!permission || (!scopes.includes(permission) && !answering && !answeringPerson && !cancellingOwn))
            return reply.code(403).send({
              error: {
                code: 'CREDENTIAL_SCOPE',
                message: 'This credential does not allow this action.',
                requestId: request.id,
              },
            })
        }
      })
      // An agent also reads its own track record (ADR 0040): how people used its work and its daily story budget.
      api.get<{ Querystring: { view?: string } }>('/me', async (r) => {
        const record =
          r.query.view !== 'binding' && r.principal.actor.kind === 'agent'
            ? await api.timeline.record(r.principal)
            : null
        return { ...r.principal, deployment, ...(record?.ok && record.value ? { record: record.value } : {}) }
      })
      // Renewal grants nothing beyond the credential's own scopes, so any read-capable credential may ask.
      api.post('/me/credential', async (r, s) => send(r, s, await api.timeline.renewCredential(r.principal), 201))
      api.post<{ Body: AgentEnrollmentRequest }>(
        '/me/agent-enrollments',
        { schema: { body: AgentEnrollmentInput }, config: { rateLimit: { max: 12, timeWindow: '1 minute' } } },
        async (r, s) => send(r, s, await api.timeline.issueAgentEnrollment(r.principal, r.body), 201),
      )
      // An agent opens the identity of one of its lanes with its own credential (ADR 0086).
      api.post<{ Body: { lane: string } }>('/me/lanes', { schema: { body: LaneInput } }, async (r, s) =>
        send(r, s, await api.timeline.openLane(r.principal, r.body.lane), 201),
      )
      api.put<{ Body: ProfileUpdate }>('/me/profile', { schema: { body: ProfileInput } }, async (r, s) =>
        send(r, s, await api.timeline.setProfile(r.principal, r.body)),
      )
      api.get('/organization', async (r, s) => send(r, s, await api.timeline.organization(r.principal)))
      api.put<{ Body: OrganizationSettings }>('/organization', { schema: { body: OrganizationInput } }, async (r, s) =>
        send(r, s, await api.timeline.configure(r.principal, r.body)),
      )
      api.get('/preferences', async (r, s) => send(r, s, await api.timeline.preferences(r.principal)))
      api.get('/feature-previews', async (r, s) => send(r, s, await api.timeline.featurePreviews(r.principal)))
      api.put<{ Body: { key: FeaturePreviewKey; enabled: boolean } }>(
        '/feature-previews',
        { schema: { body: FeaturePreviewInput } },
        async (r, s) => send(r, s, await api.timeline.setFeaturePreview(r.principal, r.body.key, r.body.enabled)),
      )
      api.post<{ Body: { key: FeaturePreviewKey } }>(
        '/feature-previews/usage',
        { schema: { body: FeaturePreviewUseInput } },
        async (r, s) => send(r, s, await api.timeline.recordFeaturePreviewUse(r.principal, r.body.key)),
      )
      api.get<{ Params: { id: string } }>('/events/:id/relevance', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.relevance(r.principal, r.params.id)),
      )
      api.put<{ Params: { id: string }; Body: { value: RelevanceValue } }>(
        '/events/:id/relevance',
        { schema: { params, body: RelevanceInput } },
        async (r, s) => send(r, s, await api.timeline.setRelevance(r.principal, r.params.id, r.body.value)),
      )
      // The reader's own reading of a story; it tunes only that reader's For you.
      api.post<{ Params: { id: string }; Body: Reading }>(
        '/events/:id/reading',
        { schema: { params, body: ReadingInput } },
        async (r, s) => send(r, s, await api.timeline.recordReading(r.principal, r.params.id, r.body)),
      )
      // Continue reading on feed cards, added to organization totals only; nothing when the reader turned reading off.
      api.post<{ Body: CardActivity }>('/reading/cards', { schema: { body: CardActivityInput } }, async (r, s) =>
        send(r, s, await api.timeline.recordCardActivity(r.principal, r.body)),
      )
      // Today (ADR 0082): what changed since the caller last read, grouped by project or space.
      api.get('/today', async (r, s) => send(r, s, await api.timeline.today(r.principal)))
      // A person's own recent search words (ADR 0080): what tunes their For you, to see and to clear.
      api.get('/reading/searches', async (r, s) => send(r, s, await api.timeline.recentSearches(r.principal)))
      api.delete('/reading/searches', async (r, s) => send(r, s, await api.timeline.clearRecentSearches(r.principal)))
      api.get('/saved-searches', async (r, s) => send(r, s, await api.timeline.savedSearches(r.principal)))
      api.put<{ Params: { id: string }; Body: SavedSearchWrite }>(
        '/saved-searches/:id',
        { schema: { params, body: SavedSearchInput } },
        async (r, s) => send(r, s, await api.timeline.saveSearch(r.principal, r.params.id, r.body)),
      )
      api.delete<{ Params: { id: string } }>('/saved-searches/:id', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.deleteSavedSearch(r.principal, r.params.id)),
      )
      api.put<{ Body: Preferences }>('/preferences', { schema: { body: PreferencesInput } }, async (r, s) =>
        send(r, s, await api.timeline.setPreferences(r.principal, r.body)),
      )
      const cursorQuery = Type.Object(
        { cursor: Type.Optional(Type.String({ pattern: '^[0-9]{1,19}$' })) },
        { additionalProperties: false },
      )
      api.get('/inbox/status', async (r, s) => send(r, s, await api.timeline.inboxStatus(r.principal)))
      api.get<{ Querystring: { cursor?: string } }>(
        '/following',
        { schema: { querystring: cursorQuery } },
        async (r, s) => send(r, s, await api.timeline.following(r.principal, r.query.cursor)),
      )
      api.get<{ Querystring: { cursor?: string } }>('/inbox', { schema: { querystring: cursorQuery } }, async (r, s) =>
        send(r, s, await api.timeline.inbox(r.principal, r.query.cursor)),
      )
      api.put<{ Body: { through: string; conversationId?: string } }>(
        '/inbox/read',
        {
          schema: {
            body: Type.Object(
              { through: Type.String({ pattern: '^[0-9]{1,19}$' }), conversationId: Type.Optional(Id) },
              { additionalProperties: false },
            ),
          },
        },
        async (r, s) =>
          send(r, s, await api.timeline.readNotifications(r.principal, r.body.through, r.body.conversationId)),
      )

      api.get<{ Params: { id: string } }>('/events/:id/branch', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.branch(r.principal, r.params.id)),
      )
      api.put<{ Params: { id: string }; Body: BranchWrite }>(
        '/events/:id/branch',
        { schema: { params, body: BranchInput } },
        async (r, s) => send(r, s, await api.timeline.setBranch(r.principal, r.params.id, r.body)),
      )
      api.get<{ Params: { id: string } }>('/events/:id/conversation', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.conversation(r.principal, r.params.id)),
      )
      api.get<{
        Params: { id: string }
        Querystring: Omit<ConversationChangesInput, 'limit' | 'highlights'> & { limit?: string; highlights?: string }
      }>(
        '/events/:id/changes',
        {
          schema: {
            params,
            querystring: Type.Object(
              {
                ...ConversationChangesQuery.properties,
                limit: Type.Optional(Type.String({ pattern: '^(?:[1-9]|1[0-9]|2[0-5])$' })),
                highlights: Type.Optional(Type.Union([Type.Literal('true'), Type.Literal('false')])),
              },
              { additionalProperties: false },
            ),
          },
        },
        async (r, s) =>
          send(
            r,
            s,
            await (r.query.scope === 'branch' ? api.timeline.branchChanges : api.timeline.conversationChanges)(
              r.principal,
              r.params.id,
              {
                ...r.query,
                ...(r.query.limit !== undefined ? { limit: Number(r.query.limit) } : { limit: undefined }),
                highlights: r.query.highlights === 'true',
              },
            ),
          ),
      )
      api.get<{ Params: { id: string }; Querystring: { cursor?: string; snapshot?: string } }>(
        '/events/:id/export',
        { schema: { params, querystring: ExportQuery } },
        async (r, s) => send(r, s, await api.timeline.exportConversation(r.principal, r.params.id, r.query)),
      )
      api.put<{ Params: { id: string }; Body: { subscribed?: boolean; readSequence?: string } }>(
        '/events/:id/conversation',
        { schema: { params, body: ConversationInput } },
        async (r, s) => send(r, s, await api.timeline.setConversation(r.principal, r.params.id, r.body)),
      )
      api.put<{ Params: { id: string }; Body: { active: boolean } }>(
        '/events/:id/ack',
        { schema: { params, body: FlagInput } },
        async (r, s) => send(r, s, await api.timeline.acknowledge(r.principal, r.params.id, r.body.active)),
      )
      api.put<{ Params: { id: string }; Body: { active: boolean } }>(
        '/people/:id/active',
        { schema: { params, body: FlagInput } },
        async (r, s) => send(r, s, await api.timeline.setActive(r.principal, r.params.id, r.body.active)),
      )
      api.get<{ Params: { id: string } }>('/people/:id/tokens', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.tokens(r.principal, r.params.id)),
      )
      api.get('/audit', async (r, s) => send(r, s, await api.timeline.audit(r.principal)))
      api.post<{ Body: { url: string } }>(
        '/sources/github-preview',
        {
          bodyLimit: 4096,
          schema: {
            body: Type.Object({ url: Type.String({ minLength: 1, maxLength: 2048 }) }, { additionalProperties: false }),
          },
          config: {
            rateLimit: {
              max: 8,
              timeWindow: '1 minute',
              keyGenerator: (request: FastifyRequest) => request.principal?.actor.id ?? request.ip,
            },
          },
        },
        async (r, s) => {
          if (r.principal.actor.role === 'reader')
            return send(r, s, {
              ok: false,
              error: new TimelineError('FORBIDDEN', 'Ask a workspace member to capture this source.', 403),
            })
          const captured = await previewGitHubPull(r.body.url)
          if (!captured.ok) return send(r, s, captured)
          const { system, externalId } = captured.value.origin
          const previous = await api.timeline.findSource(r.principal, { system, externalId })
          if (!previous.ok) return send(r, s, previous)
          return versionGitHubPull(captured.value, previous.value.event)
        },
      )
      api.get<{ Querystring: SourceLookup }>(
        '/sources/lookup',
        { schema: { querystring: SourceQuery } },
        async (r, s) => send(r, s, await api.timeline.findSource(r.principal, r.query)),
      )
      api.get<{
        Querystring: { cursor?: string; limit?: string; q?: string; view?: string; space?: string; status?: StoryState }
      }>('/events', { schema: { querystring: HttpFeedQuery } }, async (r, s) =>
        send(r, s, await api.timeline.list(r.principal, r.query)),
      )
      api.get<{ Querystring: SearchInput }>(
        '/search',
        { schema: { querystring: httpReadingQuery(SearchQuery) } },
        async (r, s) =>
          send(
            r,
            s,
            await api.timeline.search(r.principal, {
              ...r.query,
              ...(r.query.limit ? { limit: Number(r.query.limit) } : {}),
            }),
          ),
      )
      api.get<{ Querystring: CatchUpInput }>(
        '/catch-up',
        { schema: { querystring: httpReadingQuery(CatchUpQuery) } },
        async (r, s) =>
          send(
            r,
            s,
            await api.timeline.catchUp(r.principal, {
              ...r.query,
              ...(r.query.limit ? { limit: Number(r.query.limit) } : {}),
            }),
          ),
      )
      api.put<{ Body: { through: string } }>(
        '/catch-up/checkpoint',
        { schema: { body: CheckpointInput } },
        async (r, s) => send(r, s, await api.timeline.checkpoint(r.principal, r.body.through)),
      )
      api.get<{ Params: { id: string } }>('/events/:id/answer-context', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.answerContext(r.principal, r.params.id)),
      )
      api.get<{ Querystring: { session?: string; after?: string; limit?: string; space?: string } }>(
        '/feed',
        { schema: { querystring: HttpRankedFeedQuery } },
        async (r, s) => send(r, s, await api.timeline.rankedFeed(r.principal, r.query)),
      )
      api.get<{ Params: { id: string } }>('/feed/:id/status', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.feedUpdates(r.principal, r.params.id)),
      )
      api.post<{ Body: Publish }>('/events', { schema: { body: PublishInput } }, async (r, s) => {
        // Scoped agent credentials may ask a person but never another agent (ADR 0039); the service checks the target.
        const result = await api.timeline.publish(r.principal, r.body)
        return send(r, s, result, result.ok && !result.value.receipt.duplicate ? 201 : 200)
      })
      api.post<{ Body: EventRead }>('/events/read', { schema: { body: EventReadInput } }, async (r, s) => {
        if (r.body.detail === 'citations') return send(r, s, await api.timeline.citations(r.principal, r.body.ids))
        return send(r, s, await api.timeline.getMany(r.principal, r.body.ids))
      })
      api.get('/publishing-policy', async () => contributionPolicy)
      api.post<{ Body: Publish }>('/session-updates', { schema: { body: SessionUpdateInput } }, async (r, s) => {
        const result = await api.timeline.publish(r.principal, r.body)
        return send(r, s, result, result.ok && !result.value.receipt.duplicate ? 201 : 200)
      })
      api.get<{ Params: { id: string } }>('/events/:id', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.get(r.principal, r.params.id)),
      )
      api.get<{ Params: { id: string }; Querystring: { cursor?: string; limit?: string; order?: string } }>(
        '/events/:id/replies',
        { schema: { params, querystring: HttpFeedQuery } },
        // list() resolves the parent with the same tenant-scoped not-found as GET /events/:id.
        async (r, s) => send(r, s, await api.timeline.list(r.principal, { ...r.query, parentId: r.params.id })),
      )
      api.delete<{ Params: { id: string } }>('/events/:id', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.remove(r.principal, r.params.id)),
      )
      for (const kind of ['like', 'save'] as const)
        api.put<{ Params: { id: string }; Body: { active: boolean } }>(
          `/events/:id/${kind}`,
          { schema: { params, body: FlagInput } },
          async (r, s) => send(r, s, await api.timeline.signal(r.principal, r.params.id, kind, r.body.active)),
        )
      api.post(
        '/assets',
        { schema: { consumes: ['multipart/form-data'] }, config: { rateLimit: false } },
        async (r, s) => {
          if (r.principal.actor.role === 'reader')
            return s.code(403).send({
              error: { code: 'FORBIDDEN', message: 'Read-only identities cannot upload images.', requestId: r.id },
            })
          const file = await r.file()
          if (!file)
            return s.code(400).send({
              error: { code: 'MISSING_IMAGE', message: 'Attach one image as multipart form data.', requestId: r.id },
            })
          const bytes = await file.toBuffer()
          return send(r, s, await api.timeline.upload(r.principal, bytes), 201)
        },
      )
      api.post<{ Body: { data: string; filename: string } }>(
        '/assets/base64',
        { schema: { body: AssetInput } },
        async (r, s) => {
          // A round trip is linear; the former grouped regex overflowed the stack on multi-megabyte input.
          if (Buffer.from(r.body.data, 'base64').toString('base64') !== r.body.data)
            return s.code(400).send({
              error: {
                code: 'INVALID_IMAGE',
                message: 'Use canonical base64 without a data URL prefix.',
                requestId: r.id,
              },
            })
          return send(r, s, await api.timeline.upload(r.principal, Buffer.from(r.body.data, 'base64')), 201)
        },
      )
      api.post(
        '/assets/video',
        { schema: { consumes: ['multipart/form-data'] }, config: { rateLimit: false } },
        async (r, s) => {
          if (r.principal.actor.role === 'reader')
            return s.code(403).send({
              error: { code: 'FORBIDDEN', message: 'Read-only identities cannot upload videos.', requestId: r.id },
            })
          // One byte over the limit lets the service see and refuse an oversized file instead of a silent truncation.
          const file = await r.file({ limits: { fileSize: videoLimits.bytes + 1, files: 1, fields: 1, parts: 2 } })
          if (!file)
            return s.code(400).send({
              error: {
                code: 'MISSING_VIDEO',
                message: 'Attach one MP4 video as multipart form data.',
                requestId: r.id,
              },
            })
          return send(r, s, await api.timeline.uploadVideo(r.principal, file.file), 201)
        },
      )
      api.post(
        '/assets/artifact',
        { schema: { consumes: ['multipart/form-data'] }, config: { rateLimit: false } },
        async (r, s) => {
          if (r.principal.actor.role === 'reader')
            return s.code(403).send({
              error: { code: 'FORBIDDEN', message: 'Read-only identities cannot upload artifacts.', requestId: r.id },
            })
          // One byte over the limit lets the service refuse an oversized file instead of a silent truncation.
          const file = await r.file({
            throwFileSizeLimit: false,
            limits: { fileSize: artifactLimits.bytes + 1, files: 1, fields: 1, parts: 2 },
          })
          if (!file)
            return s.code(400).send({
              error: { code: 'MISSING_ARTIFACT', message: 'Attach one file as multipart form data.', requestId: r.id },
            })
          return send(r, s, await api.timeline.uploadArtifact(r.principal, file.filename, await file.toBuffer()), 201)
        },
      )
      api.post<{ Body: { data: string; filename: string } }>(
        '/assets/artifact/base64',
        { schema: { body: ArtifactAssetInput }, bodyLimit: 14 * 1024 * 1024 },
        async (r, s) => {
          if (Buffer.from(r.body.data, 'base64').toString('base64') !== r.body.data)
            return s.code(400).send({
              error: {
                code: 'INVALID_ARTIFACT',
                message: 'Use canonical base64 without a data URL prefix.',
                requestId: r.id,
              },
            })
          const bytes = Buffer.from(r.body.data, 'base64')
          return send(r, s, await api.timeline.uploadArtifact(r.principal, r.body.filename, bytes), 201)
        },
      )
      api.get<{ Params: { id: string } }>('/assets/:id/view', { schema: { params } }, async (r, s) => {
        const view = await api.timeline.viewArtifact(r.principal, r.params.id)
        if (!view.ok) return send(r, s, view)
        const { path, ...meta } = view.value
        return { url: `${artifactOrigin}${path}`, ...meta }
      })
      api.get<{ Params: { id: string } }>('/assets/:id/text', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.readArtifact(r.principal, r.params.id)),
      )
      const media = async (r: FastifyRequest<{ Params: { id: string } }>, s: FastifyReply) => {
        const result = await api.timeline.asset(r.principal, r.params.id)
        if (!result.ok) return send(r, s, result)
        const file = result.value
        if (file.mediaType === 'image/webp')
          return s.header('Content-Type', 'image/webp').header('Content-Disposition', 'inline').send(file.bytes)
        // The web proxies /v1 on its own origin, so a supplied document is only ever a download here.
        if ('filename' in file)
          return s
            .header('Content-Type', 'application/octet-stream')
            .header('Content-Disposition', disposition('attachment', file.filename))
            .send(file.bytes)
        const range = byteRange(r.headers.range, file.size)
        s.header('Content-Type', 'video/mp4').header('Content-Disposition', 'inline').header('Accept-Ranges', 'bytes')
        if (range === 'unsatisfiable') return s.code(416).header('Content-Range', `bytes */${file.size}`).send()
        const [start, end] = range ?? [0, file.size - 1]
        if (range) s.code(206).header('Content-Range', `bytes ${start}-${end}/${file.size}`)
        s.header('Content-Length', end - start + 1)
        // Streams only the requested slice; HEAD answers from the stored size without opening the file.
        return r.method === 'HEAD' ? s.send() : s.send(await file.stream(start, end))
      }
      // Explicit HEAD before GET: Fastify's generated HEAD route would replace Content-Length with 0.
      api.head<{ Params: { id: string } }>('/assets/:id', { schema: { params } }, media)
      api.get<{ Params: { id: string } }>('/assets/:id', { schema: { params } }, media)
      api.put<{ Params: { id: string }; Body: { active: boolean } }>(
        '/people/:id/ask',
        { schema: { params, body: FlagInput } },
        async (r, s) => send(r, s, await api.timeline.setAskEnabled(r.principal, r.params.id, r.body.active)),
      )
      api.put<{ Params: { id: string }; Body: PublishingAllowanceUpdate }>(
        '/people/:id/publishing-allowance',
        { schema: { params, body: PublishingAllowanceInput } },
        async (r, s) => send(r, s, await api.timeline.setPublishingAllowance(r.principal, r.params.id, r.body)),
      )
      api.delete<{ Params: { id: string } }>('/people/:id/publishing-allowance', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.setPublishingAllowance(r.principal, r.params.id, null)),
      )
      api.put<{ Params: { id: string; name: string }; Body: { active: boolean } }>(
        '/people/:id/ask/jobs/:name',
        { schema: { params: Type.Object({ id: Id, name: AskJobName }), body: FlagInput } },
        async (r, s) =>
          send(r, s, await api.timeline.setAskJob(r.principal, r.params.id, r.params.name, r.body.active)),
      )
      api.put<{ Body: Static<typeof AskJobsInput> }>('/asks/jobs', { schema: { body: AskJobsInput } }, async (r, s) =>
        send(r, s, await api.timeline.declareAskJobs(r.principal, r.body.jobs)),
      )
      api.post<{ Querystring: { waitMs?: string } }>(
        '/asks/claim',
        { schema: { querystring: Type.Object({ waitMs: Type.Optional(Type.String({ pattern: '^\\d{1,5}$' })) }) } },
        async (r, s) => {
          const claim = () => api.timeline.claimAsk(r.principal)
          const waitMs = Math.min(Number(r.query.waitMs ?? 0), askClaimWaitMs)
          if (!waitMs || r.principal.actor.kind !== 'agent') return send(r, s, await claim())
          const socketTimeout = s.raw.socket?.timeout ?? 0
          const extendSocketTimeout = socketTimeout > 0 && socketTimeout < waitMs + 15000
          if (extendSocketTimeout) s.raw.setTimeout(waitMs + 15000)
          const client = new AbortController()
          const abort = () => client.abort()
          s.raw.once('close', abort)
          const subscription = await askWake.subscribe(r.principal, waitMs, client.signal)
          try {
            if (client.signal.aborted) return s
            // Listen first so a commit between the queue check and the wait cannot be missed.
            const first = await claim()
            if (first.ok && !first.value.delivery && (await subscription?.wake) && !client.signal.aborted)
              return send(r, s, await claim())
            return send(r, s, first)
          } finally {
            subscription?.cancel()
            s.raw.removeListener('close', abort)
            if (extendSocketTimeout) s.raw.setTimeout(socketTimeout)
          }
        },
      )
      api.post<{ Params: { id: string }; Body: { lease: string; step?: string } }>(
        '/asks/:id/progress',
        { schema: { params, body: AskProgressInput } },
        async (r, s) => send(r, s, await api.timeline.progressAsk(r.principal, r.params.id, r.body)),
      )
      api.post<{ Params: { id: string }; Body: { lease: string } }>(
        '/asks/:id/context',
        { schema: { params, body: AskLeaseInput } },
        async (r, s) => send(r, s, await api.timeline.prepareAskContext(r.principal, r.params.id, r.body.lease)),
      )
      api.post<{ Params: { id: string }; Body: Static<typeof AskAnswerInput> }>(
        '/asks/:id/answer',
        { schema: { params, body: AskAnswerInput } },
        async (r, s) => send(r, s, await api.timeline.answerAsk(r.principal, r.params.id, r.body)),
      )
      api.post<{ Params: { id: string }; Body: Static<typeof AskPermissionInput> }>(
        '/asks/:id/permission',
        { schema: { params, body: AskPermissionInput } },
        async (r, s) => send(r, s, await api.timeline.askPermission(r.principal, r.params.id, r.body)),
      )
      api.post<{ Params: { id: string }; Body: { lease: string; code: string } }>(
        '/asks/:id/fail',
        { schema: { params, body: AskFailureInput } },
        async (r, s) => send(r, s, await api.timeline.failAsk(r.principal, r.params.id, r.body)),
      )
      api.delete<{ Params: { id: string } }>('/asks/:id', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.cancelAsk(r.principal, r.params.id)),
      )
      // Signals (ADR 0031): systems report what they observed; Needs you lists what needs this person.
      const HttpSignalQuery = Type.Object(
        { ...SignalQuery.properties, limit: Type.Optional(Type.String({ pattern: '^(?:[1-9]|[1-9][0-9]|100)$' })) },
        { additionalProperties: false },
      )
      api.post<{ Body: { signals: SignalWrite[] } }>('/signals', { schema: { body: SignalsInput } }, async (r, s) =>
        send(r, s, await api.timeline.reportSignals(r.principal, r.body.signals), 201),
      )
      api.get<{ Querystring: { subject?: string; kind?: string; systemId?: string; cursor?: string; limit?: string } }>(
        '/signals',
        { schema: { querystring: HttpSignalQuery } },
        async (r, s) =>
          send(
            r,
            s,
            await api.timeline.signals(r.principal, {
              ...r.query,
              limit: r.query.limit ? Number(r.query.limit) : undefined,
            }),
          ),
      )
      api.get('/attention', async (r, s) => send(r, s, await api.timeline.attention(r.principal)))
      // Everything about one ref (ADR 0033): contributions that name it and what systems observed about it.
      api.get<{ Querystring: { ref: string } }>('/refs', { schema: { querystring: RefQuery } }, async (r, s) =>
        send(r, s, await api.timeline.about(r.principal, r.query.ref)),
      )
      api.put<{ Body: AttentionAck }>('/attention/ack', { schema: { body: AttentionAckInput } }, async (r, s) =>
        send(r, s, await api.timeline.acknowledgeAttention(r.principal, r.body)),
      )
      // Spaces (ADR 0073): named areas where stories live. People arrange them; agents name one for a new story.
      api.get<{ Querystring: { archived?: 'include' } }>(
        '/spaces',
        { schema: { querystring: SpacesQuery } },
        async (r, s) => send(r, s, await api.timeline.spaces(r.principal, r.query)),
      )
      api.post<{ Body: SpaceWrite }>('/spaces', { schema: { body: SpaceInput } }, async (r, s) =>
        send(r, s, await api.timeline.createSpace(r.principal, r.body), 201),
      )
      api.patch<{ Params: { id: string }; Body: SpaceUpdate }>(
        '/spaces/:id',
        { schema: { params, body: SpaceUpdateInput } },
        async (r, s) => send(r, s, await api.timeline.updateSpace(r.principal, r.params.id, r.body)),
      )
      // One space by slug or id; someone else's private space is not found (ADR 0073).
      api.get<{ Params: { id: string } }>(
        '/spaces/:id',
        {
          schema: {
            params: { type: 'object', required: ['id'], properties: { id: SpaceRef }, additionalProperties: false },
          },
        },
        async (r, s) => send(r, s, await api.timeline.space(r.principal, r.params.id)),
      )
      // Private spaces' members (ADR 0073): managers and administrators add people and agents, and remove them.
      api.get<{ Params: { id: string } }>('/spaces/:id/members', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.spaceMembers(r.principal, r.params.id)),
      )
      api.put<{ Params: { id: string; actorId: string }; Body: { role: SpaceRole } }>(
        '/spaces/:id/members/:actorId',
        { schema: { params: memberParams, body: SpaceMemberInput } },
        async (r, s) =>
          send(r, s, await api.timeline.setSpaceMember(r.principal, r.params.id, r.params.actorId, r.body.role)),
      )
      api.delete<{ Params: { id: string; actorId: string } }>(
        '/spaces/:id/members/:actorId',
        { schema: { params: memberParams } },
        async (r, s) => send(r, s, await api.timeline.removeSpaceMember(r.principal, r.params.id, r.params.actorId)),
      )
      // Follow a space (the `follow-space` preview, ADR 0075): new stories there reach Following and lift in For you.
      api.put<{ Params: { id: string }; Body: { followed: boolean } }>(
        '/spaces/:id/follow',
        {
          schema: {
            params: { type: 'object', required: ['id'], properties: { id: SpaceRef }, additionalProperties: false },
            body: SpaceFollowInput,
          },
        },
        async (r, s) => send(r, s, await api.timeline.followSpace(r.principal, r.params.id, r.body.followed)),
      )
      // Decisions (the `decisions` preview, ADR 0075): a contribution marked as one, and a space's decisions.
      api.put<{ Params: { id: string }; Body: { decided: boolean } }>(
        '/events/:id/decision',
        { schema: { params, body: DecisionInput } },
        async (r, s) => send(r, s, await api.timeline.setDecision(r.principal, r.params.id, r.body.decided)),
      )
      // Story status (the `story-status` preview, ADR 0076): open, blocked or resolved, set by any revision of the root.
      api.put<{ Params: { id: string }; Body: { state: StoryState } }>(
        '/events/:id/status',
        { schema: { params, body: StoryStatusInput } },
        async (r, s) => send(r, s, await api.timeline.setStoryStatus(r.principal, r.params.id, r.body.state)),
      )
      api.get<{ Params: { id: string }; Querystring: { cursor?: string } }>(
        '/spaces/:id/decisions',
        {
          schema: {
            params: { type: 'object', required: ['id'], properties: { id: SpaceRef }, additionalProperties: false },
            querystring: DecisionsQuery,
          },
        },
        async (r, s) => send(r, s, await api.timeline.spaceDecisions(r.principal, r.params.id, r.query.cursor)),
      )
      // Recap a space (the `space-recap` preview, ADR 0075): the stories a recap Ask selects for a period.
      api.get<{ Params: { id: string }; Querystring: { since: string } }>(
        '/spaces/:id/recap-sources',
        {
          schema: {
            params: { type: 'object', required: ['id'], properties: { id: SpaceRef }, additionalProperties: false },
            querystring: RecapSourcesQuery,
          },
        },
        async (r, s) => send(r, s, await api.timeline.recapSources(r.principal, r.params.id, r.query.since)),
      )
      // Pinned stories (the `pinned-stories` preview, ADR 0075): those who manage a space pin up to three stories.
      const pinParams = {
        type: 'object',
        required: ['id', 'eventId'],
        properties: { id: SpaceRef, eventId: Id },
        additionalProperties: false,
      }
      api.get<{ Params: { id: string } }>(
        '/spaces/:id/pins',
        {
          schema: {
            params: { type: 'object', required: ['id'], properties: { id: SpaceRef }, additionalProperties: false },
          },
        },
        async (r, s) => send(r, s, await api.timeline.spacePins(r.principal, r.params.id)),
      )
      api.put<{ Params: { id: string; eventId: string } }>(
        '/spaces/:id/pins/:eventId',
        { schema: { params: pinParams } },
        async (r, s) => send(r, s, await api.timeline.pinStory(r.principal, r.params.id, r.params.eventId)),
      )
      api.delete<{ Params: { id: string; eventId: string } }>(
        '/spaces/:id/pins/:eventId',
        { schema: { params: pinParams } },
        async (r, s) => send(r, s, await api.timeline.unpinStory(r.principal, r.params.id, r.params.eventId)),
      )
      api.put<{ Params: { id: string }; Body: { archived: boolean } }>(
        '/spaces/:id/archived',
        { schema: { params, body: SpaceArchiveInput } },
        async (r, s) => send(r, s, await api.timeline.archiveSpace(r.principal, r.params.id, r.body.archived)),
      )
      api.get('/people', async (r, s) => send(r, s, await api.timeline.people(r.principal)))
      api.get('/people/inactive', async (r, s) => send(r, s, await api.timeline.inactiveAgents(r.principal)))
      api.put<{ Params: { id: string }; Body: { retired: boolean } }>(
        '/people/:id/retired',
        { schema: { params, body: RetiredInput } },
        async (r, s) => send(r, s, await api.timeline.setRetired(r.principal, r.params.id, r.body.retired)),
      )
      api.put<{ Params: { id: string }; Body: { successorId: string | null } }>(
        '/people/:id/successor',
        { schema: { params, body: SuccessorInput } },
        async (r, s) => send(r, s, await api.timeline.setSuccessor(r.principal, r.params.id, r.body.successorId)),
      )
      api.get<{ Params: { id: string } }>('/people/:id/topics', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.topics(r.principal, r.params.id)),
      )
      api.put<{ Params: { id: string }; Body: { active: boolean } }>(
        '/people/:id/follow',
        { schema: { params, body: FlagInput } },
        async (r, s) => send(r, s, await api.timeline.follow(r.principal, r.params.id, r.body.active)),
      )
      api.post<{ Body: NewActor }>('/people', { schema: { body: ActorInput } }, async (r, s) =>
        send(r, s, await api.timeline.createActor(r.principal, r.body), 201),
      )
      api.patch<{ Params: { id: string }; Body: IdentityUpdate }>(
        '/people/:id/identity',
        { schema: { params, body: IdentityInput } },
        async (r, s) => send(r, s, await api.timeline.setIdentity(r.principal, r.params.id, r.body)),
      )
      api.patch<{ Params: { id: string }; Body: { role: Role } }>(
        '/people/:id/role',
        { schema: { params, body: RoleInput } },
        async (r, s) => send(r, s, await api.timeline.setRole(r.principal, r.params.id, r.body.role)),
      )
      api.post<{ Params: { id: string }; Body: { label?: string; days?: number; scopes?: TokenScope[] } }>(
        '/people/:id/tokens',
        { schema: { params, body: Type.Optional(TokenInput) } },
        async (r, s) => send(r, s, await api.timeline.issueToken(r.principal, r.params.id, r.body), 201),
      )
      api.delete<{ Params: { id: string } }>('/tokens/:id', { schema: { params } }, async (r, s) =>
        send(r, s, await api.timeline.revokeToken(r.principal, r.params.id)),
      )
    },
    { prefix: '/v1' },
  )
  return app
}
