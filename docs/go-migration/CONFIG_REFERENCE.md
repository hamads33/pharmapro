# Configuration

See goapp/ops/env.example and vendor.env.example. They deliberately omit secret values. Set ADDR to a unique loopback address and port per pharmacy. Set PUBLIC_ORIGIN to one exact external origin without a trailing slash. TRUST_PROXY=1 requires the local proxy to replace X-Real-IP. Never expose the upstream port. NODE_ENV=test is the only mode permitting insecure owner cookies or disabled enrollment. OWNER_CASHIER_REPORTS stays off until approval. Preserve existing OWNER_SESSION_SECRET and OWNER_MFA_KEY independently. Database pools read DATABASE_URL or LICENSE_DATABASE_URL.

Set PG_MIGRATIONS_DIR and LICENSE_MIGRATIONS_DIR for the two migrators. The vendor binary uses HOST and PORT, LICENSE_ADMIN_ORIGINS, LICENSE_MFA_KEY, LICENSE_SESSION_SECRET, LICENSE_SIGNING_KID and LICENSE_SIGNING_KEY_FILE. For publishing set independent LICENSE_RELEASE_KID and LICENSE_RELEASE_KEY_FILE. Protect the private keys with mode 0600, restricted to the licensing identity. Owner support remains off in production. Only disposable test environments should use LICENSE_OWNER_CONNECTIONS, OWNER_SUPPORT_CUSTOMER_ID, OWNER_SUPPORT_SECRET and OWNER_SUPPORT_ENABLED.

Legacy HOST/PORT, multi-origin CORS and logging options are not fully interchangeable with the cloud binary. Provision the replacement explicitly. No client setting changes are planned.
