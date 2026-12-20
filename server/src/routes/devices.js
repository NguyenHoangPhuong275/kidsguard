import { idParamSchema } from '../schemas/common.js';
import { createPairingCodeBodySchema, pairDeviceBodySchema } from '../schemas/devices.js';
import {
  createPairingCode,
  listChildDevices,
  pairDevice,
  revokeDevice,
} from '../services/devices.js';

export function registerDevicesRoutes(app, { db, guards }) {
  app.post(
    '/api/children/:id/pairing-code',
    {
      onRequest: guards.requireAuthenticatedMutation,
      preValidation: async (request) => {
        if (request.body === undefined) {
          request.body = {};
        }
      },
      schema: { params: idParamSchema, body: createPairingCodeBodySchema },
    },
    async (request, reply) => {
      const result = await createPairingCode(db, {
        parentId: request.auth.parent.id,
        childId: request.params.id,
      });
      return reply.code(201).send(result);
    }
  );

  app.post(
    '/api/devices/pair',
    {
      config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
      schema: { body: pairDeviceBodySchema },
    },
    async (request, reply) => {
      const result = await pairDevice(db, { input: request.body });
      return reply.code(201).send(result);
    }
  );

  app.get(
    '/api/children/:id/devices',
    {
      onRequest: guards.requireAuth,
      schema: { params: idParamSchema },
    },
    async (request) => {
      const devices = await listChildDevices(db, {
        parentId: request.auth.parent.id,
        childId: request.params.id,
      });
      return { devices };
    }
  );

  app.delete(
    '/api/devices/:id',
    {
      onRequest: guards.requireAuthenticatedMutation,
      schema: { params: idParamSchema },
    },
    async (request) => {
      const device = await revokeDevice(db, {
        parentId: request.auth.parent.id,
        deviceId: request.params.id,
      });
      return { device };
    }
  );
}
