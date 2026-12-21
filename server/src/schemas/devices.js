export const REAL_DEVICE_PLATFORMS = Object.freeze([
  'android',
  'ios',
  'windows',
  'macos',
  'linux',
  'web',
  'router',
]);

export const createPairingCodeBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {},
};

export const pairDeviceBodySchema = {
  type: 'object',
  required: ['code', 'device_name'],
  additionalProperties: false,
  properties: {
    code: { type: 'string', minLength: 1, maxLength: 32 },
    device_name: { type: 'string', minLength: 1, maxLength: 100 },
    platform: {
      type: 'string',
      enum: [...REAL_DEVICE_PLATFORMS],
      default: 'android',
    },
    os_version: { type: ['string', 'null'], maxLength: 60 },
    agent_version: { type: ['string', 'null'], maxLength: 40 },
  },
};
