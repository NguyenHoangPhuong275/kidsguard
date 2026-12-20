export const positiveIdSchema = {
  type: 'string',
  pattern: '^[1-9][0-9]*$',
  maxLength: 19,
};

export const isoDateSchema = {
  type: 'string',
  pattern: '^\\d{4}-\\d{2}-\\d{2}$',
};

export const sourceEnumSchema = {
  type: 'string',
  enum: ['mock', 'agent'],
};

export const idParamSchema = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: positiveIdSchema,
  },
};

export const paginationQueryProps = {
  page: { type: 'integer', minimum: 1, maximum: 10000, default: 1 },
  limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
};

export const updateMeBodySchema = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    timezone: { type: 'string', minLength: 1, maxLength: 64 },
  },
};
