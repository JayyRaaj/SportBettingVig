export class OddsApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "OddsApiError";
  }
}

/** Thrown when CreditGuard refuses a call before it's made — never a network error. */
export class CreditRefusalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CreditRefusalError";
  }
}
