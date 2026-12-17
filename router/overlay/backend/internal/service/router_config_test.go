package service

import "testing"

// Fixture IDs are local to these tests.
func routerFixture(t *testing.T) {
	t.Helper()
	t.Setenv("ROUTER_OWNER", "1")
	t.Setenv("ROUTER_A", "5")
	t.Setenv("ROUTER_C", "7")
	t.Setenv("ROUTER_PRO", "8")
	t.Setenv("ROUTER_SESSION_SEED", "")
}

func TestRouterRejectsOverlappingGroups(t *testing.T) {
	routerFixture(t)
	t.Setenv("ROUTER_PRO", "7")
	if _, ok := readRouterConfig(); ok {
		t.Fatal("reserve must be independent")
	}
}
