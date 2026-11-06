# M7C local-only infrastructure drafts

These artifacts prepare **staging**, not production or an already authorized deployment. See [architecture](../../docs/M7C_STAGING_PLAN.md), [operations](../../docs/M7C_OPERATIONS.md), [costs](../../docs/M7C_COST_AND_SIGNING.md) and [approval checklist](../../docs/M7C_DEPLOYMENT_APPROVAL.md).

| Artifact                          | Scope / actual limitation                                                                                                                                                                                                                                                               |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lightsail.cfn.json`              | Optional **new dedicated** VM, explicit narrow SSH/tester CIDRs, snapshots and retained static IP. Provisioning condition defaults false. No bootstrap, secrets, package installation, DNS, buckets, IAM grants or application services. Never use it to modify/import the existing VM. |
| `render.py` + `plan.example.json` | Standard-library local draft renderer for co-host or dedicated native services. Distinct users/ports, production-like server auth, disabled operational support, no release feed activation; local writes only into a **new** output directory.                                         |
| `cost_model.py`                   | Reproducible full-installer artifact traffic and provider arithmetic. Assumptions/rates and exclusions are in the cost pack, not binding quotes.                                                                                                                                        |
| `test_preparation.py`             | Offline safety-boundary and cost tests, not deployed-OS or TLS acceptance.                                                                                                                                                                                                              |

Safe local checks from repository root:

```text
python -m unittest discover -s deploy/staging -p test_preparation.py -v
python deploy/staging/cost_model.py
python deploy/staging/render.py --config deploy/staging/plan.example.json --output <NEW-local-draft-directory>
cfn-lint --template deploy/staging/lightsail.cfn.json --regions ap-south-1
```

The renderer never contacts AWS, SSH, DNS or services, and refuses to overwrite an existing directory. It rejects production environment selection, extra configuration switches, injected domains and broad/non-IPv4 operator networks. The example uses reserved DNS/address space and deliberately unusable secret placeholders. No private key is generated, copied or embedded. Keep rendered drafts outside the checkout; they are not an installed environment.

CloudFormation validation here is offline schema lint. Account quota, blueprint/bundle/key-pair/AZ availability, price and actual firewall behavior require future authorized verification. CIDR regex in CloudFormation is a coarse guard; actual approved addresses must be validated as networks before deployment. No world-open rules or DB ports are proposed. Confirm IPv6 behavior at deployment and enforce host firewall defaults independently. Retain policies prevent accidental resource removal but **can keep resources billing after stack deletion or condition changes**; do not flip approval false as cleanup or run any destroy action without separate authorization.

Native-service drafts use loopback API ports 14400/14100 and dedicated PG cluster 16/pharmapro-staging on 55432. They do not replace existing website/Node/MariaDB/PHP/Redis settings. The PostgreSQL systemd snippet is a drop-in for the named **staging cluster only**, not the umbrella service. App memory caps and PG limits are a proposed budget; backup/monitor/proxy allowances must also be configured and tested later. Existing Nginx must be syntax-tested against real certificates and its complete existing configuration before a separately approved graceful reload.

Deliberate blockers: secrets must come from approved custody; runtime/dependency artifacts and migration directories must be staged; TLS files must exist; dedicated users/database/roles and migrator/backup/monitor pg_hba rules are not created by the renderer; pgBackRest archive configuration will fail until a verified repository exists. Do not start these incomplete examples. RPO/RTO, capacity, real certificates, installer/power/two-PC behavior and cloud restores have not been validated by static rendering.

No apply/deploy shell or automatic cloud deployment workflow is supplied. This makes the review packet concrete without treating repository changes or a boolean parameter as infrastructure approval.
