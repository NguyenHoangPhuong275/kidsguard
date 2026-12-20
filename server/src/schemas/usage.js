import { isoDateSchema, sourceEnumSchema } from './common.js';

export const childUsageQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    days: { type: 'integer', enum: [7, 14, 30] },
    from: isoDateSchema,
    to: isoDateSchema,
    source: sourceEnumSchema,
  },
};

export const childAppsQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    date: isoDateSchema,
    source: sourceEnumSchema,
  },
};
