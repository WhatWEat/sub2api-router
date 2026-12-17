package service

import (
	"context"
	"fmt"
	"github.com/Wei-Shaw/sub2api/internal/config"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestLocalPlusGroupForward(t *testing.T) {
	gin.SetMode(gin.TestMode)
	routerFixture(t)
	t.Setenv("ROUTER_SESSION_SEED", strings.Repeat("x", 64))
	for _, passthrough := range []bool{false, true} {
		t.Run(fmt.Sprintf("passthrough=%t", passthrough), func(t *testing.T) {
			type sample struct{ legacy, session, metadata, key, thread, auth, account, conversation string }
			forward := func(id, g, k, user int64, session string) sample {
				t.Helper()
				c, _ := gin.CreateTestContext(httptest.NewRecorder())
				c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
				c.Set("api_key", &APIKey{ID: k, UserID: user, GroupID: &g})
				c.Request.Header.Set("User-Agent", "codex_cli_rs/0.167.0")
				c.Request.Header.Set("originator", "codex_cli_rs")
				c.Request.Header.Set("session-id", session)
				c.Request.Header.Set("thread-id", "client-thread")
				body := []byte(fmt.Sprintf(`{"model":"gpt-6.3-astra","stream":false,"input":[{"type":"message","role":"user","content":"hi"}],"prompt_cache_key":%q,"client_metadata":{"session_id":%q,"thread_id":"client-thread"}}`, session, session))
				upstream := &httpUpstreamRecorder{resp: &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"text/event-stream"}}, Body: io.NopCloser(strings.NewReader("data: [DONE]\n\n"))}}
				svc := &OpenAIGatewayService{cfg: &config.Config{}, httpUpstream: upstream, toolCorrector: NewCodexToolCorrector()}
				a := newTestOAuthAccount(id, map[string]any{"openai_oauth_passthrough": passthrough})
				a.Status = StatusActive
				a.Schedulable = true
				a.Concurrency = 2
				a.Credentials = map[string]any{"plan_type": "plus", "access_token": fmt.Sprint("token-", id), "chatgpt_account_id": fmt.Sprint("upstream-", id)}
				if id == 2 {
					a.Type = AccountTypeAPIKey
					a.Credentials = map[string]any{"api_key": "dummy-test-value"}
					a.Extra["openai_responses_supported"] = true
					a.Extra["openai_passthrough"] = passthrough
				}
				if id == 1 {
					a.Credentials["plan_type"] = "prolite"
				}
				if id == 8 {
					a.Credentials["plan_type"] = "pro"
				}
				_, err := svc.Forward(context.Background(), c, a, body)
				require.NoError(t, err)
				require.Empty(t, a.localSessionScope)
				require.NotNil(t, upstream.lastReq)
				h := upstream.lastReq.Header
				return sample{h.Get("session_id"), h.Get("session-id"), gjson.GetBytes(upstream.lastBody, "client_metadata.session_id").String(), gjson.GetBytes(upstream.lastBody, "prompt_cache_key").String(), gjson.GetBytes(upstream.lastBody, "client_metadata.thread_id").String(), h.Get("Authorization"), h.Get("Chatgpt-Account-Id"), h.Get("conversation_id")}
			}
			for _, group := range []int64{5, 7} {
				a := forward(22, group, 74, 1, "client-A")
				pro10 := forward(1, group, 74, 1, "client-A")
				pro20 := forward(8, group, 74, 1, "client-A")
				apiReserve := forward(2, group, 74, 1, "client-A")
				require.NotEmpty(t, apiReserve.legacy)
				require.NotEmpty(t, apiReserve.key)
				require.NotEqual(t, "client-A", apiReserve.legacy)
				require.NotEqual(t, "client-A", apiReserve.key)
				require.Equal(t, apiReserve.metadata, apiReserve.key)
				require.Equal(t, "Bearer dummy-test-value", apiReserve.auth)
				for _, different := range []sample{a, pro10, pro20, forward(2, group, 75, 1, "client-A"), forward(2, group, 74, 1, "client-B")} {
					require.NotEqual(t, apiReserve.key, different.key)
					require.NotEqual(t, apiReserve.legacy, different.legacy)
				}
				require.Equal(t, apiReserve, forward(2, 8, 74, 1, "client-A"))
				require.NotEqual(t, apiReserve.key, forward(2, 2, 74, 1, "client-A").key)
				require.Equal(t, apiReserve, forward(2, group, 74, 1, "client-A"))
				require.NotEqual(t, a.legacy, pro10.legacy)
				require.NotEqual(t, a.key, pro10.key)
				require.NotEqual(t, pro20.legacy, pro10.legacy)
				require.NotEqual(t, pro20.key, pro10.key)
				require.Equal(t, forward(1, 8, 74, 1, "client-A"), pro10)
				require.Equal(t, forward(8, 8, 74, 1, "client-A"), pro20)
				returned := forward(26, group, 74, 1, "client-A")
				require.Equal(t, a.legacy, returned.legacy)
				require.Equal(t, a.key, returned.key)
				require.NotEmpty(t, a.legacy)
				require.NotEmpty(t, a.key)
				require.Empty(t, a.session) // The hyphenated client header is filtered. The wire header is session_id.
				require.NotEmpty(t, a.metadata)
				require.NotEmpty(t, a.conversation)
				require.NotEmpty(t, a.thread)
				require.Equal(t, a.metadata, a.key)
				for _, id := range []int64{301, 302, 303} {
					b := forward(id, group, 74, 1, "client-A")
					require.Equal(t, a.legacy, b.legacy)
					require.Equal(t, a.session, b.session)
					require.Equal(t, a.metadata, b.metadata)
					require.Equal(t, a.key, b.key)
					require.NotEqual(t, a.thread, b.thread)
					require.NotEqual(t, a.auth, b.auth)
					require.NotEqual(t, a.account, b.account)
					if a.conversation != "" {
						require.NotEqual(t, a.conversation, b.conversation)
					}
				}
				require.NotEqual(t, a.key, forward(22, group, 75, 1, "client-A").key)
				require.NotEqual(t, a.key, forward(22, group, 74, 1, "client-B").key)
				require.NotEqual(t, forward(22, group, 74, 2, "client-A").key, forward(23, group, 74, 2, "client-A").key)
			}
			ab := forward(22, 5, 74, 1, "client-A")
			c := forward(22, 7, 74, 1, "client-A")
			require.NotEqual(t, ab.key, c.key)
			require.NotEqual(t, ab.metadata, c.metadata)
			require.NotEqual(t, ab.legacy, c.legacy)
			original := &Account{Platform: PlatformOpenAI, Type: AccountTypeOAuth, Credentials: map[string]any{"chatgpt_account_id": "upstream-22"}, localSessionScope: "router:v1:group:7:user:1:" + strings.Repeat("x", 64)}
			require.Equal(t, scopeCodexAccountIdentityValue(original, 74, "session", "client-A"), c.key)
			for _, g := range []int64{2, 3, 4, 6, 8} {
				require.NotEqual(t, forward(22, g, 74, 1, "client-A").key, forward(23, g, 74, 1, "client-A").key)
			}
		})
	}
}

type localTTLCache struct {
	GatewayCache
	ttl time.Duration
}

func (c *localTTLCache) SetSessionAccountID(_ context.Context, _ int64, _ string, _ int64, ttl time.Duration) error {
	c.ttl = ttl
	return nil
}
func (c *localTTLCache) RefreshSessionTTL(_ context.Context, _ int64, _ string, ttl time.Duration) error {
	c.ttl = ttl
	return nil
}
func TestLocalStickySixHours(t *testing.T) {
	cache := &localTTLCache{}
	s := &OpenAIGatewayService{cache: cache, cfg: &config.Config{}}
	s.cfg.Gateway.OpenAIWS.StickySessionTTLSeconds = 21600
	ctx := context.Background()
	require.NoError(t, s.BindStickySession(ctx, nil, "test", 22))
	require.Equal(t, 6*time.Hour, cache.ttl)
	cache.ttl = 0
	require.NoError(t, s.refreshStickySessionTTL(ctx, nil, "test", s.openAIWSSessionStickyTTL()))
	require.Equal(t, 6*time.Hour, cache.ttl)
}
