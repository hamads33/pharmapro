> **December 2026 release update.** See the [current PharmaPro handover](CURRENT_HANDOVER.md) for the Go/HTMX deployment, enforced Windows activation, validation evidence and remaining release gates.

# Production licensing over the public IP

PharmaPro POS 0.1.5 uses `https://13.206.45.239` for activation, refresh and transfer requests. The installed build requires a signed activation and trusts the public key in `apps/desktop/electron/main/services/licensing/policy.ts`. Keep the corresponding private key on the licensing server. Keep the staff and Owner interfaces on their existing SSH tunnel.

The IPv4 default HTTPS listener serves the IP certificate because Windows clients dialing a numeric IP can omit SNI. It requires the IP Host header and proxies only POST on the exact activation, refresh and transfer paths. Existing named HTTPS sites keep their own certificates. Port 80 serves the IP certificate challenge.

The isolated Certbot installation under `/opt/ppgo9/certbot-ip` uses `/etc/ppgo9/acme` for its certificate state. `ppgo9-ip-cert.timer` checks renewal every six hours and the renewal service tests and reloads Nginx after certificate deployment. Check its status and journal before rollout. Run the following renewal rehearsal on the licensing server.

```sh
sudo /opt/ppgo9/certbot-ip/bin/certbot renew --dry-run --non-interactive \
  --config-dir /etc/ppgo9/acme/config --work-dir /etc/ppgo9/acme/work \
  --logs-dir /etc/ppgo9/acme/logs
```

For a release smoke test on Windows, set `PACKAGED_APP` to the unpacked executable and run `packaged-smoke.spec.ts`. Set `PHARMAPRO_E2E_RELEASE_LICENCE` to a short-lived, single-device QA licence to also test activation, setup and checkout in an isolated profile. Expire the QA licence after the test and keep its value out of logs and Git. The test uses the release's real HTTPS endpoint and public verification key.
