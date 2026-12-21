import { paginationQueryProps, positiveIdSchema } from './common.js';

export const listAuditLogsQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...paginationQueryProps,
    childId: positiveIdSchema,
    targetType: { type: 'string', enum: ['parent', 'child', 'device', 'rule', 'connector'] },
  },
};
