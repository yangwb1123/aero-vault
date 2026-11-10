package rest

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/aero-vault/aero-vault/internal/service"
)

func TestLiteralKeyFolderPrefixIdentity(t *testing.T) {
	svc, _, base := literalKeyRouter(t, true)
	if err := svc.SetBucketVersioning(literalKeyContext(), "default", "default", true); err != nil {
		t.Fatal(err)
	}
	key := "目录/%2F/+ folder "
	wire := literalKeyWire(key)
	literalKeySeed(t, svc, key+"/child", "literal-child")
	literalKeySeed(t, svc, wire+"/child", "encoded-child")
	response, body := req(t, http.MethodPost, base+"/folders/"+wire, nil, nil)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("create folder status=%d body=%s", response.StatusCode, body)
	}
	if _, err := svc.Stat(literalKeyContext(), "default", "default", key+"/"); err != nil {
		t.Fatalf("literal folder marker missing: %v", err)
	}
	response, body = req(t, http.MethodDelete, base+"/folders/"+wire, nil, nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("delete folder status=%d body=%s", response.StatusCode, body)
	}
	if _, err := svc.Stat(literalKeyContext(), "default", "default", key+"/child"); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("literal child survived: %v", err)
	}
	if got := literalKeyBody(t, svc, wire+"/child"); got != "encoded-child" {
		t.Fatalf("neighbor folder changed: %q", got)
	}
}

func TestLiteralKeyRestoreUsesLiteralIdentity(t *testing.T) {
	svc, _, base := literalKeyRouter(t, true)
	key := "restore/%2F/+ 资料"
	wire := literalKeyWire(key)
	literalKeySeed(t, svc, key, "literal")
	literalKeySeed(t, svc, wire, "neighbor")
	if err := svc.Delete(literalKeyContext(), "default", "default", key, false); err != nil {
		t.Fatal(err)
	}
	response, body := req(t, http.MethodPost, base+"/files/"+wire+"/restore", nil, nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("restore status=%d body=%s", response.StatusCode, body)
	}
	if got := literalKeyBody(t, svc, key); got != "literal" {
		t.Fatalf("restored literal body=%q", got)
	}
	if got := literalKeyBody(t, svc, wire); got != "neighbor" {
		t.Fatalf("neighbor changed=%q", got)
	}
}

func TestLiteralKeyMalformedRawPathCannotWrite(t *testing.T) {
	svc, _, _ := literalKeyRouter(t, false)
	literalKeySeed(t, svc, "protected", "before")
	for _, raw := range []string{"/files/%ZZ", "/files/other"} {
		request := httptest.NewRequest(http.MethodPut, "/files/protected", strings.NewReader("after"))
		request.URL.RawPath = raw
		route := chi.NewRouteContext()
		route.URLParams.Add("*", "protected")
		ctx := context.WithValue(literalKeyContext(), chi.RouteCtxKey, route)
		request = request.WithContext(ctx)
		response := httptest.NewRecorder()
		NewHandler(svc, nil).Put(response, request)
		if response.Code != http.StatusBadRequest {
			t.Errorf("raw=%q status=%d body=%s", raw, response.Code, response.Body.String())
		}
		if got := literalKeyBody(t, svc, "protected"); got != "before" {
			t.Fatalf("invalid transport wrote object: %q", got)
		}
	}
}
