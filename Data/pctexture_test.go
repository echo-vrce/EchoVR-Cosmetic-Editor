package data

import (
	"encoding/binary"
	"image"
	"image/color"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	texture "github.com/EchoTools/cosmetic-editor/Texture"
)

// A replacement keeps the original's size, mips and colour space, and the game
// reads back the colours that were put in.
func TestStagePCTexture(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("texconv only runs on Windows")
	}
	settings, err := filepath.Abs("../Settings")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(settings, "ms_texconv.exe")); err != nil {
		t.Skip("no texconv")
	}
	old := settingsDir
	dir := t.TempDir()
	b, _ := os.ReadFile(filepath.Join(settings, "ms_texconv.exe"))
	os.WriteFile(filepath.Join(dir, "ms_texconv.exe"), b, 0755)
	SetSettingsDir(dir)
	defer SetSettingsDir(old)
	state := &AppState{}
	state.Settings.Mode = "PCVR"

	p := PlatformPC
	for _, c := range []struct {
		name string
		orig uint32
		want uint32
	}{{"aaaaaaaaaaaaaaaa", 78, dxgiBC7sRGB}, {"bbbbbbbbbbbbbbbb", 77, dxgiBC7}, {"cccccccccccccccc", 0, dxgiBC7sRGB}} {
		if c.orig != 0 {
			d := &texture.Descriptor{Dimension: 1, Width: 64, Height: 32, MipLevels: 7, ArraySize: 1, Format: c.orig, FlagA: 1, ResidentWidth: 64, ResidentHeight: 32, ResidentMips: 7}
			meta := filepath.Join(state.StagingDir(), p.TextureMetaTypeHash())
			os.MkdirAll(meta, 0755)
			os.WriteFile(filepath.Join(meta, c.name), d.Bytes(), 0644)
		}
		img := image.NewNRGBA(image.Rect(0, 0, 64, 32))
		for i := 0; i < 64*32; i++ {
			img.SetNRGBA(i%64, i/64, color.NRGBA{100, 180, 30, 255})
		}
		if err := StagePCTexture(state, c.name, "", img); err != nil {
			t.Fatal(c.name, err)
		}
		src := diskSource(state.StagingDir())
		d, err := LoadTextureHeader(p, src, c.name)
		if err != nil {
			t.Fatal(err)
		}
		dds, _ := src(p.TextureGPUTypeHash(), c.name)
		if d.Format != c.want || d.Width != 64 || d.Height != 32 || d.ResidentMips != 7 || int(d.ResidentSize) != len(dds) || len(dds) != 148+d.ExpectedTexelSize() {
			t.Errorf("%s: header %+v, DDS %d bytes", c.name, d, len(dds))
		}
		if f := binary.LittleEndian.Uint32(dds[128:]); f != c.want {
			t.Errorf("%s: the DDS says format %d, want %d", c.name, f, c.want)
		}
		if err := CacheTexturePNG(state, c.name); err != nil {
			t.Fatal(err)
		}
		got, err := loadImageFile(filepath.Join(state.Settings.TextureCachePath, c.name+".png"))
		if err != nil {
			t.Fatal(err)
		}
		r, g, b, _ := got.At(20, 10).RGBA()
		for i, v := range []int{int(r>>8) - 100, int(g>>8) - 180, int(b>>8) - 30} {
			if v < -3 || v > 3 {
				t.Errorf("%s: channel %d is off by %d", c.name, i, v)
			}
		}
	}
}
