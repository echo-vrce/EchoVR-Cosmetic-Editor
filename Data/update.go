package data

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

// Updates come from the releases GitHub builds.

const (
	RepoURL     = "https://github.com/echo-vrce/EchoVR-Cosmetic-Editor"
	releasesAPI = "https://api.github.com/repos/echo-vrce/EchoVR-Cosmetic-Editor/releases/latest"
)

// Update is a newer release of the app.
type Update struct {
	Version string
	Notes   string
	Page    string // the release on GitHub
	URL     string // the file for this platform
	Name    string
	Size    int64
	SHA256  string // hex
}

type githubRelease struct {
	Tag    string `json:"tag_name"`
	Body   string `json:"body"`
	Page   string `json:"html_url"`
	Assets []struct {
		Name   string `json:"name"`
		URL    string `json:"browser_download_url"`
		Size   int64  `json:"size"`
		Digest string `json:"digest"`
	} `json:"assets"`
}

// parseVersion reads "8.2.0" or "v8.2.0".
func parseVersion(s string) (v [3]int, ok bool) {
	parts := strings.Split(strings.TrimPrefix(strings.TrimSpace(s), "v"), ".")
	if len(parts) != 3 {
		return v, false
	}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return v, false
		}
		v[i] = n
	}
	return v, true
}

// NewerVersion reports whether a is a later version than b.
func NewerVersion(a, b string) bool {
	x, ok1 := parseVersion(a)
	y, ok2 := parseVersion(b)
	if !ok1 || !ok2 {
		return false
	}
	for i := range x {
		if x[i] != y[i] {
			return x[i] > y[i]
		}
	}
	return false
}

// CheckForUpdate asks GitHub for the latest release. It returns nil when the
// app is up to date.
func CheckForUpdate(ctx context.Context, current string) (*Update, error) {
	ext := ".exe"
	if IsAndroid() {
		ext = ".apk"
	}
	return checkForUpdate(ctx, releasesAPI, current, ext)
}

func checkForUpdate(ctx context.Context, api, current, ext string) (*Update, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, api, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "EchoVR-Cosmetics-Editor")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("could not reach GitHub: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, nil // nothing has been released yet
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GitHub answered %s", resp.Status)
	}
	var rel githubRelease
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&rel); err != nil {
		return nil, fmt.Errorf("could not read GitHub's answer: %w", err)
	}
	if !NewerVersion(rel.Tag, current) {
		return nil, nil
	}
	u := &Update{Version: strings.TrimPrefix(rel.Tag, "v"), Notes: rel.Body, Page: rel.Page}
	for _, a := range rel.Assets {
		if strings.HasSuffix(strings.ToLower(a.Name), ext) {
			u.Name, u.URL, u.Size = a.Name, a.URL, a.Size
			u.SHA256 = strings.TrimPrefix(a.Digest, "sha256:")
			return u, nil
		}
	}
	// The files of a new release are still being built.
	return nil, nil
}

// Download fetches the update into path, reporting how much is done (0..1). The
// file is only left there if it is exactly the one GitHub describes.
func (u *Update) Download(ctx context.Context, path string, progress func(float64)) (err error) {
	link, err := url.Parse(u.URL)
	if err != nil || link.Scheme != "https" || link.Host != "github.com" {
		return errors.New("the update is not on GitHub")
	}
	return u.download(ctx, path, progress)
}

func (u *Update) download(ctx context.Context, path string, progress func(float64)) (err error) {
	if len(u.SHA256) != 64 || u.Size <= 0 {
		return errors.New("GitHub gave no checksum for the update")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.URL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "EchoVR-Cosmetics-Editor")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fmt.Errorf("the download failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("the download failed: %s", resp.Status)
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer func() {
		if cerr := f.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			os.Remove(path)
		}
	}()
	sum := sha256.New()
	done, buf := int64(0), make([]byte, 256<<10)
	src := io.LimitReader(resp.Body, u.Size+1)
	for {
		n, rerr := src.Read(buf)
		if n > 0 {
			if _, err := f.Write(buf[:n]); err != nil {
				return err
			}
			sum.Write(buf[:n])
			done += int64(n)
			if progress != nil {
				progress(min(1, float64(done)/float64(u.Size)))
			}
		}
		if rerr == io.EOF {
			break
		}
		if rerr != nil {
			return fmt.Errorf("the download stopped: %w", rerr)
		}
	}
	if done != u.Size || !strings.EqualFold(hex.EncodeToString(sum.Sum(nil)), u.SHA256) {
		return errors.New("the download is damaged; try again")
	}
	return nil
}

// ReplaceExecutable puts the program at newPath in place of the one at exe. A
// running program cannot be overwritten on Windows but it can be renamed, so
// the old one steps aside as exe.old, which RemoveOldExecutable deletes on the
// next start.
func ReplaceExecutable(exe, newPath string) error {
	old := exe + ".old"
	os.Remove(old)
	if err := os.Rename(exe, old); err != nil {
		return err
	}
	if err := os.Rename(newPath, exe); err != nil {
		if back := os.Rename(old, exe); back != nil {
			return fmt.Errorf("%w; the app is now called %s", err, old)
		}
		return err
	}
	return nil
}

// RemoveOldExecutable clears away what ReplaceExecutable left behind.
func RemoveOldExecutable(exe string) { os.Remove(exe + ".old") }
