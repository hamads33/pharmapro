// Runtime API used by the desktop app (read-only). The compiler (compile.ts, csv.ts) is a
// build-time tool run by `pnpm --filter @pharmapro/reference-catalogue compile`.
export * from './query';
export { REFERENCE_SCHEMA_VERSION } from './schema';
