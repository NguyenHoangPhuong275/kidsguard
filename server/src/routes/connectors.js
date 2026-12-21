import { idParamSchema } from '../schemas/common.js';
import {
  createConnectorBodySchema,
  listConnectorsQuerySchema,
  syncConnectorBodySchema,
  testConnectorBodySchema,
  updateConnectorBodySchema,
} from '../schemas/connectors.js';
import {
  createConnector,
  deleteConnector,
  listConnectorDeliveries,
  listConnectors,
  syncConnector,
  testConnector,
  updateConnector,
} from '../services/connectors.js';

export function registerConnectorsRoutes(app, { db, config, guards, connectorOptions = {} }) {
  const encryptionKey = config.connectorEncryptionKey || config.csrfSecret;
  const runtimeOptions = {
    requireHttps: config.isProduction,
    allowPrivateNetwork: Boolean(
      !config.isProduction &&
        (connectorOptions.allowPrivateNetwork ?? config.allowPrivateConnectors)
    ),
    fetchImpl: connectorOptions.fetchImpl,
    lookupImpl: connectorOptions.lookupImpl,
    baseUrls: connectorOptions.baseUrls,
    timeoutMs: connectorOptions.timeoutMs,
    maxTotalMs: connectorOptions.maxTotalMs,
    concurrency: connectorOptions.concurrency,
  };

  app.get(
    '/api/connectors',
    {
      onRequest: guards.requireAuth,
      schema: { querystring: listConnectorsQuerySchema },
    },
    async (request) => {
      const connectors = await listConnectors(db, {
        parentId: request.auth.parent.id,
        encryptionKey,
        type: request.query.type,
        childId: request.query.childId,
      });
      return { connectors };
    }
  );

  app.post(
    '/api/connectors',
    {
      onRequest: guards.requireAuthenticatedMutation,
      schema: { body: createConnectorBodySchema },
    },
    async (request, reply) => {
      const connector = await createConnector(db, {
        parentId: request.auth.parent.id,
        encryptionKey,
        input: request.body,
        runtimeOptions,
      });
      return reply.code(201).send({ connector });
    }
  );

  app.patch(
    '/api/connectors/:id',
    {
      onRequest: guards.requireAuthenticatedMutation,
      schema: { params: idParamSchema, body: updateConnectorBodySchema },
    },
    async (request) => {
      const connector = await updateConnector(db, {
        parentId: request.auth.parent.id,
        connectorId: request.params.id,
        encryptionKey,
        input: request.body,
        runtimeOptions,
      });
      return { connector };
    }
  );

  app.delete(
    '/api/connectors/:id',
    {
      onRequest: guards.requireAuthenticatedMutation,
      schema: { params: idParamSchema },
    },
    async (request) => {
      return deleteConnector(db, {
        parentId: request.auth.parent.id,
        connectorId: request.params.id,
      });
    }
  );

  app.post(
    '/api/connectors/:id/test',
    {
      onRequest: guards.requireAuthenticatedMutation,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      preValidation: async (request) => {
        if (request.body === undefined) {
          request.body = {};
        }
      },
      schema: { params: idParamSchema, body: testConnectorBodySchema },
    },
    async (request) => {
      return testConnector(db, {
        parentId: request.auth.parent.id,
        connectorId: request.params.id,
        encryptionKey,
        runtimeOptions,
      });
    }
  );

  app.post(
    '/api/connectors/:id/sync',
    {
      onRequest: guards.requireAuthenticatedMutation,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      preValidation: async (request) => {
        if (request.body === undefined) {
          request.body = {};
        }
      },
      schema: { params: idParamSchema, body: syncConnectorBodySchema },
    },
    async (request) => {
      return syncConnector(db, {
        parentId: request.auth.parent.id,
        connectorId: request.params.id,
        encryptionKey,
        days: request.body?.days ?? 1,
        runtimeOptions,
      });
    }
  );

  app.get(
    '/api/connectors/:id/deliveries',
    {
      onRequest: guards.requireAuth,
      schema: { params: idParamSchema },
    },
    async (request) => {
      const deliveries = await listConnectorDeliveries(db, {
        parentId: request.auth.parent.id,
        connectorId: request.params.id,
      });
      return { deliveries };
    }
  );
}
