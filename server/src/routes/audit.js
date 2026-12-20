import { listAuditLogsQuerySchema } from '../schemas/audit.js';
import { listAuditLogs } from '../services/audit.js';

export function registerAuditRoutes(app, { db, guards }) {
  app.get(
    '/api/audit-logs',
    {
      preHandler: guards.requireAuth,
      schema: { querystring: listAuditLogsQuerySchema },
    },
    async (request) => {
      return listAuditLogs(db, {
        parentId: request.auth.parent.id,
        childId: request.query.childId,
        targetType: request.query.targetType,
        page: request.query.page,
        limit: request.query.limit,
      });
    }
  );
}
