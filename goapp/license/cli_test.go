package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestOperator(t *testing.T) {
	dsn := os.Getenv("LICENSE_CLI_TEST_DSN")
	if dsn == "" {
		t.Skip("requires disposable empty database")
	}
	t.Setenv("LICENSE_DATABASE_URL", dsn)
	t.Setenv("LICENSE_MIGRATIONS_DIR", "../../database/license/migrations")
	ctx := context.Background()
	run := func(want bool, args ...string) {
		t.Helper()
		if e := operator(ctx, args); (e == nil) != want {
			t.Fatalf("%s: %v", args[0], e)
		}
	}
	run(true, "migrate")
	run(true, "migrate")
	dir := t.TempDir()
	for _, kid := range []string{"test1", "test2"} {
		path := filepath.Join(dir, kid)
		run(true, "keygen", kid, path)
		run(false, "keygen", kid, path)
		run(true, "register-key", kid, path)
		run(true, "activate-key", kid)
	}
	run(true, "retire-key", "test1")
	run(false, "activate-key", "test1")
	run(true, "trusted-keys")
	null, e := os.OpenFile(os.DevNull, os.O_WRONLY, 0)
	if e != nil {
		t.Fatal(e)
	}
	out := os.Stdout
	os.Stdout = null
	defer func() { os.Stdout = out; null.Close() }()
	run(true, "bootstrap-super-admin", "admin@example.test", "Admin")
	run(false, "bootstrap-super-admin", "admin2@example.test", "Admin")
	run(true, "create-admin", "staff@example.test", "Staff", "auditor")
	run(true, "reset-password", "staff@example.test")
	run(true, "reset-mfa", "staff@example.test", "synthetic")
	run(true, "disable-admin", "staff@example.test")
	run(true, "purge")
}
