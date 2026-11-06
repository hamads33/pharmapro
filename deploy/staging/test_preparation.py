"""Offline invariants for generated isolation and honest cost assumptions."""
from decimal import Decimal
import json
from pathlib import Path
import tempfile
import subprocess
import sys
import unittest
from render import render
from cost_model import costs

HERE = Path(__file__).resolve().parent


class PreparationTests(unittest.TestCase):
    def setUp(self):
        self.config = json.loads((HERE / "plan.example.json").read_text())

    def test_production_or_extra_switches_are_refused(self):
        for value in [{**self.config, "environment": "production"}, {**self.config, "deploy": True}]:
            with self.assertRaises(ValueError):
                render(value)

    def test_domain_and_cidr_cannot_inject_configuration_or_open_all_admin_access(self):
        for domain in ["example.invalid; return 200;", "https://example.invalid", "*.example.invalid", "a\n}"]:
            with self.assertRaises(ValueError):
                render({**self.config, "base_domain": domain})
        for cidr in ["0.0.0.0/0", "::/0", "192.0.2.1/24"]:
            with self.assertRaises(ValueError):
                render({**self.config, "operator_cidr": cidr})

    def test_services_and_databases_have_distinct_identities_and_local_ports(self):
        files = render(self.config)
        self.assertIn("PORT=14400", files["cloud.env.example"])
        self.assertIn("PORT=14100", files["vendor.env.example"])
        self.assertIn("pharma_stage_cloud_app", files["cloud.env.example"])
        self.assertNotIn("pharma_stage_vendor_app", files["cloud.env.example"])
        self.assertIn("User=pharma-stage-vendor", files["pharmapro-staging-vendor.service.draft"])
        self.assertIn("listen_addresses = '127.0.0.1'", files["postgresql.conf.draft"])
        self.assertIn("host all all ::/0 reject", files["pg_hba.conf.draft"])

    def test_production_like_auth_and_disabled_support_are_not_optional(self):
        files = render(self.config)
        self.assertIn("OWNER_MFA_REQUIRED=1", files["cloud.env.example"])
        self.assertIn("OWNER_COOKIE_SECURE=1", files["cloud.env.example"])
        self.assertIn("OWNER_SUPPORT_ENABLED=0", files["cloud.env.example"])
        self.assertIn("LICENSE_OWNER_CONNECTIONS={}", files["vendor.env.example"])
        self.assertNotIn("LICENSE_RELEASE_KEY_FILE=", files["vendor.env.example"])
        self.assertNotIn("PHARMAPRO_LICENSE_ENFORCE", "\n".join(files.values()))

    def test_proxy_allowlist_headers_and_client_ip_are_consistent(self):
        nginx = render(self.config)["nginx.conf.draft"]
        self.assertEqual(nginx.count("deny all;"), 4)
        self.assertEqual(nginx.count('max-age=300'), 4)
        self.assertNotIn("$proxy_add_x_forwarded_for", nginx)
        self.assertIn("proxy_set_header X-Forwarded-For $remote_addr", nginx)
        self.assertNotIn("includeSubDomains", nginx)

    def test_renderer_never_overwrites_an_existing_directory(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "drafts"
            cmd = [sys.executable, str(HERE / "render.py"), "--config", str(HERE / "plan.example.json"), "--output", str(output)]
            self.assertEqual(subprocess.run(cmd, capture_output=True).returncode, 0)
            marker = output / "operator-note"
            marker.write_text("preserve")
            self.assertNotEqual(subprocess.run(cmd, capture_output=True).returncode, 0)
            self.assertEqual(marker.read_text(), "preserve")

    def test_cloud_template_has_no_secret_or_bootstrap_and_defaults_closed(self):
        template = json.loads((HERE / "lightsail.cfn.json").read_text())
        self.assertEqual(template["Parameters"]["ProvisioningApproved"]["Default"], "false")
        for resource in template["Resources"].values():
            self.assertEqual(resource["Condition"], "Approved")
            self.assertEqual(resource["DeletionPolicy"], "Retain")
            self.assertNotIn("UserData", resource["Properties"])
        ports = template["Resources"]["StagingHost"]["Properties"]["Networking"]["Ports"]
        self.assertEqual([p["FromPort"] for p in ports], [22, 80, 443])
        self.assertTrue(all(p["Ipv6Cidrs"] == [] for p in ports))

    def test_download_budget_is_full_installers_and_b2_egress_is_not_free(self):
        row = costs(10000)
        self.assertEqual(Decimal(row["downloads_gb_month"]), Decimal("6000"))
        self.assertEqual(Decimal(row["b2_direct_usd"]), Decimal("59.95851"))
        self.assertEqual(Decimal(row["r2_standard_usd"]), 0)
        self.assertEqual(Decimal(row["r2_no_allowance_whole_unit_bound_usd"]), Decimal("5.25"))
        self.assertEqual(Decimal(costs(1000)["downloads_gb_month"])*10, Decimal(row["downloads_gb_month"]))

    def test_r2_operations_over_free_tier_and_invalid_workload(self):
        self.assertGreater(Decimal(costs(100000)["r2_standard_usd"]), 0)
        for n in [0, -1]:
            with self.assertRaises(ValueError):
                costs(n)


if __name__ == "__main__":
    unittest.main()
