import { listAlertsQuerySchema, readAllAlertsBodySchema } from '../schemas/alerts.js';
import { idParamSchema } from '../schemas/common.js';
import { listAlerts, markAlertRead, markAllAlertsRead } from '../services/alerts.js';

export function registerAlertsRoutes(app, { db, guards }) {
  app.get(
    '/api/alerts',
    {
      preHandler: guards.requireAuth,
      schema: { querystring: listAlertsQuerySchema },
    },
    async (request) => {
      return listAlerts(db, {
        parentId: request.auth.parent.id,
        childId: request.query.childId,
        isRead: request.query.isRead,
        page: request.query.page,
        limit: request.query.limit,
      });
    }
  );

  app.patch(
    '/api/alerts/:id/read',
    {
      preHandler: guards.requireAuthenticatedMutation,
      schema: { params: idParamSchema },
    },
    async (request) => {
      const data = await markAlertRead(db, {
        parentId: request.auth.parent.id,
        alertId: request.params.id,
      });
      return { data };
    }
  );

  app.post(
    '/api/alerts/read-all',
    {
      preHandler: guards.requireAuthenticatedMutation,
      preValidation: async (request) => {
        if (request.body === undefined) {
          request.body = {};
        }
      },
      schema: { body: readAllAlertsBodySchema },
    },
    async (request) => {
      return markAllAlertsRead(db, {
        parentId: request.auth.parent.id,
        childId: request.body?.childId,
      });
    }
  );
}
