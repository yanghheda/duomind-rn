/**
 * 将外部 SDK 与文件系统异常转换为可展示的中文错误。
 * 仅在边界读取 unknown，不使用 any 兜底。
 */

export type AppErrorCode =
  | 'canceled'
  | 'invalid_url'
  | 'not_ready'
  | 'busy'
  | 'download_failed'
  | 'checksum_failed'
  | 'load_failed'
  | 'inference_failed'
  | 'release_failed'
  | 'cloud_not_configured'
  | 'cloud_unauthorized'
  | 'cloud_request_failed'
  | 'route_unavailable'
  | 'intent_parse_fail'
  | 'unknown';

export class AppError extends Error {
  readonly code: AppErrorCode;

  constructor(code: AppErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function isCanceledError(error: unknown): boolean {
  return isAppError(error) && error.code === 'canceled';
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof AppError) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return '发生未知错误，请稍后重试。';
}

export function toAppError(
  error: unknown,
  code: Exclude<AppErrorCode, 'canceled'>,
  fallbackMessage: string,
): AppError {
  if (isAppError(error)) {
    return error;
  }
  const detail = error instanceof Error ? error.message : '';
  return new AppError(
    code,
    detail.length > 0 ? `${fallbackMessage}\n${detail}` : fallbackMessage,
  );
}
