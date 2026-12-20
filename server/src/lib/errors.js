export class AppError extends Error {
  constructor(statusCode, code, message, details = []) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function formatErrorBody(code, message, details = []) {
  return {
    error: {
      code,
      message,
      details,
    },
  };
}

function mapPgError(err) {
  if (!err || typeof err.code !== 'string') return null;

  if (err.code === '23505') {
    if (err.constraint === 'rules_active_daily_limit_idx') {
      return new AppError(
        409,
        'ACTIVE_DAILY_LIMIT_EXISTS',
        'Trẻ đã có một quy tắc giới hạn ngày đang bật.'
      );
    }
    if (err.constraint === 'rules_active_app_rule_idx') {
      return new AppError(
        409,
        'ACTIVE_APP_RULE_EXISTS',
        'Trẻ đã có một quy tắc cùng loại đang bật cho ứng dụng này.'
      );
    }
    if (err.constraint === 'parents_email_lower_idx') {
      return new AppError(
        409,
        'EMAIL_ALREADY_REGISTERED',
        'Email này đã gắn với một tài khoản Google khác.'
      );
    }
    return new AppError(409, 'CONFLICT', 'Bản ghi bị trùng dữ liệu duy nhất.');
  }

  if (err.code === '23503') {
    return new AppError(400, 'INVALID_REFERENCE', 'Tham chiếu dữ liệu không hợp lệ.');
  }

  if (
    err.code === '23514' ||
    err.code === '22P02' ||
    err.code === '22003' ||
    err.code === '22021'
  ) {
    return new AppError(400, 'VALIDATION_ERROR', 'Dữ liệu không thỏa mãn ràng buộc.');
  }

  return null;
}

function mapFastifyClientError(err) {
  if (!err) return null;
  if (err.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || err.code === 'FST_ERR_CTP_EMPTY_JSON_BODY') {
    return new AppError(400, 'INVALID_JSON', 'Nội dung JSON không hợp lệ.');
  }
  if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên vượt quá giới hạn cho phép.');
  }
  if (err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
    return new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Định dạng Content-Type không được hỗ trợ.');
  }
  if (err.statusCode === 429) {
    return new AppError(429, 'RATE_LIMITED', 'Quá nhiều yêu cầu, vui lòng thử lại sau.');
  }
  if (typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500) {
    return new AppError(err.statusCode, 'BAD_REQUEST', 'Yêu cầu không hợp lệ.');
  }
  return null;
}

export function registerErrorHandler(app, { isProduction }) {
  app.setNotFoundHandler((_req, reply) => {
    return reply.code(404).send(formatErrorBody('NOT_FOUND', 'Không tìm thấy tài nguyên.'));
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      return reply
        .code(err.statusCode)
        .send(formatErrorBody(err.code, err.message, err.details));
    }

    if (err && Array.isArray(err.validation)) {
      const details = err.validation.map((item) => ({
        field: item.instancePath
          ? item.instancePath.replace(/^\//, '')
          : item.params?.missingProperty || item.params?.additionalProperty || '',
        message: item.message || 'Giá trị không hợp lệ',
      }));
      return reply
        .code(400)
        .send(formatErrorBody('VALIDATION_ERROR', 'Dữ liệu đầu vào không hợp lệ.', details));
    }

    const mappedClient = mapFastifyClientError(err);
    if (mappedClient) {
      return reply
        .code(mappedClient.statusCode)
        .send(formatErrorBody(mappedClient.code, mappedClient.message, mappedClient.details));
    }

    const mappedPg = mapPgError(err);
    if (mappedPg) {
      return reply
        .code(mappedPg.statusCode)
        .send(formatErrorBody(mappedPg.code, mappedPg.message, mappedPg.details));
    }

    request.log.error({ err }, 'Unhandled server error');

    const message = isProduction
      ? 'Đã xảy ra lỗi hệ thống.'
      : err?.message || 'Internal Server Error';

    return reply.code(500).send(formatErrorBody('INTERNAL_ERROR', message));
  });
}
