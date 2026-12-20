import { idParamSchema } from '../schemas/common.js';
import {
  createRuleBodySchema,
  listRulesQuerySchema,
  updateRuleBodySchema,
} from '../schemas/rules.js';
import { createRule, deleteRule, listRules, updateRule } from '../services/rules.js';

export function registerRulesRoutes(app, { db, guards }) {
  app.get(
    '/api/rules',
    {
      preHandler: guards.requireAuth,
      schema: { querystring: listRulesQuerySchema },
    },
    async (request) => {
      const data = await listRules(db, {
        parentId: request.auth.parent.id,
        childId: request.query.childId,
      });
      return { data };
    }
  );

  app.post(
    '/api/rules',
    {
      preHandler: guards.requireAuthenticatedMutation,
      schema: { body: createRuleBodySchema },
    },
    async (request, reply) => {
      const data = await createRule(db, {
        parentId: request.auth.parent.id,
        parentTimezone: request.auth.parent.timezone,
        input: request.body,
      });
      return reply.code(201).send({ data });
    }
  );

  app.patch(
    '/api/rules/:id',
    {
      preHandler: guards.requireAuthenticatedMutation,
      schema: { params: idParamSchema, body: updateRuleBodySchema },
    },
    async (request) => {
      const data = await updateRule(db, {
        parentId: request.auth.parent.id,
        parentTimezone: request.auth.parent.timezone,
        ruleId: request.params.id,
        input: request.body,
      });
      return { data };
    }
  );

  app.delete(
    '/api/rules/:id',
    {
      preHandler: guards.requireAuthenticatedMutation,
      schema: { params: idParamSchema },
    },
    async (request, reply) => {
      await deleteRule(db, {
        parentId: request.auth.parent.id,
        ruleId: request.params.id,
      });
      return reply.code(204).send();
    }
  );
}
