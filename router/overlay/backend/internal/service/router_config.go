package service

import (
	"os"
	"strconv"
)

type routerConfig struct{ owner, a, c, reserve int64 }

func routerID(key string) int64 {
	n, err := strconv.ParseInt(os.Getenv(key), 10, 64)
	if err != nil || n < 1 {
		return 0
	}
	return n
}

func readRouterConfig() (routerConfig, bool) {
	cfg := routerConfig{routerID("ROUTER_OWNER"), routerID("ROUTER_A"), routerID("ROUTER_C"), routerID("ROUTER_PRO")}
	return cfg, cfg.owner > 0 && cfg.a > 0 && cfg.c > 0 && cfg.reserve > 0 && cfg.a != cfg.c && cfg.a != cfg.reserve && cfg.c != cfg.reserve
}
func (cfg routerConfig) source(id int64) bool { return id == cfg.a || id == cfg.c }
