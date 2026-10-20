/** Client-generated identifiers: new records and idempotency keys for posted documents. */
export function newId(): string {
  return crypto.randomUUID();
}
