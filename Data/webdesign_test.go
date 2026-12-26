package data

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/color/palette"
	"image/gif"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func pngBytes(t *testing.T, w, h int) string {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for i := range img.Pix {
		img.Pix[i] = byte(i)
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(b.Bytes())
}

func designJSON(t *testing.T, over map[string]any) []byte {
	t.Helper()
	m := map[string]any{"format": "echocosmetic", "version": 1, "name": "Test"}
	for k, v := range over {
		m[k] = v
	}
	b, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestParseWebDesign(t *testing.T) {
	d, err := ParseWebDesign(designJSON(t, map[string]any{"category": "Tags", "png": pngBytes(t, 8, 4), "name": "A\x00\nB" + strings.Repeat("é", 60)}))
	if err != nil || d.Picture.Bounds().Dx() != 8 {
		t.Fatalf("tag: %v", err)
	}
	if len(d.Name) > 63 || !strings.HasPrefix(d.Name, "ABé") || strings.ContainsRune(d.Name, '\uFFFD') {
		t.Errorf("name = %q", d.Name)
	}
	if d, err = ParseWebDesign(designJSON(t, map[string]any{"category": "Tints", "primary": []float64{-1, .5, 7}, "secondary": []float64{0, 0, 1}})); err != nil || d.Primary[0] != 0 || d.Primary[2] != 1 {
		t.Errorf("tint: %+v, %v", d, err)
	}
	for name, b := range map[string][]byte{
		"not json":      []byte("hello"),
		"other json":    []byte(`{"format":"x"}`),
		"newer":         designJSON(t, map[string]any{"version": 2, "category": "Titles", "text": "x"}),
		"model":         designJSON(t, map[string]any{"category": "Chassis"}),
		"bad picture":   designJSON(t, map[string]any{"category": "Tags", "png": "AAAA"}),
		"no picture":    designJSON(t, map[string]any{"category": "Tags"}),
		"bad gif":       designJSON(t, map[string]any{"category": "Emotes", "gif": "AAAA"}),
		"short colour":  designJSON(t, map[string]any{"category": "Tints", "primary": []float64{1}, "secondary": []float64{0, 0, 1}}),
		"many colours":  designJSON(t, map[string]any{"category": "Emissives", "colors": [][]float64{{0, 0, 0}, {0, 0, 0}, {0, 0, 0}, {0, 0, 0}}}),
		"empty title":   designJSON(t, map[string]any{"category": "Titles", "text": " \n"}),
		"too big a tag": designJSON(t, map[string]any{"category": "Tags", "png": pngBytes(t, 4097, 1)}),
	} {
		if _, err := ParseWebDesign(b); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
}

func TestGifFramesAreWhole(t *testing.T) {
	// The second frame only stores one changed pixel, as GIF makers do.
	pal := color.Palette(palette.Plan9)
	red, blue := color.RGBA{0xff, 0, 0, 0xff}, color.RGBA{0, 0, 0xff, 0xff}
	a := image.NewPaletted(image.Rect(0, 0, 4, 4), pal)
	for i := range a.Pix {
		a.Pix[i] = uint8(pal.Index(red))
	}
	b := image.NewPaletted(image.Rect(1, 1, 2, 2), pal)
	b.Set(1, 1, blue)
	var buf bytes.Buffer
	if err := gif.EncodeAll(&buf, &gif.GIF{Image: []*image.Paletted{a, b}, Delay: []int{5, 5}}); err != nil {
		t.Fatal(err)
	}
	f, err := GifFrames(bytes.NewReader(buf.Bytes()))
	if err != nil || len(f) != 2 {
		t.Fatal(len(f), err)
	}
	if f[1].Bounds().Dx() != 4 || f[1].At(0, 0) != (color.NRGBA{0xff, 0, 0, 0xff}) || f[1].At(1, 1) != (color.NRGBA{0, 0, 0xff, 0xff}) || f[0].At(1, 1) != (color.NRGBA{0xff, 0, 0, 0xff}) {
		t.Errorf("second frame = %v %v", f[1].At(0, 0), f[1].At(1, 1))
	}
}

func TestWebDesignServerAccess(t *testing.T) {
	got := 0
	s := &WebDesignServer{Version: "1.2.3", OnDesign: func(*WebDesign) error { got++; return nil }}
	title := string(designJSON(t, map[string]any{"category": "Titles", "text": "Hi"}))
	call := func(method, path, body string, h map[string]string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "http://"+WebDesignAddr+path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		for k, v := range h {
			if k == "Host" {
				r.Host = v
			} else {
				r.Header.Set(k, v)
			}
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		return w
	}
	site := map[string]string{"Origin": "https://echo-vrce.github.io"}
	if w := call("GET", "/hello", "", site); w.Code != 200 || !strings.Contains(w.Body.String(), "1.2.3") || w.Header().Get("Access-Control-Allow-Origin") != site["Origin"] {
		t.Errorf("hello: %d %s", w.Code, w.Body)
	}
	if w := call("OPTIONS", "/design", "", site); w.Code != 204 || w.Header().Get("Access-Control-Allow-Private-Network") != "true" {
		t.Errorf("preflight: %d %v", w.Code, w.Header())
	}
	if w := call("POST", "/design", title, site); w.Code != 204 || got != 1 {
		t.Errorf("design: %d %s", w.Code, w.Body)
	}
	if w := call("POST", "/design", "{}", site); w.Code != 422 {
		t.Errorf("bad design: %d", w.Code)
	}
	for name, h := range map[string]map[string]string{
		"another site":    {"Origin": "https://evil.example"},
		"look-alike":      {"Origin": "https://echo-vrce.github.io.evil.example"},
		"plain http site": {"Origin": "http://echo-vrce.github.io"},
		"sandboxed page":  {"Origin": "null"},
		"rebound name":    {"Host": "evil.example:47615"},
		"hidden origin":   {"Sec-Fetch-Site": "cross-site"},
		"form in site":    {"Origin": "https://echo-vrce.github.io", "Content-Type": "text/plain"},
	} {
		if w := call("POST", "/design", title, h); w.Code < 400 {
			t.Errorf("%s was let in: %d", name, w.Code)
		}
	}
	if got != 1 {
		t.Errorf("%d designs came through, want 1", got)
	}
	s.OnDesign = func(*WebDesign) error { return errors.New("no room") }
	if w := call("POST", "/design", title, nil); w.Code != 422 || !strings.Contains(w.Body.String(), "no room") {
		t.Errorf("refused design: %d %s", w.Code, w.Body)
	}
	if w := call("DELETE", "/design", "", site); w.Code != http.StatusNotFound {
		t.Errorf("DELETE: %d", w.Code)
	}
}

func TestApplyWebValues(t *testing.T) {
	e := CosmeticEntry{}
	e.CEntry.TextureSymbol = 5
	SetFixedText(&e.CEntry.DisplayNameString, strings.Repeat("x", 70))
	ApplyWebValues(&e, &WebDesign{Category: "Tints", Name: "New", Primary: []float64{1, 0, 0}, Secondary: []float64{0, 0, 1}}, true)
	tint, ok := TintOf(e)
	if !ok || tint.Primary != [3]float64{1, 0, 0} || tint.Secondary != [3]float64{0, 0, 1} || e.CEntry.ExtDataParamCount != 2 || e.CEntry.OtherEntrySize != 24 || e.CEntry.TextureSymbol != 5 {
		t.Errorf("tint = %+v, entry = %+v", tint, e.CEntry)
	}
	if s := string(bytes.TrimRight(e.CEntry.DisplayNameString[:], "\x00")); s != "New" {
		t.Errorf("name = %q", s)
	}
	ApplyWebValues(&e, &WebDesign{Category: "Emissives", Colors: [][]float64{{1, 1, 1}}, Rate: 200}, false)
	if len(e.CEntryExtData) != 12 || e.CEntry.EmissiveUnk2 != 200 || e.CEntry.TextureSymbol != -1 || e.CEntry.ExtDataParamCount != 1 {
		t.Errorf("emissive = %+v", e.CEntry)
	}
	ApplyWebValues(&e, &WebDesign{Category: "Titles", Text: "Boss"}, false)
	if string(e.CEntry.TitleString[:5]) != "Boss\x00" || e.CEntry.DisplayNameString != e.CEntry.TitleString {
		t.Error("title and its menu name differ")
	}
}
