package rest

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/aero-vault/aero-vault/internal/service"
)

// decodedObjectPath verifies RawPath before any object lookup or replay. Path
// is already decoded by net/http; RawPath, when present, must name that Path.
func decodedObjectPath(r *http.Request) (string, error) {
	if r.URL.RawPath != "" {
		decoded, err := url.PathUnescape(r.URL.RawPath)
		if err != nil || decoded != r.URL.Path {
			return "", fmt.Errorf("%w: inconsistent object URL path", service.ErrInvalidArgs)
		}
	}
	return r.URL.Path, nil
}

// keyFromPath accepts either chi's escaped wildcard or an already decoded
// RoutePath wildcard. It decodes only the former, preserving literal percent
// sequences and plus signs. Key validity remains FileService's responsibility.
func keyFromPath(r *http.Request) (string, error) {
	return objectKeyFromRoute(r, chi.URLParam(r, "*"))
}

func objectKeyFromRoute(r *http.Request, wildcard string) (string, error) {
	path, err := decodedObjectPath(r)
	if err != nil {
		return "", err
	}
	if strings.HasSuffix(path, "/"+wildcard) {
		return wildcard, nil
	}
	if r.URL.RawPath == "" || !strings.HasSuffix(r.URL.RawPath, "/"+wildcard) {
		return "", fmt.Errorf("%w: inconsistent object route path", service.ErrInvalidArgs)
	}
	key, err := url.PathUnescape(wildcard)
	if err != nil || !strings.HasSuffix(path, "/"+key) {
		return "", fmt.Errorf("%w: invalid object route escape", service.ErrInvalidArgs)
	}
	return key, nil
}

func keyWithoutSuffix(r *http.Request, suffix string) (string, error) {
	key, err := keyFromPath(r)
	if err != nil {
		return "", err
	}
	return strings.TrimSuffix(key, suffix), nil
}
