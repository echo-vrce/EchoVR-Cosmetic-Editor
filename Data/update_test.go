package data

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestNewerVersion(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{{"v8.2.0", "8.1.9", true}, {"8.10.0", "8.9.0", true}, {"8.2.0", "8.2.0", false}, {"8.1.0", "8.2.0", false}, {"9.0.0-beta", "8.0.0", false}, {"", "8.0.0", false}} {
		if got := NewerVersion(c.a, c.b); got != c.want {
			t.Errorf("NewerVersion(%q, %q) = %v", c.a, c.b, got)
		}
	}
}

func TestUpdateFromRelease(t *testing.T) {
	body := []byte("the new program")
	sum := sha256.Sum256(body)
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/file" {
			w.Write(body)
			return
		}
		fmt.Fprintf(w, `{"tag_name":"v9.0.1","body":"notes","html_url":"p","assets":[{"name":"a.apk","browser_download_url":"x","size":1,"digest":"sha256:0"},{"name":"A.exe","browser_download_url":"%s/file","size":%d,"digest":"sha256:%s"}]}`, srv.URL, len(body), hex.EncodeToString(sum[:]))
	}))
	defer srv.Close()
	ctx := context.Background()
	if u, err := checkForUpdate(ctx, srv.URL, "9.0.1", ".exe"); u != nil || err != nil {
		t.Errorf("same version: %v %v", u, err)
	}
	u, err := checkForUpdate(ctx, srv.URL, "9.0.0", ".exe")
	if err != nil || u == nil || u.Name != "A.exe" || u.Version != "9.0.1" {
		t.Fatalf("update = %+v, %v", u, err)
	}
	dir := t.TempDir()
	exe, tmp := filepath.Join(dir, "app.exe"), filepath.Join(dir, "app.exe.new")
	if err := u.Download(ctx, tmp, nil); err == nil {
		t.Error("a file that is not on GitHub was downloaded")
	}
	if err := u.download(ctx, tmp, nil); err != nil {
		t.Fatal(err)
	}
	os.WriteFile(exe, []byte("old"), 0755)
	if err := ReplaceExecutable(exe, tmp); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(exe); string(b) != string(body) {
		t.Errorf("exe = %q", b)
	}
	RemoveOldExecutable(exe)
	if _, err := os.Stat(exe + ".old"); err == nil {
		t.Error("the old program is still there")
	}

	u.SHA256 = hex.EncodeToString(make([]byte, 32))
	if err := u.download(ctx, tmp, nil); err == nil {
		t.Error("a file with the wrong checksum was accepted")
	}
	if _, err := os.Stat(tmp); err == nil {
		t.Error("the damaged file was left behind")
	}
}
