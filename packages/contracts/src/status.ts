import { z } from 'zod';

/**
 * Hardware/integration state shown to cashiers. There is intentionally no "connected"
 * value that could be shown without a real integration test (PRD §5.3, UX-09/UX-10).
 *  - not_configured: nothing has been set up
 *  - unverified:     configured or assumed, but never proven working on real hardware
 *  - ready:          verified by a real check at runtime
 *  - error:          a real check failed
 */
export const IntegrationState = z.enum(['not_configured', 'unverified', 'ready', 'error']);
export type IntegrationState = z.infer<typeof IntegrationState>;
