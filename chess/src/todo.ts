/**
 * Throw this from anything you haven't written yet. The UI catches it and shows
 * a friendly "not implemented yet" banner instead of crashing.
 */
export class NotImplementedError extends Error {
  constructor(public step: string) {
    super(`Not implemented yet: ${step}`);
    this.name = 'NotImplementedError';
  }
}

export function todo(step: string): never {
  throw new NotImplementedError(step);
}
