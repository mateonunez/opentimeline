import type pg from 'pg'
import { attempt } from './result.ts'
import { type FeaturePreviewKey, featurePreviewState, type Principal } from './schema.ts'

export function createFeaturePreviews(pool: pg.Pool) {
  return {
    featurePreviews: (principal: Principal) =>
      attempt(async () => {
        const result = await pool.query(
          'SELECT feature_previews FROM memberships WHERE organization_id=$1 AND actor_id=$2',
          [principal.organization.id, principal.actor.id],
        )
        return featurePreviewState(result.rows[0].feature_previews)
      }),
    setFeaturePreview: (principal: Principal, key: FeaturePreviewKey, enabled: boolean) =>
      attempt(async () => {
        const result = await pool.query(
          'UPDATE memberships SET feature_previews=jsonb_set(feature_previews,ARRAY[$3::text],$4::jsonb) WHERE organization_id=$1 AND actor_id=$2 RETURNING feature_previews',
          [principal.organization.id, principal.actor.id, key, JSON.stringify(enabled)],
        )
        return featurePreviewState(result.rows[0].feature_previews)
      }),
    /** Counts one use of a preview this reader has on; capped per day so a loop cannot inflate it. */
    recordFeaturePreviewUse: (principal: Principal, key: FeaturePreviewKey) =>
      attempt(async () => {
        await pool.query(
          `INSERT INTO feature_preview_usage(organization_id,actor_id,key) SELECT $1,$2,$3 FROM memberships m
           WHERE m.organization_id=$1 AND m.actor_id=$2 AND COALESCE((m.feature_previews->>$3)::boolean,$4)
           ON CONFLICT (organization_id,actor_id,key,day) DO UPDATE SET uses=LEAST(feature_preview_usage.uses+1,1000)`,
          [principal.organization.id, principal.actor.id, key, featurePreviewState()[key] ?? false],
        )
        return { recorded: true }
      }),
  }
}
