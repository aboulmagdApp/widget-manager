export type WidgetErrorCode =
  | 'INVALID_DEFINITION'
  | 'DUPLICATE_ID'
  | 'NOT_FOUND'
  | 'DESTROYED'
  | 'DESTROY_IN_PROGRESS'
  | 'TEARDOWN_IN_PROGRESS'
  | 'LOAD_IN_PROGRESS'
  | 'POLICY_CONFLICT'
  | 'LIFECYCLE_FAILED';

/** For logs: thrown values may carry URLs, tokens or personal data, so only the type is named. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.constructor.name : typeof error;
}

export class WidgetError extends Error {
  readonly code: WidgetErrorCode;
  readonly widgetId: string | undefined;
  /** Set for `POLICY_CONFLICT`: the open widget that cannot be minimized. */
  readonly blockingWidgetId: string | undefined;

  constructor(code: WidgetErrorCode, message: string, widgetId?: string, cause?: unknown, blockingWidgetId?: string) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'WidgetError';
    this.code = code;
    this.widgetId = widgetId;
    this.blockingWidgetId = blockingWidgetId;
  }
}
