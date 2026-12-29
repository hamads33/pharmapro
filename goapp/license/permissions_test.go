package main

import (
	"slices"
	"strings"
	"testing"
)

func TestVendorPermissionBoundaries(t *testing.T) {
	want := map[string]string{
		"auditor":          "platform.read audit.read",
		"support_engineer": "platform.read notes.write",
		"license_manager":  "platform.read audit.read notes.write customers.manage licenses.manage devices.manage",
		"operations_admin": "platform.read audit.read notes.write customers.manage customers.lifecycle deployments.manage releases.manage",
		"super_admin":      "platform.read audit.read notes.write customers.manage customers.lifecycle licenses.manage devices.manage deployments.manage releases.manage releases.publish_stable staff.manage",
	}
	for role := range roleLabels {
		if _, ok := want[role]; !ok {
			t.Errorf("missing permission expectations for %s", role)
		}
	}
	for role, grants := range want {
		got, expected := permissions(role, "full"), strings.Fields(grants)
		slices.Sort(got)
		slices.Sort(expected)
		if !slices.Equal(got, expected) {
			t.Errorf("%s permissions = %v, want %v", role, got, expected)
		}
		for _, scope := range []string{"", "mfa_setup", "unknown"} {
			if got := permissions(role, scope); len(got) != 0 {
				t.Errorf("%s has permissions %v before full authentication (scope %q)", role, got, scope)
			}
		}
	}
	if got := permissions("unknown", "full"); len(got) != 0 {
		t.Errorf("unrecognized role has permissions %v", got)
	}
}
