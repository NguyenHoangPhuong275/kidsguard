import { CONNECTOR_TYPES } from '../connectors/index.js';
import { positiveIdSchema } from './common.js';

const connectorConfigSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    chat_id: { type: 'string', maxLength: 100 },
    url: { type: 'string', maxLength: 2048 },
    profile_id: { type: 'string', maxLength: 64 },
    base_url: { type: 'string', maxLength: 2048 },
    username: { type: ['string', 'null'], maxLength: 120 },
    client_filter: { type: ['string', 'null'], maxLength: 120 },
    webhook_id: { type: 'string', maxLength: 30 },
  },
};

export const listConnectorsQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    type: { type: 'string', enum: CONNECTOR_TYPES },
    childId: positiveIdSchema,
  },
};

export const createConnectorBodySchema = {
  type: 'object',
  required: ['type', 'name'],
  additionalProperties: false,
  properties: {
    type: { type: 'string', enum: CONNECTOR_TYPES },
    name: { type: 'string', minLength: 1, maxLength: 100 },
    child_id: { anyOf: [positiveIdSchema, { type: 'null' }] },
    enabled: { type: 'boolean', default: true },
    config: connectorConfigSchema,
    secret: { type: ['string', 'null'], maxLength: 2048 },
  },
};

export const updateConnectorBodySchema = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 100 },
    child_id: { anyOf: [positiveIdSchema, { type: 'null' }] },
    enabled: { type: 'boolean' },
    config: connectorConfigSchema,
    secret: { type: ['string', 'null'], maxLength: 2048 },
  },
};

export const testConnectorBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {},
};

export const syncConnectorBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    days: { type: 'integer', minimum: 1, maximum: 14 },
  },
};
