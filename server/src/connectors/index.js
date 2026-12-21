import { AppError } from '../lib/errors.js';
import * as adguard from './adguard.js';
import * as discord from './discord.js';
import * as nextdns from './nextdns.js';
import * as telegram from './telegram.js';
import * as webhook from './webhook.js';

export const CONNECTOR_TYPES = Object.freeze([
  'telegram',
  'discord',
  'webhook',
  'nextdns',
  'adguard_home',
]);

export const OUTBOUND_CONNECTOR_TYPES = Object.freeze(['telegram', 'discord', 'webhook']);
export const PULL_CONNECTOR_TYPES = Object.freeze(['nextdns', 'adguard_home']);

const OUTBOUND_SET = new Set(OUTBOUND_CONNECTOR_TYPES);
const PULL_SET = new Set(PULL_CONNECTOR_TYPES);

export function isOutboundConnectorType(type) {
  return OUTBOUND_SET.has(type);
}

export function isPullConnectorType(type) {
  return PULL_SET.has(type);
}

export function validateConnectorConfigByType(
  type,
  { config = {}, existingConfig = null, secret, requireSecret = true, hasExistingSecret = false },
  runtimeOptions = {}
) {
  const allowLoopback = Boolean(!runtimeOptions.requireHttps && runtimeOptions.allowPrivateNetwork);
  switch (type) {
    case 'telegram':
      return telegram.validateTelegramConfig({ config, secret, requireSecret });
    case 'discord':
      return discord.validateDiscordConfig(
        { config, existingConfig, secret, requireSecret },
        { baseUrl: runtimeOptions.baseUrls?.discord }
      );
    case 'webhook':
      return webhook.validateWebhookConfig(
        { config, secret },
        {
          requireHttps: Boolean(runtimeOptions.requireHttps),
          allowPrivateNetwork: Boolean(runtimeOptions.allowPrivateNetwork),
          allowLoopback,
        }
      );
    case 'nextdns':
      return nextdns.validateNextDnsConfig({ config, secret, requireSecret });
    case 'adguard_home':
      return adguard.validateAdGuardConfig(
        { config, secret, hasExistingSecret },
        { allowLoopback }
      );
    default:
      throw new AppError(400, 'VALIDATION_ERROR', 'Loại kết nối nền tảng không được hỗ trợ.', [
        { field: 'type', message: 'Loại kết nối không hợp lệ.' },
      ]);
  }
}

export async function testConnectorDriver(connector, secret, runtimeOptions = {}) {
  const allowLoopback = Boolean(!runtimeOptions.requireHttps && runtimeOptions.allowPrivateNetwork);
  const shared = {
    fetchImpl: runtimeOptions.fetchImpl,
    lookupImpl: runtimeOptions.lookupImpl,
    timeoutMs: runtimeOptions.timeoutMs,
  };

  switch (connector.type) {
    case 'telegram':
      return telegram.testTelegramConnection(
        { config: connector.config, secret },
        {
          ...shared,
          baseUrl: runtimeOptions.baseUrls?.telegram,
          requireHttps: runtimeOptions.requireHttps,
          allowPrivateNetwork: runtimeOptions.allowPrivateNetwork,
          allowLoopback,
        }
      );
    case 'discord':
      return discord.testDiscordConnection(
        { config: connector.config, secret, name: connector.name },
        {
          ...shared,
          baseUrl: runtimeOptions.baseUrls?.discord,
          requireHttps: runtimeOptions.requireHttps,
        }
      );
    case 'webhook':
      return webhook.testWebhookConnection(
        { config: connector.config, secret, name: connector.name },
        {
          ...shared,
          requireHttps: Boolean(runtimeOptions.requireHttps),
          allowPrivateNetwork: Boolean(runtimeOptions.allowPrivateNetwork),
          allowLoopback,
        }
      );
    case 'nextdns':
      return nextdns.getStatus(
        { config: connector.config, secret, name: connector.name },
        {
          ...shared,
          baseUrl: runtimeOptions.baseUrls?.nextdns,
          requireHttps: runtimeOptions.requireHttps,
          allowPrivateNetwork: runtimeOptions.allowPrivateNetwork,
          allowLoopback,
        }
      );
    case 'adguard_home':
      return adguard.getStatus(
        { config: connector.config, secret, name: connector.name },
        { ...shared, allowLoopback }
      );
    default:
      throw new AppError(400, 'UNSUPPORTED_OPERATION', 'Loại kết nối không được hỗ trợ.');
  }
}

