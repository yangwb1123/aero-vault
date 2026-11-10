package rest

import (
	"bytes"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/aero-vault/aero-vault/internal/repository"
)

func TestLiteralKeySecurityDeleteDoesNotDeleteEscapedNeighbour(t *testing.T) {
	for _, route := range []string{"object", "admin legacy", "admin bucket"} {
		t.Run(route, func(t *testing.T) {
			f := newLiteralKeySecurityFixture(t, false)
			key, neighbour := "delete/target.txt", "delete%2Ftarget.txt"
			f.put(t, "default", key, []byte("delete target"), "text/plain")
			f.put(t, "default", neighbour, []byte("keep neighbour"), "text/plain")
			endpoint := literalKeySecurityURL(f.web.URL, key, "")
			authorization := "Bearer alice"
			if strings.HasPrefix(route, "admin") {
				endpoint = f.web.URL + "/v1/admin/files/default/"
				if route == "admin bucket" {
					endpoint += "default/"
				}
				endpoint += url.PathEscape(key)
				authorization = "Bearer operator"
			}
			response, body := req(t, http.MethodDelete, endpoint, nil, map[string]string{"Authorization": authorization})
			if response.StatusCode != http.StatusNoContent {
				t.Fatalf("delete route=%s status=%d body=%q", route, response.StatusCode, body)
			}
			object, err := f.repo.GetObject(t.Context(), "default", "default", key)
			if !errors.Is(err, repository.ErrNotFound) && (err != nil || object.DeletedAt == nil) {
				t.Fatalf("logical target was not deleted: object=%+v err=%v", object, err)
			}
			assertLiteralKeySecurityBody(t, f, neighbour, "keep neighbour")
		})
	}
}

func TestLiteralKeySecurityInvalidDecodedPrefixDoesNotDeleteNeighbour(t *testing.T) {
	f := newLiteralKeySecurityFixture(t, false)
	f.put(t, "default", "protected.txt", []byte("keep protected"), "text/plain")
	for _, wire := range []string{"%2Fprotected.txt", "%2e%2e%2Fprotected.txt"} {
		response, body := req(t, http.MethodDelete, f.web.URL+"/v1/files/"+wire, nil,
			map[string]string{"Authorization": "Bearer alice"})
		if response.StatusCode != http.StatusBadRequest {
			t.Errorf("invalid key accepted wire=%s status=%d body=%q", wire, response.StatusCode, body)
		}
	}
	assertLiteralKeySecurityBody(t, f, "protected.txt", "keep protected")
}

func TestLiteralKeySecurityThumbnailCacheSeparatesEqualETagKeys(t *testing.T) {
	f := newLiteralKeySecurityFixture(t, true)
	keys := []string{"cache/photo.png", "cache%2Fphoto.png"}
	a := f.put(t, "default", keys[0], pngBytes(t, 64, 64), "image/png")
	b := f.put(t, "default", keys[1], pngBytesAlt(t, 64, 64), "image/png")
	if a.ETag != b.ETag || a.ETag != forcedThumbnailETag {
		t.Fatalf("fixture needs equal source ETags: %q %q", a.ETag, b.ETag)
	}
	first, a1 := literalKeySecurityThumbnail(t, f, keys[0], "")
	second, b1 := literalKeySecurityThumbnail(t, f, keys[1], first.Header.Get("ETag"))
	_, a2 := literalKeySecurityThumbnail(t, f, keys[0], "")
	_, b2 := literalKeySecurityThumbnail(t, f, keys[1], "")
	if bytes.Equal(a1, b1) || !bytes.Equal(a1, a2) || !bytes.Equal(b1, b2) {
		t.Fatal("distinct logical keys shared thumbnail bytes or cache entries changed")
	}
	if first.Header.Get("ETag") == "" || first.Header.Get("ETag") == second.Header.Get("ETag") {
		t.Fatalf("distinct keys reused derived validator: %q %q", first.Header.Get("ETag"), second.Header.Get("ETag"))
	}
	if got := f.reads.gets.Load(); got != 2 {
		t.Fatalf("storage opens=%d, want one generation-bound miss per logical key", got)
	}
}

func literalKeySecurityThumbnail(t *testing.T, f *literalKeySecurityFixture, key, validator string) (*http.Response, []byte) {
	t.Helper()
	endpoint := literalKeySecurityURL(f.web.URL, key, "thumbnail") + "&w=32&h=32"
	response, body := req(t, http.MethodGet, endpoint, nil, map[string]string{
		"Authorization": "Bearer alice", "If-None-Match": validator,
	})
	if response.StatusCode != http.StatusOK || response.Header.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("thumbnail key=%q status=%d body=%q", key, response.StatusCode, body)
	}
	return response, body
}
