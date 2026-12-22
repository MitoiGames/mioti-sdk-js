import type { ErrorCode } from './protocol';

/** Every SDK call rejects with this. `code` is one of the protocol's error codes. */
export class MiotiError extends Error {
  readonly code: ErrorCode;
  /** Set on `version_conflict`: the save's current version. */
  readonly currentVersion?: number;

  constructor(code: ErrorCode, message: string, currentVersion?: number) {
    super(message);
    this.name = 'MiotiError';
    this.code = code;
    if (currentVersion !== undefined) this.currentVersion = currentVersion;
  }
}
