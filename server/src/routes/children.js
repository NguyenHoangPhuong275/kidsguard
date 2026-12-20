import { createChildBodySchema, updateChildBodySchema } from '../schemas/children.js';
import { idParamSchema } from '../schemas/common.js';
import {
  createChild,
  deleteChild,
  getChildDetail,
  listChildren,
  updateChild,
} from '../services/children.js';

export function registerChildrenRoutes(app, { db, guards }) {
  app.get('/api/children', { preHandler: guards.requireAuth }, async (request) => {
    const data = await listChildren(db, {
      parentId: request.auth.parent.id,
      parentTimezone: request.auth.parent.timezone,
    });
    return { data };
  });

  app.post(
    '/api/children',
    {
      preHandler: guards.requireAuthenticatedMutation,
      schema: { body: createChildBodySchema },
    },
    async (request, reply) => {
      const data = await createChild(db, {
        parentId: request.auth.parent.id,
        input: request.body,
      });
      return reply.code(201).send({ data });
    }
  );

  app.get(
    '/api/children/:id',
    {
      preHandler: guards.requireAuth,
      schema: { params: idParamSchema },
    },
    async (request) => {
      const data = await getChildDetail(db, {
        parentId: request.auth.parent.id,
        childId: request.params.id,
        parentTimezone: request.auth.parent.timezone,
      });
      return { data };
    }
  );

  app.patch(
    '/api/children/:id',
    {
      preHandler: guards.requireAuthenticatedMutation,
      schema: { params: idParamSchema, body: updateChildBodySchema },
    },
    async (request) => {
      const data = await updateChild(db, {
        parentId: request.auth.parent.id,
        childId: request.params.id,
        input: request.body,
      });
      return { data };
    }
  );

  app.delete(
    '/api/children/:id',
    {
      preHandler: guards.requireAuthenticatedMutation,
      schema: { params: idParamSchema },
    },
    async (request, reply) => {
      await deleteChild(db, {
        parentId: request.auth.parent.id,
        childId: request.params.id,
      });
      return reply.code(204).send();
    }
  );
}
