/**
 * The house typed error. It has a file of its own so that a small file of this package (the release key) can throw it
 * without reading the package's main file: the website's bundler sends a page only the files it reads from.
 */
export class TypedDomainError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "TypedDomainError";
  }
}
