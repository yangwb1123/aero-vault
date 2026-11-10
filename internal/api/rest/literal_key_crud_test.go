package rest

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/aero-vault/aero-vault/internal/access"
	mw "github.com/aero-vault/aero-vault/internal/middleware"
	"github.com/aero-vault/aero-vault/internal/repository"
	"github.com/aero-vault/aero-vault/internal/service"
)

// Force the browser's percent-encoded plus, unlike Go's canonical PathEscape.
func literalKeyWire(key string) string {
	escaped := strings.ReplaceAll(url.PathEscape(key), "%2F", "/")
	return strings.ReplaceAll(escaped, "+", "%2B")
}

func literalKeyRouter(t *testing.T, mounted bool, decodedRoute ...bool) (*service.FileService, repository.Repository, string) {
	t.Helper()
	svc, repo, _ := setupTest(t)
	handler := NewRouter(svc, repo, nil, nil, nil, nil, nil,
		slog.Default(), false, nil, nil, 0, false)
	var router http.Handler = handler
	prefix := ""
	if mounted || len(decodedRoute) > 0 && decodedRoute[0] {
		outer := chi.NewRouter()
		if len(decodedRoute) > 0 && decodedRoute[0] {
			outer.Use(func(next http.Handler) http.Handler {
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					chi.RouteContext(r.Context()).RoutePath = r.URL.Path
					next.ServeHTTP(w, r)
				})
			})
		}
		mount := "/"
		if mounted {
			mount, prefix = "/v1", "/v1"
		}
		outer.Mount(mount, handler)
		router = outer
	}
	admitted := mw.Tenant(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := access.WithPrincipal(r.Context(), access.Principal{
			SubjectID: "literal-key-tester", TenantID: service.DefaultTenant,
			Kind: access.PrincipalUser, Scopes: []string{"read", "write", "admin"},
		})
		router.ServeHTTP(w, r.WithContext(ctx))
	}))
	server := httptest.NewServer(admitted)
	t.Cleanup(server.Close)
	return svc, repo, server.URL + prefix
}

func literalKeyContext() context.Context {
	return access.WithPrincipal(context.Background(), access.Principal{
		SubjectID: "literal-key-tester", TenantID: service.DefaultTenant,
		Kind: access.PrincipalUser, Scopes: []string{"read", "write", "admin"},
	})
}

func literalKeySeed(t *testing.T, svc *service.FileService, key, body string) {
	t.Helper()
	if _, err := svc.Put(literalKeyContext(), "default", "default", key,
		strings.NewReader(body), int64(len(body)), service.PutOptions{ContentType: "text/plain"}); err != nil {
		t.Fatalf("seed literal key %q: %v", key, err)
	}
}

func literalKeyBody(t *testing.T, svc *service.FileService, key string) string {
	t.Helper()
	reader, _, err := svc.Get(literalKeyContext(), "default", "default", key)
	if err != nil {
		t.Fatalf("read exact service key %q: %v", key, err)
	}
	body, readErr := io.ReadAll(reader)
	closeErr := reader.Close()
	if readErr != nil || closeErr != nil {
		t.Fatalf("read exact service key %q: read=%v close=%v", key, readErr, closeErr)
	}
	return string(body)
}

func TestLiteralKeyReadsIndependentSeededIdentity(t *testing.T) {
	for _, mounted := range []bool{false, true} {
		name := "direct"
		if mounted {
			name = "mounted"
		}
		t.Run(name, func(t *testing.T) {
			svc, _, base := literalKeyRouter(t, mounted)
			for _, key := range []string{"资料/%2F/+ 空格?#.txt ", "plus+/file.txt", "percent/%2F.txt", "percent/100%ZZ.txt", "suffix/%2F 资料/tags", "suffix/%2F 资料/metadata", "suffix/%2F 资料/acl", "suffix/%2F 资料/versions", "suffix/%2F 资料/thumbnail"} {
				literalKeySeed(t, svc, key, "literal:"+key)
				wire := literalKeyWire(key)
				if wire != key {
					literalKeySeed(t, svc, wire, "encoded-neighbor")
				}
				response, body := req(t, http.MethodGet, base+"/files/"+wire+"?representation=content", nil, nil)
				if response.StatusCode != http.StatusOK || string(body) != "literal:"+key {
					t.Errorf("GET key=%q status=%d body=%q", key, response.StatusCode, body)
				}
				response, body = req(t, http.MethodHead, base+"/files/"+wire+"?representation=content", nil, nil)
				if response.StatusCode != http.StatusOK || len(body) != 0 {
					t.Errorf("HEAD key=%q status=%d body=%q", key, response.StatusCode, body)
				}
			}
		})
	}
}

func TestLiteralKeyPutAndDeleteDoNotModifyEncodedNeighbor(t *testing.T) {
	svc, _, base := literalKeyRouter(t, true)
	key := "write/%2F/+ 资料.txt "
	wire := literalKeyWire(key)
	literalKeySeed(t, svc, key, "literal-before")
	literalKeySeed(t, svc, wire, "encoded-before")
	response, body := req(t, http.MethodPut, base+"/files/"+wire, []byte("replacement"), nil)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("PUT status=%d body=%s", response.StatusCode, body)
	}
	if got := literalKeyBody(t, svc, key); got != "replacement" {
		t.Errorf("literal body=%q", got)
	}
	if got := literalKeyBody(t, svc, wire); got != "encoded-before" {
		t.Errorf("encoded neighbor changed: %q", got)
	}
	response, body = req(t, http.MethodDelete, base+"/files/"+wire, nil, nil)
	if response.StatusCode != http.StatusNoContent {
		t.Fatalf("DELETE status=%d body=%s", response.StatusCode, body)
	}
	if got := literalKeyBody(t, svc, wire); got != "encoded-before" {
		t.Errorf("encoded neighbor deleted or changed: %q", got)
	}
	if _, err := svc.Stat(context.Background(), "default", "default", key); err == nil {
		t.Error("literal object survived deletion")
	}
}

func TestLiteralKeyAlreadyDecodedMountedRoutePath(t *testing.T) {
	svc, _, base := literalKeyRouter(t, true, true)
	key := "decoded/%2F/+ 资料 %ZZ"
	literalKeySeed(t, svc, key, "literal")
	literalKeySeed(t, svc, literalKeyWire(key), "encoded-neighbor")
	response, body := req(t, http.MethodGet, base+"/files/"+literalKeyWire(key)+"?representation=content", nil, nil)
	if response.StatusCode != http.StatusOK || string(body) != "literal" {
		t.Fatalf("decoded RoutePath status=%d body=%q", response.StatusCode, body)
	}
}
