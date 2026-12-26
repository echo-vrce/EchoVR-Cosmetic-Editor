package data

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Taking designs from the website.
//
// The studio on the web hands a finished design over as one JSON document,
// either straight to the running app over the loopback address below or as an
// .echocosmetic file. Nothing is changed when one arrives: the app shows it and
// asks which cosmetic it should replace.

const (
	// WebDesignAddr is where the app listens. The website knows this address.
	WebDesignAddr = "127.0.0.1:47615"
	// WebDesignExt is the file the website saves for the app.
	WebDesignExt = ".echocosmetic"
	// StudioURL is the website itself.
	StudioURL = "https://echo-vrce.github.io/EchoVR-Cosmetic-Editor/"

	maxWebDesign = 64 << 20
)

// webDesignOrigins are the pages allowed to hand over designs, besides a copy of
// the website served from this computer.
var webDesignOrigins = map[string]bool{"https://echo-vrce.github.io": true}

// WebDesign is a design made on the website.
type WebDesign struct {
	Format      string      `json:"format"`
	Version     int         `json:"version"`
	Category    string      `json:"category"` // the app's own name for the kind, e.g. "Tags"
	Name        string      `json:"name"`
	PNG         []byte      `json:"png"`
	GIF         []byte      `json:"gif"`
	FPS         int         `json:"fps"`
	Primary     []float64   `json:"primary"`
	Secondary   []float64   `json:"secondary"`
	Colors      [][]float64 `json:"colors"`
	Rate        float64     `json:"rate"`
	Text        string      `json:"text"`
	Description string      `json:"description"`

	// Picture and Frames are the decoded PNG and GIF.
	Picture image.Image   `json:"-"`
	Frames  []image.Image `json:"-"`
}

// ParseWebDesign reads and checks a design. The errors are meant to be read by
// the person who made it.
func ParseWebDesign(b []byte) (*WebDesign, error) {
	d := &WebDesign{}
	if err := json.Unmarshal(b, d); err != nil || d.Format != "echocosmetic" {
		return nil, errors.New("this is not a design from the website")
	}
	if d.Version != 1 {
		return nil, errors.New("this design was made for a newer version of the app: update the app first")
	}
	d.Name = cleanText(d.Name, 63)
	d.Description = cleanText(d.Description, 63)

	colour := func(c []float64) error {
		if len(c) != 3 {
			return errors.New("a colour in this design is not whole")
		}
		for i, v := range c {
			if math.IsNaN(v) || math.IsInf(v, 0) {
				return errors.New("a colour in this design is not a number")
			}
			c[i] = math.Min(1, math.Max(0, v))
		}
		return nil
	}

	switch d.Category {
	case "Tags", "Banners", "Emblems", "Decals", "Medals", "Pips", "Patterns":
		cfg, err := png.DecodeConfig(bytes.NewReader(d.PNG))
		if err != nil {
			return nil, errors.New("the picture in this design cannot be read")
		}
		if cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 {
			return nil, fmt.Errorf("the picture is %dx%d; the most is 4096x4096", cfg.Width, cfg.Height)
		}
		if d.Picture, err = png.Decode(bytes.NewReader(d.PNG)); err != nil {
			return nil, errors.New("the picture in this design cannot be read")
		}
	case "Emotes":
		var err error
		if d.Frames, err = GifFrames(bytes.NewReader(d.GIF)); err != nil {
			return nil, fmt.Errorf("the animation in this design cannot be read: %w", err)
		}
		if d.FPS < 1 || d.FPS > 60 {
			d.FPS = 15 // what every emote in the game runs at
		}
	case "Tints":
		for _, c := range [][]float64{d.Primary, d.Secondary} {
			if err := colour(c); err != nil {
				return nil, err
			}
		}
	case "Emissives":
		if len(d.Colors) < 1 || len(d.Colors) > 3 {
			return nil, errors.New("an emissive has one to three colours")
		}
		for _, c := range d.Colors {
			if err := colour(c); err != nil {
				return nil, err
			}
		}
		if math.IsNaN(d.Rate) || d.Rate < 0 || d.Rate > 100000 {
			d.Rate = 0
		}
	case "Titles":
		if d.Text = cleanText(d.Text, 63); d.Text == "" {
			return nil, errors.New("this title has no text")
		}
	default:
		return nil, fmt.Errorf("the app cannot use a design of the kind %q", cleanText(d.Category, 32))
	}
	return d, nil
}

// cleanText drops control characters and cuts s to at most n bytes, on a whole
// character. The game's own texts are 64 bytes with a zero at the end.
func cleanText(s string, n int) string {
	s = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f || r == utf8.RuneError {
			return -1
		}
		return r
	}, s))
	for len(s) > n {
		_, size := utf8.DecodeLastRuneInString(s)
		s = s[:len(s)-size]
	}
	return s
}

// SetFixedText writes a text into one of the game's fixed-size fields and
// clears what was there before.
func SetFixedText(dst *[64]byte, s string) {
	*dst = [64]byte{}
	copy(dst[:63], s)
}

// WebDesignServer takes designs from the website while the app is open.
type WebDesignServer struct {
	// Version is reported to the website.
	Version string
	// OnDesign gets each design. It must return quickly; an error is shown to
	// the person on the website.
	OnDesign func(*WebDesign) error
	// OnOpen is called when a second copy of the app was started.
	OnOpen func()
	// OnError is called when a file passed on by another copy of the app cannot
	// be used. The website shows such errors itself.
	OnError func(error)

	mu sync.Mutex // one design at a time
}

