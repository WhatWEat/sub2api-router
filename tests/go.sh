#!/bin/sh
set -eu
cd /src/backend
export CGO_ENABLED=0 GOMAXPROCS=2 GOMEMLIMIT=3200MiB GOCACHE=/cache/build GOMODCACHE=/cache/modules
go test -p 1 -trimpath -gcflags='github.com/Wei-Shaw/sub2api/ent=-l -dwarf=false' -vet=off -count=1 -v -run '^(TestRouterRejectsOverlappingGroups|TestLocalPlusGroupForward|TestLocalPeakRoute|TestLocalStickySixHours|TestBuildUpstreamRequestNamespacesCodexIdentityByOAuthAccount|TestCodexForkKeepsParentPromptCacheKeyUpstream|TestCodexRequestBodyIdentityNamespaceIsStablePerOAuthAccount|TestSetStickySessionAccountID_DualWriteOldEnabled|TestBuildOpenAIWSHeadersNamespacesCodexIdentityByOAuthAccount)$' ./internal/service
go build -p 1 -trimpath -gcflags='github.com/Wei-Shaw/sub2api/ent=-l -dwarf=false' -o /tmp/router-check ./cmd/server
