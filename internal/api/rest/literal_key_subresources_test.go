package rest

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/aero-vault/aero-vault/internal/service"
)

func TestLiteralKeySubresourceIdentity(t *testing.T) {
	svc, _, base := literalKeyRouter(t, true)
	key := "属性/%2F/+ key "
	wire := literalKeyWire(key)
	literalKeySeed(t, svc, key, "literal")
	literalKeySeed(t, svc, wire, "encoded-neighbor")
	for _, objectKey := range []string{key, wire} {
		if err := svc.SetTags(literalKeyContext(), "default", "default", objectKey, map[string]string{"before": objectKey}); err != nil {
			t.Fatal(err)
		}
		if err := svc.PutMetadata(literalKeyContext(), "default", "default", objectKey, map[string]string{"before": objectKey}); err != nil {
			t.Fatal(err)
		}
	}
	for _, suffix := range []string{"%2Ftags", "/%6Detadata"} {
		response, body := req(t, http.MethodPut, base+"/files/"+wire+suffix, []byte(`{"after":"literal"}`), nil)
		if response.StatusCode != http.StatusOK {
			t.Fatalf("PUT %s status=%d body=%s", suffix, response.StatusCode, body)
		}
	}
	object, err := svc.Stat(literalKeyContext(), "default", "default", key)
	if err != nil || object.Tags["after"] != "literal" || object.Metadata["after"] != "literal" {
		t.Fatalf("literal tags/metadata not updated: object=%+v error=%v", object, err)
	}
	neighbor, err := svc.Stat(literalKeyContext(), "default", "default", wire)
	if err != nil || neighbor.Tags["before"] != wire || neighbor.Metadata["before"] != wire {
		t.Fatalf("neighbor tags/metadata changed: object=%+v error=%v", neighbor, err)
	}
	for _, suffix := range []string{"/tags", "/metadata"} {
		response, body := req(t, http.MethodGet, base+"/files/"+wire+suffix, nil, nil)
		if response.StatusCode != http.StatusOK || !json.Valid(body) {
			t.Errorf("GET %s status=%d body=%s", suffix, response.StatusCode, body)
		}
		response, body = req(t, http.MethodDelete, base+"/files/"+wire+suffix, nil, nil)
		if response.StatusCode != http.StatusOK && response.StatusCode != http.StatusNoContent {
			t.Errorf("DELETE %s status=%d body=%s", suffix, response.StatusCode, body)
		}
	}
}

func TestLiteralKeyACLAndVersionIdentity(t *testing.T) {
	svc, _, base := literalKeyRouter(t, false)
	if err := svc.SetBucketVersioning(literalKeyContext(), "default", "default", true); err != nil {
		t.Fatal(err)
	}
	key := "版本/%2F/+ object"
	wire := literalKeyWire(key)
	literalKeySeed(t, svc, key, "old")
	literalKeySeed(t, svc, key, "current")
	literalKeySeed(t, svc, wire, "neighbor")
	response, body := req(t, http.MethodPut, base+"/files/"+wire+"/acl", []byte(`{"acl":"public-read"}`), nil)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("PUT ACL status=%d body=%s", response.StatusCode, body)
	}
	acl, err := svc.GetObjectACL(literalKeyContext(), "default", "default", key)
	if err != nil || acl != service.ACLPublicRead {
		t.Fatalf("literal ACL=%q error=%v", acl, err)
	}
	acl, err = svc.GetObjectACL(literalKeyContext(), "default", "default", wire)
	if err != nil || acl != service.ACLPrivate {
		t.Fatalf("neighbor ACL=%q error=%v", acl, err)
	}
	response, body = req(t, http.MethodGet, base+"/files/"+wire+"/versions", nil, nil)
	var versions struct {
		Versions []versionDTO `json:"versions"`
	}
	if err := json.Unmarshal(body, &versions); err != nil || response.StatusCode != http.StatusOK || len(versions.Versions) != 2 {
		t.Fatalf("versions status=%d count=%d error=%v body=%s", response.StatusCode, len(versions.Versions), err, body)
	}
}