// Listen starts the server. It fails if another copy of the app has the address.
func (s *WebDesignServer) Listen() (io.Closer, error) {
	l, err := net.Listen("tcp4", WebDesignAddr)
	if err != nil {
		return nil, err
	}
	srv := &http.Server{Handler: s, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 60 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16 << 10}
	go srv.Serve(l)
	return srv, nil
}

func webDesignOriginAllowed(origin string) bool {
	if webDesignOrigins[origin] {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "http" {
		return false
	}
	h := u.Hostname()
	return h == "localhost" || h == "127.0.0.1"
}

// ServeHTTP answers GET /hello, POST /design and POST /open.
//
// Any page a browser has open can reach this address, so a request is only
// served to the website's own origin. A browser always names the origin of such
// a request, so one without it comes from a program on this computer, which is
// how a second copy of the app passes its file on. The Host check keeps out a
// site that has pointed its own name at 127.0.0.1.
func (s *WebDesignServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Vary", "Origin")
	if r.Host != WebDesignAddr && r.Host != "localhost"+WebDesignAddr[strings.IndexByte(WebDesignAddr, ':'):] {
		http.Error(w, "wrong host", http.StatusForbidden)
		return
	}
	origin := r.Header.Get("Origin")
	site := r.Header.Get("Sec-Fetch-Site")
	if origin != "" && !webDesignOriginAllowed(origin) || origin == "" && site != "" && site != "none" {
		http.Error(w, "this page may not talk to the app", http.StatusForbidden)
		return
	}
	if origin != "" {
		h.Set("Access-Control-Allow-Origin", origin)
	}
	if r.Method == http.MethodOptions {
		h.Set("Access-Control-Allow-Methods", "GET, POST")
		h.Set("Access-Control-Allow-Headers", "Content-Type")
		h.Set("Access-Control-Allow-Private-Network", "true")
		h.Set("Access-Control-Max-Age", "600")
		w.WriteHeader(http.StatusNoContent)
		return
	}

	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/hello":
		h.Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"app": "EchoVR Cosmetics Editor", "version": s.Version})
	case r.Method == http.MethodPost && r.URL.Path == "/open":
		if s.OnOpen != nil {
			s.OnOpen()
		}
		w.WriteHeader(http.StatusNoContent)
	case r.Method == http.MethodPost && r.URL.Path == "/design":
		// Asking for JSON makes a browser ask first (the OPTIONS above) before
		// it sends anything from another page.
		if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
			http.Error(w, "send the design as JSON", http.StatusUnsupportedMediaType)
			return
		}
		if !s.mu.TryLock() {
			http.Error(w, "The app is still busy with the last design. Try again in a moment.", http.StatusServiceUnavailable)
			return
		}
		defer s.mu.Unlock()
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWebDesign))
		if err != nil {
			http.Error(w, "The design is too big for the app.", http.StatusRequestEntityTooLarge)
			return
		}
		d, err := ParseWebDesign(body)
		if err == nil {
			err = s.OnDesign(d)
		}
		if err != nil {
			if origin == "" && s.OnError != nil {
				s.OnError(err)
			}
			http.Error(w, "The app did not take the design: "+err.Error(), http.StatusUnprocessableEntity)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		http.NotFound(w, r)
	}
}

// PassToRunningApp hands a design file to a copy of the app that is already
// open, or just brings it to the front when body is nil. ok is false when no
// other copy is running.
func PassToRunningApp(body []byte) (ok bool, err error) {
	c := &http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{Proxy: nil}}
	base := "http://" + WebDesignAddr
	r, err := c.Get(base + "/hello")
	if err != nil {
		return false, nil
	}
	var who struct{ App string }
	json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&who)
	r.Body.Close()
	if who.App != "EchoVR Cosmetics Editor" {
		return false, nil
	}
	c.Timeout = 60 * time.Second
	path := "/open"
	if body != nil {
		path = "/design"
	}
	r, err = c.Post(base+path, "application/json", bytes.NewReader(body))
	if err != nil {
		return true, err
	}
	defer r.Body.Close()
	if r.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(r.Body, 1024))
		return true, errors.New(strings.TrimSpace(string(msg)))
	}
	return true, nil
}

// ApplyWebValues writes what a design holds besides pictures into the cosmetic
// it replaces: a tint's or emissive's colours, a title's words and, if asked,
// the name shown in the game's menu.
func ApplyWebValues(e *CosmeticEntry, d *WebDesign, useName bool) {
	floats := func(colors ...[]float64) []byte {
		var b []byte
		for _, c := range colors {
			for _, v := range c {
				b = binary.LittleEndian.AppendUint32(b, math.Float32bits(float32(v)))
			}
		}
		return b
	}
	switch d.Category {
	case "Tints":
		e.CEntryExtData = floats(d.Primary, d.Secondary)
	case "Emissives":
		e.CEntryExtData = floats(d.Colors...)
		e.CEntry.EmissiveUnk1 = 0
		e.CEntry.EmissiveUnk2 = float32(d.Rate) // the speed: 1000 is once a second
		e.CEntry.TextureSymbol = -1             // colours only, no scrolling picture
	case "Titles":
		SetFixedText(&e.CEntry.TitleString, d.Text)
		SetFixedText(&e.CEntry.DisplayNameString, d.Text) // the game's own always match
		if d.Description != "" {
			SetFixedText(&e.CEntry.DescriptionString, d.Description)
		}
	}
	switch d.Category {
	case "Tints", "Emissives":
		n := int64(len(e.CEntryExtData) / 12)
		e.CEntry.ExtDataParamCount, e.CEntry.ExtDataParamCount2 = n, n
		e.CEntry.OtherEntrySize = int64(len(e.CEntryExtData))
	}
	if useName && d.Category != "Titles" && d.Name != "" {
		SetFixedText(&e.CEntry.DisplayNameString, d.Name)
	}
}
