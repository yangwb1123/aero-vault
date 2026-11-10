package rest

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/aero-vault/aero-vault/internal/access"
	"github.com/aero-vault/aero-vault/internal/service"
)

func TestLiteralKeyIdempotencyReplayUsesDecodedIdentity(t *testing.T) {
	svc, _, base := literalKeyRouter(t, true)
	if err := svc.SetBucketVersioning(literalKeyContext(), "default", "default", true); err != nil {
		t.Fatal(err)
	}
	key := "replay/%2F/+ 资料"
	wire := literalKeyWire(key)
	literalKeySeed(t, svc, key, "literal-before")
	literalKeySeed(t, svc, wire, "neighbor-before")
	headers := map[string]string{"Idempotency-Key": "literal-identity"}
	first, firstBody := req(t, http.MethodPut, base+"/files/"+wire, []byte("after"), headers)
	if first.StatusCode != http.StatusCreated {
		t.Fatalf("first PUT status=%d body=%s", first.StatusCode, firstBody)
	}
	second, secondBody := req(t, http.MethodPut, base+"/files/"+wire, []byte("after"), headers)
	if second.StatusCode != first.StatusCode || string(secondBody) != string(firstBody) || second.Header.Get("Idempotency-Replayed") != "true" {
		t.Fatalf("retry status=%d replayed=%q body=%s", second.StatusCode, second.Header.Get("Idempotency-Replayed"), secondBody)
	}
	versions, err := svc.ListVersions(literalKeyContext(), "default", "default", key)
	if err != nil || len(versions) != 2 {
		t.Fatalf("literal versions=%d error=%v", len(versions), err)
	}
	if got := literalKeyBody(t, svc, wire); got != "neighbor-before" {
		t.Fatalf("neighbor changed: %q", got)
	}
	response, body := req(t, http.MethodPut, base+"/files/replay/%2F/%2B%20%E8%B5%84%E6%96%99", []byte("after"), headers)
	if response.StatusCode != http.StatusConflict {
		t.Fatalf("different decoded path should conflict: status=%d body=%s", response.StatusCode, body)
	}
}

func TestLiteralKeyReplayResolverPreservesDomainIdentity(t *testing.T) {
	for _, tc := range []struct{ wire, want string }{
		{"/v1/files/%2Fsecret", "/secret"},
		{"/v1/files/percent%252Fkey", "percent%2Fkey"},
		{"/v1/files/plus+key", "plus+key"},
		{"/v1/files/percent%252Fkey%2Fmetadata", "percent%2Fkey"},
	} {
		request := httptest.NewRequest(http.MethodPut, tc.wire, nil)
		target, err := resolveReplayTarget(request)
		if err != nil || target.key != tc.want {
			t.Errorf("wire=%q target=%q error=%v want=%q", tc.wire, target.key, err, tc.want)
		}
	}
	request := httptest.NewRequest(http.MethodPut, "/v1/files/protected", nil)
	request.URL.RawPath = "/v1/files/different"
	if _, err := resolveReplayTarget(request); !errors.Is(err, service.ErrInvalidArgs) {
		t.Fatalf("malformed replay identity error=%v", err)
	}
}

func TestLiteralKeyHistoricalEncodedReplayFailsClosed(t *testing.T) {
	svc, repo, base := literalKeyRouter(t, true)
	key := "history/%2F/+ 资料"
	wire := literalKeyWire(key)
	literalKeySeed(t, svc, key, "literal")
	literalKeySeed(t, svc, wire, "historical-encoded-object")
	headers := map[string]string{"Idempotency-Key": "historical-cache"}
	response, body := req(t, http.MethodPut, base+"/files/"+wire, []byte("current"), headers)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("first status=%d body=%s", response.StatusCode, body)
	}
	record, claimed, err := repo.ClaimIdempotencyKey(t.Context(), "default", "historical-cache", "", "")
	if err != nil || claimed {
		t.Fatalf("load record claimed=%v error=%v", claimed, err)
	}
	historical, err := svc.Stat(literalKeyContext(), "default", "default", wire)
	if err != nil {
		t.Fatal(err)
	}
	alterReplayAdmission(t, &record, func(admission *service.ReplayAdmission) {
		admission.Resource.Key = wire
		admission.Object = &historical
		if err := service.ValidateReplayAdmission(*admission); err != nil {
			t.Fatalf("historical admission must be internally consistent: %v", err)
		}
	})
	record.ResponseBody, err = json.Marshal(toObjectDTO(historical))
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPut, "/v1/files/"+wire, nil)
	request.Header.Set("Idempotency-Key", "historical-cache")
	request = request.WithContext(literalKeyContext())
	if err := NewHandler(svc, nil).AdmitReplay(request, record); !access.IsResourceBoundaryFault(err) {
		t.Fatalf("historical encoded cache admitted: %v", err)
	}
	if got := literalKeyBody(t, svc, key); got != "current" {
		t.Errorf("literal changed=%q", got)
	}
	if got := literalKeyBody(t, svc, wire); got != "historical-encoded-object" {
		t.Errorf("historical object changed=%q", got)
	}
}
