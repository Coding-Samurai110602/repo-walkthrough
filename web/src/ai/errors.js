// Errors that cross the Abhishek/Ashish boundary (SPEC.md "Interfaces (A3)" §7).
// kind is one of classifyError()'s kinds (web/src/ai/quota.js).
export class AnswerError extends Error {
  /** @param {string} kind @param {string} message */
  constructor(kind, message) {
    super(message);
    this.name = "AnswerError";
    this.kind = kind;
  }
}
