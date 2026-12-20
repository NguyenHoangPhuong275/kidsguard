import { idParamSchema } from '../schemas/common.js';
import {
  childAppsQuerySchema,
  childUsageQuerySchema,
  ingestUsageBodySchema,
} from '../schemas/usage.js';
import { createAgentAuthGuard } from '../services/devices.js';
import { getChildAppsByDate, getChildUsage, ingestAgentUsage } from '../services/usage.js';

export function registerUsageRoutes(app, { db, guards, agentAuthGuard }) {
  const requireAgentAuth = agentAuthGuard || createAgentAuthGuard({ db });

  app.get(
    '/api/children/:id/usage',
    {
      onRequest: guards.requireAuth,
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
      onRequest: guards.requireAuth,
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

  app.post(
    '/api/usage',
    {
      onRequest: requireAgentAuth,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: { body: ingestUsageBodySchema },
    },
    async (request) => {
      return ingestAgentUsage(db, {
        agentDevice: request.agentDevice,
        input: request.body,
      });
    }
  );
}
