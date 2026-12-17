package service

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"time"
)

type localPeakStore interface {
	LocalPeakActive(context.Context, int64) (bool, error)
}

// Query only for the owner's two eligible groups. A routing failure never
// grants an additional pool. The original authenticated key is kept for billing.
func (s *OpenAIGatewayService) localProActive(ctx context.Context, group int64) bool {
	cfg, valid := readRouterConfig()
	if !valid || s == nil || os.Getenv("LOCAL_PEAK_ENABLED") != "1" || !cfg.source(group) {
		return false
	}
	store, ok := s.accountRepo.(localPeakStore)
	if !ok {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, 1200*time.Millisecond)
	defer cancel()
	pro, err := store.LocalPeakActive(ctx, group)
	if err != nil {
		if ctx.Err() != context.Canceled {
			slog.Warn("local_peak.selection_unavailable", "group", group, "error", err)
		}
		return false
	}
	return pro
}

// Re-evaluate even without traffic so a recovery hold can finish while idle.
func (s *OpenAIGatewayService) startLocalPeakWatch() {
	cfg, valid := readRouterConfig()
	if !valid || os.Getenv("LOCAL_PEAK_ENABLED") != "1" {
		return
	}
	if _, ok := s.accountRepo.(localPeakStore); !ok {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.localPeakCancel = cancel
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			for _, g := range []int64{cfg.a, cfg.c} {
				s.localProActive(ctx, g)
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

// LocalPeakTarget changes selection and sticky storage only. Never mutate the
// inbound session, input body, billing key, or a pinned continuation.
func (s *OpenAIGatewayService) LocalPeakTarget(ctx context.Context, key *APIKey, session, previous string) (*int64, string) {
	if key == nil {
		return nil, session
	}
	cfg, valid := readRouterConfig()
	if !valid || key.GroupID == nil || key.ID <= 0 || key.UserID != cfg.owner || previous != "" || !s.localProActive(ctx, *key.GroupID) {
		return key.GroupID, session
	}
	target := cfg.reserve
	if session != "" {
		session = "peak:" + DeriveSessionHashFromSeed(fmt.Sprintf("%d/%d/%s", *key.GroupID, key.ID, session))
	}
	return &target, session
}
