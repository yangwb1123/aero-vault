package rest

import (
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	"github.com/aero-vault/aero-vault/internal/service"
)

func newContentMutationTest(t *testing.T) (*service.FileService, string) {
	t.Helper()
	svc, _, base := literalKeyRouter(t, true)
	// Versioned storage can represent a parent key alongside keys beneath it.
	if err := svc.SetBucketVersioning(literalKeyContext(), "default", "default", true); err != nil {
		t.Fatal(err)
	}
	return svc, base
}

func assertContentMutationBody(t *testing.T, svc *service.FileService, key, want string) {
	t.Helper()
	if got := literalKeyBody(t, svc, key); got != want {
		t.Fatalf("object %q body=%q want=%q", key, got, want)
	}
}

func TestObjectContentMutationUsesLiteralSuffix(t *testing.T) {
	svc, base := newContentMutationTest(t)
	parent := "资料/%2F/+ object "
	literalKeySeed(t, svc, parent, "parent")
	for _, suffix := range []string{"tags", "acl", "metadata"} {
		t.Run(suffix, func(t *testing.T) {
			key := parent + "/" + suffix
			wire := literalKeyWire(key)
			literalKeySeed(t, svc, wire, "encoded neighbor")
			path := base + "/file-content/" + wire
			res, body := req(t, http.MethodPut, path, []byte("literal bytes"), nil)
			var object objectDTO
			if err := json.Unmarshal(body, &object); res.StatusCode != http.StatusCreated || err != nil || object.Key != key {
				t.Fatalf("PUT %q status=%d body=%q error=%v", key, res.StatusCode, body, err)
			}
			assertContentMutationBody(t, svc, key, "literal bytes")
			res, body = req(t, http.MethodDelete, path, nil, nil)
			if res.StatusCode != http.StatusNoContent {
				t.Fatalf("DELETE %q status=%d body=%q", key, res.StatusCode, body)
			}
			if _, err := svc.Stat(literalKeyContext(), "default", "default", key); !errors.Is(err, service.ErrNotFound) {
				t.Fatalf("literal key %q should be deleted: %v", key, err)
			}
			assertContentMutationBody(t, svc, parent, "parent")
			assertContentMutationBody(t, svc, wire, "encoded neighbor")
		})
	}
}

func TestObjectContentMutationHardDeleteUsesLiteralKey(t *testing.T) {
	svc, base := newContentMutationTest(t)
	parent, key := "purge", "purge/metadata"
	literalKeySeed(t, svc, parent, "parent")
	literalKeySeed(t, svc, key, "first version")
	literalKeySeed(t, svc, key, "second version")
	res, body := req(t, http.MethodDelete, base+"/file-content/"+key+"?hard=1", nil, nil)
	if res.StatusCode != http.StatusNoContent {
		t.Fatalf("hard DELETE %q status=%d body=%q", key, res.StatusCode, body)
	}
	versions, err := svc.ListVersions(literalKeyContext(), "default", "default", key)
	if err != nil || len(versions) != 0 {
		t.Fatalf("expected no literal versions after hard delete, got %+v error=%v", versions, err)
	}
	assertContentMutationBody(t, svc, parent, "parent")
}

func TestObjectContentMutationPreservesLegacySubresources(t *testing.T) {
	svc, base := newContentMutationTest(t)
	parent := "legacy"
	literalKeySeed(t, svc, parent, "parent")
	for _, suffix := range []string{"tags", "acl", "metadata"} {
		literalKeySeed(t, svc, parent+"/"+suffix, suffix)
	}
	path := base + "/files/" + parent
	for suffix, patch := range map[string]string{
		"tags": `{"label":"parent"}`, "metadata": `{"label":"parent"}`, "acl": `{"acl":"public-read"}`,
	} {
		res, body := req(t, http.MethodPut, path+"/"+suffix+"?representation=content", []byte(patch), nil)
		if res.StatusCode != http.StatusOK {
			t.Fatalf("legacy PUT %s status=%d body=%q", suffix, res.StatusCode, body)
		}
	}
	object, err := svc.Stat(literalKeyContext(), "default", "default", parent)
	if err != nil || object.Tags["label"] != "parent" || object.Metadata["label"] != "parent" {
		t.Fatalf("parent tags/metadata missing after legacy PUT: object=%+v error=%v", object, err)
	}
	acl, err := svc.GetObjectACL(literalKeyContext(), "default", "default", parent)
	if err != nil || acl != service.ACLPublicRead {
		t.Fatalf("parent ACL after legacy PUT: acl=%q error=%v", acl, err)
	}
	for suffix, want := range map[string]int{"tags": http.StatusNoContent, "metadata": http.StatusOK} {
		res, body := req(t, http.MethodDelete, path+"/"+suffix+"?representation=content", nil, nil)
		if res.StatusCode != want {
			t.Fatalf("legacy DELETE %s status=%d want=%d body=%q", suffix, res.StatusCode, want, body)
		}
	}
	object, err = svc.Stat(literalKeyContext(), "default", "default", parent)
	if err != nil || object.Tags["label"] != "" || object.Metadata["label"] != "" {
		t.Fatalf("legacy DELETE did not clear parent tags/metadata: object=%+v error=%v", object, err)
	}
	for _, suffix := range []string{"tags", "acl", "metadata"} {
		assertContentMutationBody(t, svc, parent+"/"+suffix, suffix)
	}
}

