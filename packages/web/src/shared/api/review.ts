// The model-backed review errors, shared by AC grading (DetailPanel) and the
// meeting note's model picker.

/** No model is configured. The normal state of most machines, not a failure. */
export class ReviewUnavailableError extends Error {
  constructor() {
    super("no model configured");
    this.name = "ReviewUnavailableError";
  }
}

/** The provider was reached and did not answer usefully. `kind` says how. */
export class ReviewFailedError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
    this.name = "ReviewFailedError";
  }
}
