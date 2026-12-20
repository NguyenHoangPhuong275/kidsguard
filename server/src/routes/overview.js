import { getOverview } from '../services/overview.js';

export function registerOverviewRoutes(app, { db, guards }) {
  app.get('/api/overview', { preHandler: guards.requireAuth }, async (request) => {
    return getOverview(db, {
      parentId: request.auth.parent.id,
      parentTimezone: request.auth.parent.timezone,
    });
  });
}
