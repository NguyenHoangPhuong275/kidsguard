import { sourceEnumSchema } from './common.js';

const childFieldProperties = {
  display_name: { type: 'string', minLength: 1, maxLength: 80 },
  google_email: { type: ['string', 'null'], maxLength: 254 },
  birth_year: { type: ['integer', 'null'], minimum: 1990 },
  avatar_url: { type: ['string', 'null'], maxLength: 500 },
  timezone: { type: ['string', 'null'], maxLength: 64 },
  primary_source: sourceEnumSchema,
  status: { type: 'string', enum: ['active', 'paused', 'archived'] },
};

export const createChildBodySchema = {
  type: 'object',
  required: ['display_name'],
  additionalProperties: false,
  properties: childFieldProperties,
};

export const updateChildBodySchema = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    ...childFieldProperties,
    primary_source_locked: { type: 'boolean' },
  },
};
