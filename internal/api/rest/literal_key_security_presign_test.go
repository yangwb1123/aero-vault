package rest

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/aero-vault/aero-vault/internal/access"
)

func literalKeySecurityPresign(t *testing.T, f *literalKeySecurityFixture, key, operation string) string {
	t.Helper()
	endpoint := literalKeySecurityURL(f.web.URL, key, "") + "/presign?op=" + operation + "&expires=60"
	response, body := req(t, http.MethodPost, endpoint, nil, map[string]string{"Authorization": "Bearer alice"})
	var result struct{ URL string }
	if err := json.Unmarshal(body, &result); err != nil || response.StatusCode != http.StatusOK || result.URL == "" {
		t.Fatalf("presign op=%s key=%q status=%d body=%s err=%v", operation, key, response.StatusCode, body, err)
	}
	parsed, err := url.Parse(result.URL)
	if err != nil || parsed.Path != "/v1/files/"+key {
		t.Fatalf("signed target changed key=%q url=%q err=%v", key, result.URL, err)
	}
	return result.URL
}

func TestLiteralKeySecurityPresignedGetAndHeadExactIdentity(t *testing.T) {
	f := newLiteralKeySecurityFixture(t, false)
	for _, key := range []string{"sign/path.txt", "sign%2Fpath.txt", "sign/a%20b.txt", "sign/a b.txt", "sign/中文+?#%.txt"} {
		t.Run(key, func(t *testing.T) {
			payload := "exact signed bytes: " + key
			f.put(t, "default", key, []byte(payload), "text/plain")
			signed := literalKeySecurityPresign(t, f, key, "get")
			for _, method := range []string{http.MethodGet, http.MethodHead} {
				response, body := req(t, method, signed, nil, nil)
				if response.StatusCode != http.StatusOK || response.Header.Get("Content-Length") != strconv.Itoa(len(payload)) ||
					(method == http.MethodGet && string(body) != payload) || (method == http.MethodHead && len(body) != 0) {
					t.Errorf("signed %s key=%q status=%d body=%q headers=%v", method, key, response.StatusCode, body, response.Header)
				}
			}
			assertLiteralKeySecuritySignatureTampering(t, signed)
		})
	}
}

func assertLiteralKeySecuritySignatureTampering(t *testing.T, signed string) {
	t.Helper()
	parsed, err := url.Parse(signed)
	if err != nil {
		t.Fatal(err)
	}
	changed := *parsed
	changed.Path = "/v1/files/other-target"
	changed.RawPath = ""
	targets := []string{changed.String(), signed + "&representation=content", signed + "&version=other"}
	// Re-encode one separator without changing URL.Path: a signature binds the
	// exact wire path, not merely its decoded logical-key equivalent.
	wire := strings.TrimPrefix(parsed.EscapedPath(), "/v1/files/")
	if strings.Contains(wire, "/") {
		changed = *parsed
		changed.RawPath = "/v1/files/" + strings.Replace(wire, "/", "%2F", 1)
		targets = append(targets, changed.String())
	}
	for _, target := range targets {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			response, body := req(t, method, target, nil, nil)
			if response.StatusCode != http.StatusForbidden {
				t.Errorf("tampered signed %s accepted status=%d body=%q", method, response.StatusCode, body)
			}
		}
	}
}

func TestLiteralKeySecurityPresignRetainsCurrentDenyAndTenantBoundary(t *testing.T) {
	f := newLiteralKeySecurityFixture(t, false)
	key := "revoke/literal%2Ffile.txt"
	f.put(t, "default", key, []byte("signed secret"), "text/plain")
	signed := literalKeySecurityPresign(t, f, key, "get")
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		response, body := req(t, method, signed, nil, map[string]string{"X-Aero-Tenant": "foreign"})
		if response.StatusCode != http.StatusForbidden {
			t.Errorf("signed tenant conflict %s status=%d body=%q", method, response.StatusCode, body)
		}
	}
	putWorkbenchACL(t, f.web, "Bearer operator", key, access.ResourceObject, access.EffectDeny, "object:read")
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		response, body := req(t, method, signed, nil, map[string]string{"If-None-Match": "*"})
		if response.StatusCode != http.StatusForbidden {
			t.Errorf("signed later Deny %s status=%d body=%q", method, response.StatusCode, body)
		}
	}
}

func TestLiteralKeySecurityPresignedPutWritesOnlySignedLogicalKey(t *testing.T) {
	f := newLiteralKeySecurityFixture(t, false)
	for _, key := range []string{"put/path.txt", "put/literal%2Ffile.txt", "put/中文 %20+.txt"} {
		t.Run(key, func(t *testing.T) {
			neighbour := strings.ReplaceAll(key, "/", "%2F")
			f.put(t, "default", neighbour, []byte("neighbour unchanged"), "text/plain")
			signed := literalKeySecurityPresign(t, f, key, "put")
			response, body := req(t, http.MethodPut, signed, []byte("signed upload"), map[string]string{"Content-Type": "text/plain"})
			var object objectDTO
			if err := json.Unmarshal(body, &object); err != nil || response.StatusCode != http.StatusCreated || object.Key != key {
				t.Fatalf("signed PUT key=%q status=%d body=%q err=%v", key, response.StatusCode, body, err)
			}
			assertLiteralKeySecurityBody(t, f, key, "signed upload")
			assertLiteralKeySecurityBody(t, f, neighbour, "neighbour unchanged")
			parsed, err := url.Parse(signed)
			if err != nil {
				t.Fatal(err)
			}
			parsed.Path, parsed.RawPath = "/v1/files/unsigned-target", ""
			response, body = req(t, http.MethodPut, parsed.String(), []byte("must not write"), nil)
			if response.StatusCode != http.StatusForbidden {
				t.Fatalf("tampered PUT status=%d body=%q", response.StatusCode, body)
			}
		})
	}
}

func assertLiteralKeySecurityBody(t *testing.T, f *literalKeySecurityFixture, key, want string) {
	t.Helper()
	response, body := req(t, http.MethodGet, literalKeySecurityURL(f.web.URL, key, "content"), nil,
		map[string]string{"Authorization": "Bearer alice"})
	if response.StatusCode != http.StatusOK || string(body) != want {
		t.Fatalf("read key=%q status=%d body=%q want=%q", key, response.StatusCode, body, want)
	}
}
