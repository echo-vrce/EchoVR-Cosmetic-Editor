package main

import (
	"image"
	"image/color"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"fyne.io/fyne/v2/test"
	"fyne.io/fyne/v2/widget"

	data "github.com/EchoTools/cosmetic-editor/Data"
)

func TestDesignArgument(t *testing.T) {
	for _, c := range []struct {
		args []string
		file string
		ok   bool
	}{
		{nil, "", false},
		{[]string{"-x"}, "", false},
		{[]string{"echocosmetics://open"}, "", true},
		{[]string{`C:\a b\Cool.echocosmetic`}, `C:\a b\Cool.echocosmetic`, true},
	} {
		if f, ok := designArgument(c.args); f != c.file || ok != c.ok {
			t.Errorf("%v = %q %v", c.args, f, ok)
		}
	}
}

// TestDesignsReplaceTheirKind puts one design of every kind in place and checks
// that only the chosen cosmetic changed and that its editor opened.
func TestDesignsReplaceTheirKind(t *testing.T) {
	startUI(t, "PCVR")
	stageDir := t.TempDir()
	data.SetSettingsDir(stageDir)
	t.Cleanup(func() { data.SetSettingsDir("") })
	installTexconv(stageDir)

	pic := image.NewNRGBA(image.Rect(0, 0, 32, 16))
	for i := range pic.Pix {
		pic.Pix[i] = 255
	}
	frame := func(c color.NRGBA) image.Image {
		m := image.NewNRGBA(image.Rect(0, 0, 16, 16))
		for i := 0; i < 256; i++ {
			m.SetNRGBA(i%16, i/16, c)
		}
		return m
	}
	designs := []*data.WebDesign{
		{Category: "Tints", Name: "Web tint", Primary: []float64{1, 0, 0}, Secondary: []float64{0, 1, 0}},
		{Category: "Emissives", Name: "Web light", Colors: [][]float64{{1, 0, 0}, {0, 0, 1}}, Rate: 120},
		{Category: "Titles", Name: "x", Text: "Web Title"},
	}
	if runtime.GOOS == "windows" { // the rest needs texconv
		for _, c := range []string{"Tags", "Banners", "Decals", "Medals", "Pips", "Patterns"} {
			designs = append(designs, &data.WebDesign{Category: c, Name: "Web " + c, Picture: pic})
		}
		designs = append(designs, &data.WebDesign{Category: "Emotes", Name: "Web emote", FPS: 24,
			Frames: []image.Image{frame(color.NRGBA{255, 0, 0, 255}), frame(color.NRGBA{0, 255, 0, 255}), frame(color.NRGBA{0, 0, 255, 255})}})
	}
	for _, d := range designs {
		t.Run(d.Category, func(t *testing.T) {
			targets := designTargets(d.Category)
			if len(targets) < 2 {
				t.Fatalf("%d targets", len(targets))
			}
			idx := -1
			for _, i := range targets {
				if e := state.CosmeticList.CosmeticEntries[i].CEntry; d.Picture == nil || e.TextureSymbol != 0 && e.TextureSymbol != -1 {
					idx = i
					break
				}
			}
			before := append([]data.CosmeticEntry(nil), state.CosmeticList.CosmeticEntries...)
			state.NeedsRepack = false
			if err := placeDesign(state, d, idx, true, d.Category == "Tints" && runtime.GOOS == "windows"); err != nil {
				t.Fatal(err)
			}
			if !state.NeedsRepack {
				t.Error("the app does not ask for a repack")
			}
			for i, e := range state.CosmeticList.CosmeticEntries {
				if (e.CEntry != before[i].CEntry) != (i == idx) {
					t.Errorf("entry %d changed = %v", i, i != idx)
				}
			}
			e := state.CosmeticList.CosmeticEntries[idx]
			want := d.Name
			if d.Category == "Titles" {
				want = d.Text
			}
			if itemName(idx) != want {
				t.Errorf("name = %q, want %q", itemName(idx), want)
			}
			staged := func(hex string) bool {
				_, err := os.Stat(filepath.Join(state.StagingDir(), data.PlatformPC.TextureGPUTypeHash(), hex))
				return err == nil
			}
			if d.Picture != nil && !staged(data.SymbolToHex(e.CEntry.TextureSymbol)) {
				t.Error("no picture was staged")
			}
			if d.Category == "Emotes" {
				if e.CEntry.EmoteFrameCount != 3 || len(e.CEntryExtData) != 24 || e.CEntry.EmoteUnk2 != 24 {
					t.Errorf("emote: %d frames, %d bytes, %d fps", e.CEntry.EmoteFrameCount, len(e.CEntryExtData), e.CEntry.EmoteUnk2)
				}
			}
			// The result has to survive being written and read back.
			if b, err := data.CosmeticListToBytes(state.CosmeticList); err != nil {
				t.Error(err)
			} else if l, err := data.BytesToCosmeticList(b); err != nil || len(l.CosmeticEntries) != len(before) {
				t.Errorf("read back: %v", err)
			}
			tab := tabOf(idx, d.Category)
			openCategory(tab)
			webDesignEditors[tab](state, idx)
			settle(t)
			if state.SelectedIndex != idx || state.NameEntry.Text != want {
				t.Errorf("the editor shows %q", state.NameEntry.Text)
			}
		})
	}
}

// TestDesignDialog walks through the dialog as a user does.
func TestDesignDialog(t *testing.T) {
	w := startUI(t, "PCVR")
	data.SetSettingsDir(t.TempDir())
	t.Cleanup(func() { data.SetSettingsDir("") })
	offerDesign(&data.WebDesign{Category: "Titles", Name: "x", Text: "Dialog Title"})
	top := w.Canvas().Overlays().Top()
	if top == nil {
		t.Fatal("no dialog")
	}
	buttons := map[string]*widget.Button{}
	findButtons(top, buttons)
	if buttons["Replace"] == nil || !buttons["Replace"].Disabled() {
		t.Fatal("Replace can be pressed before a cosmetic is picked")
	}
	findList(top).Select(3)
	idx := designTargets("Titles")[3]
	test.Tap(buttons["Replace"])
	deadline := time.Now().Add(10 * time.Second)
	for state.SelectedIndex != idx && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	time.Sleep(200 * time.Millisecond)
	if itemName(idx) != "Dialog Title" {
		t.Errorf("name = %q", itemName(idx))
	}
}
