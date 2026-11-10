package rest

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/aero-vault/aero-vault/internal/access"
	"github.com/aero-vault/aero-vault/internal/auth"
	"github.com/aero-vault/aero-vault/internal/config"
	mw "github.com/aero-vault/aero-vault/internal/middleware"
	"github.com/aero-vault/aero-vault/internal/repository"
	"github.com/aero-vault/aero-vault/internal/server"
	"github.com/aero-vault/aero-vault/internal/service"
	"github.com/aero-vault/aero-vault/internal/storage"
	"github.com/aero-vault/aero-vault/internal/thumbnail"
)

type literalKeySecurityFixture struct {
	web   *httptest.Server
	repo  repository.Repository
	svc   *service.FileService
	reads *countingStore
}

func newLiteralKeySecurityFixture(t *testing.T, collideETags bool) *literalKeySecurityFixture {
	t.Helper()
	dir := restFixtureSchemaDir(t, t.Context(), "literal-security.db")
	repo, err := repository.Open(t.Context(), "sqlite", "file:"+filepath.Join(dir, "literal-security.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = repo.Close() })
	if err := repo.Migrate(t.Context()); err != nil {
		t.Fatal(err)
	}
	local, err := storage.NewLocal(storage.LocalConfig{Root: filepath.Join(dir, "objects")})
	if err != nil {
		t.Fatal(err)
	}
	reads := &countingStore{Storage: local}
	var store storage.Storage = reads
	if collideETags {
		store = &forcedThumbnailETagStore{Storage: reads, etag: forcedThumbnailETag}
	}
	manager, err := access.NewManager(repo.(access.Store), access.Config{
		Enabled: true, DefaultPolicy: access.DefaultTenant,
		ShareSecret: []byte("literal-security-share-secret-32bytes"),
	})
	if err != nil {
		t.Fatal(err)
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	svc := service.NewFileService(store, repo, logger).WithAuthorizer(manager).WithTenantStatusEnforcement()
	f := &literalKeySecurityFixture{repo: repo, svc: svc, reads: reads}
	f.web = serveLiteralKeySecurityFixture(t, f, manager, logger)
	return f
}

func serveLiteralKeySecurityFixture(t *testing.T, f *literalKeySecurityFixture, manager *access.Manager, logger *slog.Logger) *httptest.Server {
	t.Helper()
	registry, err := auth.Parse("alice:default:read+write+vault.file.delete,operator:*:admin")
	if err != nil {
		t.Fatal(err)
	}
	registry.WithPutPresigner(auth.NewPutPresigner("literal-security-presign-secret-32bytes"))
	router := chi.NewRouter()
	router.Mount("/v1", NewRouter(f.svc, f.repo, nil, nil, nil, nil, registry, logger, false, nil, nil, 0, false,
		func(h *Handler) {
			h.WithAccessManager(manager, "").WithThumbnailCache(thumbnail.NewCache(1<<20, 0))
			h.WithAdminAuthorizationProvider(AdminMatrixProvider{})
		}))
	handler := server.ApplyMiddleware(router, f.repo, registry, mw.NewRateLimiter(0, 0), &config.Config{}, logger,
		mw.NewConcurrencyLimiter(0).Middleware(), nil)
	web := httptest.NewServer(handler)
	t.Cleanup(web.Close)
	return web
}

// Seed through FileService, not the parser under test. A matching bug in a PUT
// helper must not make authorization or cache tests accidentally pass.
func (f *literalKeySecurityFixture) put(t *testing.T, tenant, key string, body []byte, contentType string) repository.Object {
	t.Helper()
	ctx := access.WithPrincipal(context.Background(), access.Principal{
		SubjectID: "alice", TenantID: tenant, Kind: access.PrincipalUser,
		Scopes: []string{"read", "write", "vault.file.delete"},
	})
	object, err := f.svc.Put(ctx, tenant, "default", key, bytes.NewReader(body), int64(len(body)), service.PutOptions{ContentType: contentType})
	if err != nil {
		t.Fatal(err)
	}
	return object
}
