/*
 * The typed API client's maker, as the browser fetches it (phone loading, 7 Dec 2026): the contract's client with every
 * route's request and answer schemas, and with them the library that runs the schemas. Together about 86 kB compressed.
 *
 * This is the only file on every page's path that reads them, and it is reached only through the `import()` in
 * contractClientLate.ts, so they are a script of their own, never one of every page's first scripts. A plain import of
 * `createContractClient` in a file the root layout reaches would put them back (tests/architecture/every-page-scripts.test.ts).
 */
export { createContractClient } from "@debateai/contract";
