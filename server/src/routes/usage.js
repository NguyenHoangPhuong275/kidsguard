import { idParamSchema } from '../schemas/common.js';
import { childAppsQuerySchema, childUsageQuerySchema } from '../schemas/usage.js';
import { getChildAppsByDate, getChildUsage } from '../services/usage.js';

export function registerUsageRoutes(app, { db, guards }) {
  app.get(
    '/api/children/:id/usage',
    {
      preHandler: guards.requireAuth,
      schema: { params: idParamSchema, querystring: childUsageQuerySchema },
    },
    async (request) => {
      return getChildUsage(db, {
        parentId: request.auth.parent.id,
        childId: request.params.id,
        parentTimezone: request.auth.parent.timezone,
        days: request.query.days,
        from: request.query.from,
        to: request.query.to,
        source: request.query.source,
      });
    }
  );

  app.get(
    '/api/children/:id/apps',
    {
      preHandler: guards.requireAuth,
      schema: { params: idParamSchema, querystring: childAppsQuerySchema },
    },
    async (request) => {
      return getChildAppsByDate(db, {
        parentId: request.auth.parent.id,
        childId: request.params.id,
        parentTimezone: request.auth.parent.timezone,
        date: request.query.date,
        source: request.query.source,
      });
    }
  );

  // [Phase 2] POST /api/usage (Android agent push ingestion) is intentionally not enabled in MVP.
}