func TestObjectContentMutationPreconditionsUseLiteralKey(t *testing.T) {
	svc, base := newContentMutationTest(t)
	key := "preconditions/tags"
	literalKeySeed(t, svc, "preconditions", "parent")
	literalKeySeed(t, svc, key, "literal")
	parent, err := svc.Stat(literalKeyContext(), "default", "default", "preconditions")
	if err != nil || parent.ETag == "" {
		t.Fatalf("parent ETag=%q error=%v", parent.ETag, err)
	}
	literal, err := svc.Stat(literalKeyContext(), "default", "default", key)
	if err != nil || literal.ETag == "" || literal.ETag == parent.ETag {
		t.Fatalf("literal ETag=%q parent ETag=%q error=%v", literal.ETag, parent.ETag, err)
	}
	path := base + "/file-content/" + key
	for _, headers := range []map[string]string{
		{"If-Match": `"` + parent.ETag + `"`},
		{"If-None-Match": "*"},
	} {
		res, body := req(t, http.MethodPut, path, []byte("replacement"), headers)
		if res.StatusCode != http.StatusPreconditionFailed {
			t.Errorf("PUT headers=%v status=%d body=%q", headers, res.StatusCode, body)
		}
	}
	assertContentMutationBody(t, svc, key, "literal")
	res, body := req(t, http.MethodPut, path, []byte("replacement"), map[string]string{"If-Match": `"` + literal.ETag + `"`})
	if res.StatusCode != http.StatusCreated {
		t.Fatalf("matching literal ETag: status=%d body=%q", res.StatusCode, body)
	}
	assertContentMutationBody(t, svc, key, "replacement")
	assertContentMutationBody(t, svc, "preconditions", "parent")
}

func TestObjectContentMutationRechecksFullKeyPolicy(t *testing.T) {
	svc, base := newContentMutationTest(t)
	key := "restricted/metadata"
	literalKeySeed(t, svc, "restricted", "parent")
	path := base + "/file-content/" + key
	headers := map[string]string{"Idempotency-Key": "restricted-write"}
	res, body := req(t, http.MethodPut, path, []byte("original"), headers)
	if res.StatusCode != http.StatusCreated {
		t.Fatalf("initial PUT status=%d body=%q", res.StatusCode, body)
	}
	policy := `{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:PutObject","s3:DeleteObject"],"Resource":"arn:aws:s3:::default/*"},{"Effect":"Deny","Action":["s3:PutObject","s3:DeleteObject"],"Resource":"arn:aws:s3:::default/restricted/metadata"}]}`
	if err := svc.SetBucketPolicy(literalKeyContext(), "default", "default", policy); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, method string
		body         []byte
		headers      map[string]string
	}{
		{"replay PUT", http.MethodPut, []byte("original"), headers},
		{"fresh PUT", http.MethodPut, []byte("replacement"), nil},
		{"fresh DELETE", http.MethodDelete, nil, nil},
	} {
		res, body := req(t, tc.method, path, tc.body, tc.headers)
		if res.StatusCode != http.StatusForbidden || res.Header.Get("Idempotency-Replayed") != "" {
			t.Errorf("%s status=%d headers=%v body=%q", tc.name, res.StatusCode, res.Header, body)
		}
	}
	assertContentMutationBody(t, svc, key, "original")
	assertContentMutationBody(t, svc, "restricted", "parent")
}

func TestObjectContentMutationReplayUsesDistinctRoute(t *testing.T) {
	svc, base := newContentMutationTest(t)
	parent := "replay/%2F/+ 资料"
	key := parent + "/tags"
	literalKeySeed(t, svc, parent, "parent")
	path := base + "/files/" + literalKeyWire(key)
	contentPath := base + "/file-content/" + literalKeyWire(key)
	for _, mutation := range []struct {
		method string
		body   []byte
		status int
	}{
		{http.MethodPut, []byte(`{"label":"body"}`), http.StatusCreated},
		{http.MethodDelete, nil, http.StatusNoContent},
	} {
		t.Run(mutation.method, func(t *testing.T) {
			headers := map[string]string{"Idempotency-Key": "content-" + mutation.method}
			res, body := req(t, mutation.method, contentPath, mutation.body, headers)
			if res.StatusCode != mutation.status || res.Header.Get("Idempotency-Replayed") != "" {
				t.Fatalf("first status=%d headers=%v body=%q", res.StatusCode, res.Header, body)
			}
			replay, replayBody := req(t, mutation.method, contentPath, mutation.body, headers)
			if replay.StatusCode != res.StatusCode || replay.Header.Get("Idempotency-Replayed") != "true" || string(replayBody) != string(body) {
				t.Fatalf("retry status=%d headers=%v body=%q", replay.StatusCode, replay.Header, replayBody)
			}
			conflict, conflictBody := req(t, mutation.method, path, mutation.body, headers)
			if conflict.StatusCode != http.StatusConflict || conflict.Header.Get("Idempotency-Replayed") != "" {
				t.Fatalf("variant status=%d headers=%v body=%q", conflict.StatusCode, conflict.Header, conflictBody)
			}
		})
	}
	versions, err := svc.ListVersions(literalKeyContext(), "default", "default", key)
	if err != nil || len(versions) != 1 || versions[0].DeletedAt == nil {
		t.Fatalf("expected one soft-deleted literal version, got %+v error=%v", versions, err)
	}
	object, err := svc.Stat(literalKeyContext(), "default", "default", parent)
	if err != nil || len(object.Tags) != 0 {
		t.Fatalf("replay variant changed parent tags: object=%+v error=%v", object, err)
	}
}
