package service

import (
	"context"
	"errors"
	"github.com/stretchr/testify/require"
	"testing"
)

type testPeakStore struct {
	AccountRepository
	inPro  map[int64]bool
	broken bool
}

func (r *testPeakStore) LocalPeakActive(ctx context.Context, group int64) (bool, error) {
	if r.broken {
		return false, errors.New("test failure")
	}
	return r.inPro[group], nil
}
func TestLocalPeakRoute(t *testing.T) {
	routerFixture(t)
	t.Setenv("LOCAL_PEAK_ENABLED", "1")
	r := &testPeakStore{inPro: map[int64]bool{5: true}}
	s := &OpenAIGatewayService{accountRepo: r}
	a, c := int64(5), int64(7)
	ka := &APIKey{ID: 11, UserID: 1, GroupID: &a}
	kc := &APIKey{ID: 12, UserID: 1, GroupID: &c}
	ctx := withOpenAILegacySessionHash(context.Background(), "legacy")
	id, h := s.LocalPeakTarget(ctx, ka, "client", "")
	require.EqualValues(t, 8, *id)
	require.NotEqual(t, "client", h)
	require.Empty(t, s.openAILegacySessionCacheKey(ctx, h))
	require.EqualValues(t, 5, *ka.GroupID)
	require.EqualValues(t, 11, ka.ID)
	i, m := s.LocalPeakTarget(ctx, kc, "client", "")
	require.EqualValues(t, 7, *i)
	require.Equal(t, "client", m)
	r.inPro[7] = true
	i, m = s.LocalPeakTarget(ctx, kc, "client", "")
	require.EqualValues(t, 8, *i)
	require.NotEqual(t, m, h)
	i, m = s.LocalPeakTarget(ctx, ka, "client", "resp_locked")
	require.EqualValues(t, 5, *i)
	require.Equal(t, m, "client")
	i, m = s.LocalPeakTarget(ctx, &APIKey{ID: 21, UserID: 2, GroupID: &a}, "client", "")
	require.EqualValues(t, 5, *i)
	require.Equal(t, m, "client")
	r.inPro[5] = false
	i, m = s.LocalPeakTarget(ctx, ka, "client", "")
	require.EqualValues(t, 5, *i)
	require.Equal(t, "client", m)
	require.NotEmpty(t, s.openAILegacySessionCacheKey(ctx, m))
	r.broken = true
	i, m = s.LocalPeakTarget(ctx, kc, "client", "")
	require.EqualValues(t, 7, *i)
	require.Equal(t, "client", m)
}
