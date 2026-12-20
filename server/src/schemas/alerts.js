import { paginationQueryProps, positiveIdSchema } from './common.js';

export const listAlertsQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...paginationQueryProps,
    childId: positiveIdSchema,
    isRead: { type: 'string', enum: ['true', 'false'] },
  },
};

export const readAllAlertsBodySchema = {
  type: ['object', 'null'],
  additionalProperties: false,
  properties: {
    childId: positiveIdSchema,
  },
};