export async function sendAlertViaDriver(connector, secret, alert, context, runtimeOptions = {}) {
  const allowLoopback = Boolean(!runtimeOptions.requireHttps && runtimeOptions.allowPrivateNetwork);
  const shared = {
    fetchImpl: runtimeOptions.fetchImpl,
    lookupImpl: runtimeOptions.lookupImpl,
    timeoutMs: runtimeOptions.timeoutMs,
  };

  switch (connector.type) {
    case 'telegram':
      return telegram.sendTelegramAlert(
        { config: connector.config, secret, alert, context },
        {
          ...shared,
          baseUrl: runtimeOptions.baseUrls?.telegram,
          requireHttps: runtimeOptions.requireHttps,
          allowPrivateNetwork: runtimeOptions.allowPrivateNetwork,
          allowLoopback,
        }
      );
    case 'discord':
      return discord.sendDiscordAlert(
        { config: connector.config, secret, alert, context },
        {
          ...shared,
          baseUrl: runtimeOptions.baseUrls?.discord,
          requireHttps: runtimeOptions.requireHttps,
        }
      );
    case 'webhook':
      return webhook.sendWebhookAlert(
        { config: connector.config, secret, alert, context },
        {
          ...shared,
          requireHttps: Boolean(runtimeOptions.requireHttps),
          allowPrivateNetwork: Boolean(runtimeOptions.allowPrivateNetwork),
          allowLoopback,
        }
      );
    default:
      throw new AppError(
        400,
        'UNSUPPORTED_OPERATION',
        'Kết nối này không hỗ trợ gửi cảnh báo ra ngoài.'
      );
  }
}

export async function fetchUsageViaDriver(connector, secret, childRef, range, runtimeOptions = {}) {
  const allowLoopback = Boolean(!runtimeOptions.requireHttps && runtimeOptions.allowPrivateNetwork);
  const shared = {
    fetchImpl: runtimeOptions.fetchImpl,
    lookupImpl: runtimeOptions.lookupImpl,
    timeoutMs: runtimeOptions.timeoutMs,
    now: runtimeOptions.now,
  };

  switch (connector.type) {
    case 'nextdns':
      return nextdns.fetchUsage(
        { config: connector.config, secret, name: connector.name },
        childRef,
        range,
        {
          ...shared,
          baseUrl: runtimeOptions.baseUrls?.nextdns,
          maxTotalMs: runtimeOptions.maxTotalMs,
          concurrency: runtimeOptions.concurrency,
          requireHttps: runtimeOptions.requireHttps,
          allowPrivateNetwork: runtimeOptions.allowPrivateNetwork,
          allowLoopback,
        }
      );
    case 'adguard_home':
      return adguard.fetchUsage(
        { config: connector.config, secret, name: connector.name },
        childRef,
        range,
        { ...shared, allowLoopback }
      );
    default:
      throw new AppError(
        400,
        'UNSUPPORTED_OPERATION',
        'Kết nối này chỉ hỗ trợ gửi cảnh báo, không hỗ trợ đồng bộ dữ liệu sử dụng.'
      );
  }
}

export async function applyRuleViaDriver(connector, secret, childRef, rule) {
  if (connector.type === 'nextdns') {
    return nextdns.applyRule({ config: connector.config, secret }, childRef, rule);
  }
  if (connector.type === 'adguard_home') {
    return adguard.applyRule({ config: connector.config, secret }, childRef, rule);
  }
  throw new AppError(
    400,
    'UNSUPPORTED_OPERATION',
    'Kết nối này không hỗ trợ áp dụng quy tắc tự động.'
  );
}

export { adguard, discord, nextdns, telegram, webhook };
