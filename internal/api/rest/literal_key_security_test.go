package rest

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"testing"

	"github.com/aero-vault/aero-vault/internal/access"
	"github.com/aero-vault/aero-vault/internal/repository"
)

// Encode the entire logical key, including slashes. This is a valid alternate
// wire spelling and deliberately differs from helpers that preserve separators.
func literalKeySecurityURL(base, key, representation string) string {
	endpoint := base + "/v1/files/" + url.PathEscape(key)
	if representation != "" {
		endpoint += "?" + url.Values{"representation": {representation}}.Encode()
	}
	return endpoint
}

func TestLiteralKeySecurityDenyDoesNotReadEscapedNeighbour(t *testing.T) {
	f := newLiteralKeySecurityFixture(t, false)
	key, neighbour := "boundary/secret.png", "boundary%2Fsecret.png"
	f.put(t, "default", key, pngBytes(t, 32, 24), "image/png")
	f.put(t, "default", neighbour, pngBytesAlt(t, 32, 24), "image/png")
	putWorkbenchACL(t, f.web, "Bearer operator", key, access.ResourceObject, access.EffectDeny, "object:read")
	assertLiteralKeySecurityReads(t, f, key, http.StatusForbidden)
	if got := f.reads.gets.Load(); got != 0 {
		t.Fatalf("denied target opened %d blobs", got)
	}
}

func TestLiteralKeySecurityTenantIdentityAndSuspension(t *testing.T) {
	f := newLiteralKeySecurityFixture(t, false)
	key := "tenant/secret.txt"
	f.put(t, "default", key, []byte("default bytes"), "text/plain")
	f.put(t, "default", "tenant%2Fsecret.txt", []byte("escaped neighbour"), "text/plain")
	f.put(t, "foreign", key, []byte("foreign bytes"), "text/plain")
	endpoint := literalKeySecurityURL(f.web.URL, key, "content")
	for _, tc := range []struct {
		auth, tenant, body string
		status             int
	}{
		{"Bearer alice", "default", "default bytes", http.StatusOK},
		{"Bearer alice", "foreign", "", http.StatusForbidden},
		{"Bearer operator", "foreign", "foreign bytes", http.StatusOK},
		{"", "default", "", http.StatusUnauthorized},
	} {
		response, body := req(t, http.MethodGet, endpoint, nil, map[string]string{
			"Authorization": tc.auth, "X-Aero-Tenant": tc.tenant,
		})
		if response.StatusCode != tc.status || (tc.status == http.StatusOK && string(body) != tc.body) {
			t.Errorf("auth=%q tenant=%s status=%d body=%q", tc.auth, tc.tenant, response.StatusCode, body)
		}
	}
	if err := f.repo.UpsertTenant(t.Context(), repository.TenantRecord{TenantID: "default", Status: "disabled"}); err != nil {
		t.Fatal(err)
	}
	for _, auth := range []string{"Bearer alice", "Bearer operator"} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			response, body := req(t, method, endpoint, nil, map[string]string{"Authorization": auth})
			if response.StatusCode != http.StatusForbidden {
				t.Errorf("suspended tenant method=%s auth=%q status=%d body=%q", method, auth, response.StatusCode, body)
			}
		}
	}
}

type literalKeyUnavailableProvider struct{ key string }

func (p literalKeyUnavailableProvider) Authorize(_ context.Context, _ access.Principal, action access.Action, resource access.Resource) (access.Decision, error) {
	if action == access.ActionRead && resource.Key == p.key {
		return access.Decision{}, errors.New("literal target provider unavailable")
	}
	return access.Decision{Allowed: true}, nil
}

func TestLiteralKeySecurityProviderFailureDoesNotReadNeighbour(t *testing.T) {
	f := newLiteralKeySecurityFixture(t, false)
	key := "provider/secret.png"
	f.put(t, "default", key, pngBytes(t, 32, 24), "image/png")
	f.put(t, "default", "provider%2Fsecret.png", pngBytesAlt(t, 32, 24), "image/png")
	f.svc.WithAuthorizer(literalKeyUnavailableProvider{key: key})
	assertLiteralKeySecurityReads(t, f, key, http.StatusInternalServerError)
	if got := f.reads.gets.Load(); got != 0 {
		t.Fatalf("provider failure opened %d blobs", got)
	}
}

func TestLiteralKeySecurityMissingDoesNotReadNeighbourOrParent(t *testing.T) {
	f := newLiteralKeySecurityFixture(t, false)
	f.put(t, "default", "missing", pngBytes(t, 32, 24), "image/png")
	f.put(t, "default", "missing%2Fthumbnail", pngBytesAlt(t, 32, 24), "image/png")
	assertLiteralKeySecurityReads(t, f, "missing/thumbnail", http.StatusNotFound)
	if got := f.reads.gets.Load(); got != 0 {
		t.Fatalf("missing target opened %d neighbour/parent blobs", got)
	}
}

func assertLiteralKeySecurityReads(t *testing.T, f *literalKeySecurityFixture, key string, want int) {
	t.Helper()
	for _, representation := range []string{"content", "thumbnail"} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			for _, headers := range []map[string]string{
				{"Authorization": "Bearer alice"},
				{"Authorization": "Bearer alice", "If-None-Match": "*"},
				{"Authorization": "Bearer alice", "Range": "bytes=0-3"},
			} {
				response, body := req(t, method, literalKeySecurityURL(f.web.URL, key, representation), nil, headers)
				if response.StatusCode != want {
					t.Errorf("key=%q method=%s representation=%s status=%d want=%d body=%q", key, method, representation, response.StatusCode, want, body)
				}
			}
		}
	}
}
