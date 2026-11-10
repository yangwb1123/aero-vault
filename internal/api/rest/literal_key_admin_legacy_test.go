package rest

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"testing"

	"github.com/aero-vault/aero-vault/internal/access"
	"github.com/aero-vault/aero-vault/internal/service"
)

func TestLiteralKeyAdminLegacyPrefixIsDecodedExactlyOnce(t *testing.T) {
	env := newAdminDeleteEnv(t, "opsecret:*:admin", nil, nil)
	literalKeySeed(t, env.svc, "a;b/child", "literal")
	literalKeySeed(t, env.svc, "a%3Bb/child", "encoded-neighbor")
	response, body := req(t, http.MethodDelete,
		env.ts.URL+"/v1/admin/files/default/a%3Bb/child?hard=1", nil,
		map[string]string{"Authorization": "Bearer opsecret"})
	if response.StatusCode != http.StatusNoContent {
		t.Fatalf("admin legacy delete status=%d body=%s", response.StatusCode, body)
	}
	if _, err := env.svc.Stat(literalKeyContext(), "default", "default", "a;b/child"); !errors.Is(err, service.ErrNotFound) {
		t.Errorf("literal legacy object survived: %v", err)
	}
	if got := literalKeyBody(t, env.svc, "a%3Bb/child"); got != "encoded-neighbor" {
		t.Fatalf("encoded neighbor changed: %q", got)
	}
}

type literalLegacyDeleteProvider struct {
	mu    sync.Mutex
	calls []access.Resource
}

func (p *literalLegacyDeleteProvider) Authorize(_ context.Context, _ access.Principal, _ access.Action, resource access.Resource) (access.Decision, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.calls = append(p.calls, resource)
	return access.Decision{Allowed: resource.Bucket != service.DefaultBucket || resource.Key != "a;b/child"}, nil
}

func TestLiteralKeyAdminLegacyFallbackReauthorizesDecodedKey(t *testing.T) {
	provider := &literalLegacyDeleteProvider{}
	env := newAdminDeleteEnv(t, "opsecret:*:admin", nil, nil, provider)
	literalKeySeed(t, env.svc, "a;b/child", "literal")
	literalKeySeed(t, env.svc, "a%3Bb/child", "encoded-neighbor")
	response, body := req(t, http.MethodDelete,
		env.ts.URL+"/v1/admin/files/default/a%3Bb/child?hard=1", nil,
		map[string]string{"Authorization": "Bearer opsecret"})
	if response.StatusCode != http.StatusForbidden {
		t.Fatalf("denied legacy fallback status=%d body=%s", response.StatusCode, body)
	}
	provider.mu.Lock()
	defer provider.mu.Unlock()
	if len(provider.calls) != 2 || provider.calls[0].Bucket != "a%3Bb" || provider.calls[0].Key != "child" || provider.calls[1].Bucket != "default" || provider.calls[1].Key != "a;b/child" {
		t.Errorf("explicit and legacy authorization identities=%+v", provider.calls)
	}
	if got := literalKeyBody(t, env.svc, "a;b/child"); got != "literal" {
		t.Errorf("denied literal changed=%q", got)
	}
	if got := literalKeyBody(t, env.svc, "a%3Bb/child"); got != "encoded-neighbor" {
		t.Errorf("neighbor changed=%q", got)
	}
}
