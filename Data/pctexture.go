package data

import (
	"encoding/binary"
	"fmt"
	"image"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"

	texture "github.com/EchoTools/cosmetic-editor/Texture"
)

// Building PC texture replacements.
//
// A PC texture is a 256-byte header and a whole DDS file. The replacement keeps
// the size, the number of mips and the colour space of the texture it replaces,
// and its header says what the DDS really holds.
//
// Two things used to go wrong here. The header was copied from an extracted
// game folder, which the editor no longer makes, so a stand-in for a 128x128
// thumbnail was written whatever the texture was. And everything was written as
// BC7_UNORM, though the game's pictures are sRGB: every colour between dark and
// full came out too bright.

const (
	dxgiBC7     = 98
	dxgiBC7sRGB = 99
)

// dxgiIsSRGB reports whether a DXGI format holds sRGB colours.
func dxgiIsSRGB(f uint32) bool {
	switch f {
	case 29, 72, 75, 78, 91, 93, dxgiBC7sRGB:
		return true
	}
	return false
}

// fullMips is the length of a whole mip chain, down to one texel.
func fullMips(w, h int) int {
	n := 1
	for w > 1 || h > 1 {
		w, h, n = max(1, w/2), max(1, h/2), n+1
	}
	return n
}

// pcReplacementShape is what a replacement for orig has to look like. Without
// an original it is a new picture of the image's own size.
func pcReplacementShape(orig *texture.Descriptor, img image.Image) (*texture.Descriptor, error) {
	if orig == nil {
		// BC7 works in blocks of four texels.
		w, h := (img.Bounds().Dx()+3)&^3, (img.Bounds().Dy()+3)&^3
		m := uint32(fullMips(w, h))
		return &texture.Descriptor{Dimension: 1, Width: uint32(w), Height: uint32(h), MipLevels: m, ArraySize: 1,
			Format: dxgiBC7sRGB, FlagA: 1, ResidentWidth: uint32(w), ResidentHeight: uint32(h), ResidentMips: m}, nil
	}
	if orig.Quest {
		return nil, fmt.Errorf("not a PC texture header")
	}
	if orig.ArraySize > 1 {
		return nil, fmt.Errorf("texture is an array of %d layers; replacing arrays is not supported", orig.ArraySize)
	}
	d := *orig
	d.Payload = nil
	d.Format = dxgiBC7
	if dxgiIsSRGB(orig.Format) {
		d.Format = dxgiBC7sRGB
	}
	return &d, nil
}

// encodeDDS turns a picture into a BC7 DDS file in the shape of d.
func encodeDDS(d *texture.Descriptor, img image.Image) ([]byte, error) {
	texconv, err := FindTool(GetSettingsDir(), "ms_texconv.exe")
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp("", "evr-texture-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)

	w, h := int(d.ResidentWidth), int(d.ResidentHeight)
	srgb := d.Format == dxgiBC7sRGB
	if img.Bounds().Dx() != w || img.Bounds().Dy() != h {
		img = resizeWorking(toWorking(img, srgb), w, h).toNRGBA(srgb)
	}
	src := filepath.Join(dir, "in.png")
	f, err := os.Create(src)
	if err != nil {
		return nil, err
	}
	err = png.Encode(f, img)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return nil, err
	}

	args := []string{"-nologo", "-y", "-m", fmt.Sprint(max(1, d.ResidentMips)), "-o", dir}
	if srgb {
		// The picture is sRGB already: keep the values as they are.
		args = append(args, "-f", "BC7_UNORM_SRGB", "-srgb")
	} else {
		args = append(args, "-f", "BC7_UNORM")
	}
	cmd := exec.Command(texconv, append(args, src)...)
	cmd.SysProcAttr = HiddenProcAttr()
	if out, err := cmd.CombinedOutput(); err != nil {
		return nil, fmt.Errorf("texconv failed: %v: %s", err, out)
	}
	dds, err := os.ReadFile(filepath.Join(dir, "in.dds"))
	if err != nil {
		return nil, err
	}
	if len(dds) < 148 || string(dds[:4]) != "DDS " {
		return nil, fmt.Errorf("texconv wrote no usable DDS file")
	}
	return dds, nil
}

// StagePCTexture builds a replacement for the texture hexStr from img and
// writes it to the staging folder, ready for the next repack. templateHex names
// a texture to take the shape of when hexStr is not in the game yet.
func StagePCTexture(state *AppState, hexStr, templateHex string, img image.Image) error {
	safe, err := SafeHexFilename(hexStr)
	if err != nil {
		return err
	}
	p := PlatformPC
	// The game's own header first, so replacing twice is still sized against
	// the original.
	orig := lookupHeader(state, p, safe)
	if orig == nil && templateHex != "" {
		if tpl, err := SafeHexFilename(templateHex); err == nil {
			orig = lookupHeader(state, p, tpl)
		}
	}
	d, err := pcReplacementShape(orig, img)
	if err != nil {
		return err
	}
	dds, err := encodeDDS(d, img)
	if err != nil {
		return err
	}
	d.ResidentSize = uint32(len(dds))
	d.Pitch = binary.LittleEndian.Uint32(dds[20:])

	for _, part := range []struct {
		kind string
		b    []byte
	}{{p.TextureMetaTypeHash(), d.Bytes()}, {p.TextureGPUTypeHash(), dds}} {
		dir := filepath.Join(state.StagingDir(), part.kind)
		if err := os.MkdirAll(dir, 0755); err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dir, safe), part.b, 0644); err != nil {
			return err
		}
	}
	dropCachedPreview(state, safe)
	state.NeedsRepack = true
	return nil
}

// StageTexture replaces a texture on whichever platform is being edited.
func StageTexture(state *AppState, hexStr, templateHex string, img image.Image) (note string, err error) {
	if state.Platform() == PlatformQuest {
		rep, err := StageQuestTextureLike(state, hexStr, templateHex, img)
		if err == nil && rep.Streamed {
			note = "This texture streams its largest mips separately, so up close the game may still show the original's detail."
		}
		return note, err
	}
	return "", StagePCTexture(state, hexStr, templateHex, img)
}

// lookupHeader finds a texture's header in the game, else among the staged
// files. It returns nil if there is none.
func lookupHeader(state *AppState, p Platform, hexStr string) *texture.Descriptor {
	for _, src := range []textureSource{packageSource(state.Settings.EchoVRDataPath), diskSource(state.StagingDir())} {
		if d, err := LoadTextureHeader(p, src, hexStr); err == nil {
			return d
		}
	}
	return nil
}

// dropCachedPreview makes the next preview show the replacement.
func dropCachedPreview(state *AppState, hexStr string) {
	if state.Settings.TextureCachePath != "" {
		os.Remove(filepath.Join(state.Settings.TextureCachePath, hexStr+".png"))
	}
}
