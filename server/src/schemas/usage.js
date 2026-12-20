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

export const ingestUsageBodySchema = {
  type: 'object',
  required: ['reported_at', 'snapshots'],
  additionalProperties: false,
  properties: {
    reported_at: { type: 'string', minLength: 1, maxLength: 64 },
    battery_level: { type: ['integer', 'null'], minimum: 0, maximum: 100 },
    is_charging: { type: ['boolean', 'null'] },
    os_version: { type: ['string', 'null'], maxLength: 60 },
    agent_version: { type: ['string', 'null'], maxLength: 40 },
    snapshots: {
      type: 'array',
      minItems: 0,
      maxItems: 500,
      items: {
        type: 'object',
        required: ['date', 'package_name', 'app_name', 'foreground_seconds'],
        additionalProperties: false,
        properties: {
          date: isoDateSchema,
          package_name: { type: 'string', minLength: 1, maxLength: 200 },
          app_name: { type: 'string', minLength: 1, maxLength: 200 },
          foreground_seconds: { type: 'integer', minimum: 0, maximum: 86400 },
          launch_count: { type: 'integer', minimum: 0, maximum: 100000, default: 0 },
        },
      },
    },
  },
};
