package rest

import (
	"context"
	"errors"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/aero-vault/aero-vault/internal/service"
)

func TestLiteralKeyPathParsesExactlyOnce(t *testing.T) {
	cases := []struct{ name, path, raw, wildcard, want string }{
		{"plain", "/files/plain", "", "plain", "plain"},
		{"raw-plus", "/files/one+two", "", "one+two", "one+two"},
		{"escaped-plus", "/files/one+two", "/files/one%2Btwo", "one%2Btwo", "one+two"},
		{"space", "/files/one two ", "", "one two ", "one two "},
		{"slash", "/files/a/b", "/files/a%2Fb", "a%2Fb", "a/b"},
		{"literal-slash-escape", "/files/a%2Fb", "/files/a%252Fb", "a%252Fb", "a%2Fb"},
		{"nested-literal", "/files/a%252Fb", "/files/a%25252Fb", "a%25252Fb", "a%252Fb"},
		{"decoded-percent", "/files/a%2Fb", "", "a%2Fb", "a%2Fb"},
		{"decoded-route-path", "/v1/files/a%2Fb", "/v1/files/a%252Fb", "a%2Fb", "a%2Fb"},
		{"literal-invalid-escape", "/files/100%ZZ", "/files/100%25ZZ", "100%ZZ", "100%ZZ"},
		{"raw-invalid-looking-literal", "/files/100%ZZ", "/files/100%25ZZ", "100%25ZZ", "100%ZZ"},
		{"unicode-and-suffix", "/files/资料/metadata", "/files/%E8%B5%84%E6%96%99%2Fmetadata", "%E8%B5%84%E6%96%99%2Fmetadata", "资料/metadata"},
		{"empty-domain-key", "/files/", "", "", ""},
		{"leading-slash", "/files//secret", "/files/%2Fsecret", "%2Fsecret", "/secret"},
		{"decoded-leading-slash", "/files//secret", "", "/secret", "/secret"},
		{"traversal-for-service", "/files/../secret", "/files/%2E%2E/secret", "%2E%2E/secret", "../secret"},
		{"literal-traversal-escape", "/files/%2E%2E/secret", "/files/%252E%252E/secret", "%252E%252E/secret", "%2E%2E/secret"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "/", nil)
			r.URL = &url.URL{Path: tc.path, RawPath: tc.raw}
			route := chi.NewRouteContext()
			route.RoutePath = tc.path
			route.URLParams.Add("*", tc.wildcard)
			r = r.WithContext(context.WithValue(r.Context(), chi.RouteCtxKey, route))
			got, err := keyFromPath(r)
			if err != nil || got != tc.want {
				t.Fatalf("key=%q error=%v; want=%q", got, err, tc.want)
			}
			if r.URL.Path != tc.path || r.URL.RawPath != tc.raw || chi.URLParam(r, "*") != tc.wildcard {
				t.Fatal("parser mutated the transport identity")
			}
		})
	}
}

func TestLiteralKeyPathRejectsIncoherentTransport(t *testing.T) {
	cases := []struct{ path, raw, wildcard string }{
		{"/files/a", "/files/%ZZ", "%ZZ"},
		{"/files/a", "/files/b", "a"},
		{"/files/a", "/files/a", "b"},
		{"/files/a", "", "b"},
	}
	for _, tc := range cases {
		r := httptest.NewRequest("GET", "/", nil)
		r.URL = &url.URL{Path: tc.path, RawPath: tc.raw}
		route := chi.NewRouteContext()
		route.URLParams.Add("*", tc.wildcard)
		r = r.WithContext(context.WithValue(r.Context(), chi.RouteCtxKey, route))
		if _, err := keyFromPath(r); !errors.Is(err, service.ErrInvalidArgs) {
			t.Errorf("path=%q raw=%q wildcard=%q error=%v", tc.path, tc.raw, tc.wildcard, err)
		}
	}
}
