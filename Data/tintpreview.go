package data

import (
	"encoding/binary"
	"image"
	"image/color"
	"math"
	"runtime"
	"sync"
)

// The tint preview, worked out the way the game does it.
//
// This follows Echo VR's own code rather than an approximation of it. Tags,
// banners, pips and emblems are drawn by the shader gui_color_mask_ps
// (af4585c85063965b), which treats a texture as three stencils:
//
//	out = saturate(tex.r*RED + tex.g*GREEN + tex.b*BLUE)   (rgb and alpha)
//
// The texture is sRGB, so the card decodes it to linear light first. The tint
// colours are decoded the same way before they are uploaded, and the result is
// encoded back to sRGB when it is written. Two things follow that a plain
// "red is one colour, blue is the other" recolour misses:
//
//   - The texture's own alpha is never read. What is opaque is decided by the
//     colours: black is see-through, and half-bright colours are half
//     see-through as well as darker.
//   - What a third colour turns into depends on which of the three slots the
//     cosmetic fills. On a tag nothing is put in the green slot, so green
//     disappears; on a banner green is the secondary colour.
//
// Tags and banners also use their texture's red channel a second time, as the
// mask of a pattern layer in the secondary colour that lies underneath.

// Tint is a tint item's two colours as the database stores them (sRGB, 0..1).
type Tint struct {
	Primary   [3]float64 // floats 0..2 of the tint's data
	Secondary [3]float64 // floats 3..5
}

// TintOf reads a tint item's colours. ok is false if the entry holds none.
func TintOf(e CosmeticEntry) (t Tint, ok bool) {
	if len(e.CEntryExtData) < 24 {
		return t, false
	}
	f := func(i int) float64 {
		v := float64(math.Float32frombits(binary.LittleEndian.Uint32(e.CEntryExtData[i*4:])))
		return math.Min(1, math.Max(0, v)) // also turns a NaN into something drawable
	}
	for i := 0; i < 3; i++ {
		t.Primary[i], t.Secondary[i] = f(i), f(i+3)
	}
	return t, true
}

// slot is what the game puts in one of the shader's three colour slots.
type slot int

const (
	slotEmpty slot = iota // colour and alpha zero: this channel vanishes
	slotPrimary
	slotSecondary
	slotWhite
)

// tintLayout says how one kind of cosmetic is drawn.
type tintLayout struct {
	red, green, blue slot
	// under: the secondary colour is drawn below, masked by the red channel.
	under bool
	// cloth: painted on the suit by customization_ps instead, which mixes the
	// stored values and has no transparency.
	cloth bool
}

// tintLayouts is keyed by the editor's category names. The slots are the
// arguments the game passes when it fills in each element.
var tintLayouts = map[string]tintLayout{
	"Tags":     {slotEmpty, slotEmpty, slotPrimary, true, false},
	"Banners":  {slotEmpty, slotSecondary, slotPrimary, true, false},
	"Pips":     {slotPrimary, slotEmpty, slotSecondary, false, false},
	"Emblems":  {slotWhite, slotEmpty, slotPrimary, false, false},
	"Decals":   {slotWhite, slotEmpty, slotPrimary, false, false},
	"Patterns": {slotSecondary, slotEmpty, slotPrimary, false, true},
}

// CanTint reports whether the game tints this category's texture.
func CanTint(category string) bool {
	_, ok := tintLayouts[category]
	return ok
}

func srgbDecode(v float64) float64 {
	if v <= 0.04045 {
		return v / 12.92
	}
	return math.Pow((v+0.055)/1.055, 2.4)
}

// ApplyTint returns src as the game shows it for a cosmetic of the given
// category worn with t. A category the game does not tint is returned as is.
func ApplyTint(src image.Image, category string, t Tint) image.Image {
	lay, ok := tintLayouts[category]
	if src == nil || !ok {
		return src
	}

	colour := func(s slot) (c [4]float64) {
		var from [3]float64
		switch s {
		case slotEmpty:
			return
		case slotPrimary:
			from = t.Primary
		case slotSecondary:
			from = t.Secondary
		case slotWhite:
			from = [3]float64{1, 1, 1}
		}
		for i, v := range from {
			if !lay.cloth {
				v = srgbDecode(v)
			}
			c[i] = v
		}
		c[3] = 1
		return
	}
	red, green, blue := colour(lay.red), colour(lay.green), colour(lay.blue)
	under := colour(slotSecondary)

	b := src.Bounds()
	dst := image.NewNRGBA(b)
	at := texelReader(src)

	row := func(y int) {
		for x := b.Min.X; x < b.Max.X; x++ {
			px := at(x, y)
			var r, g, bl float64
			if lay.cloth {
				r, g, bl = float64(px.R)/255, float64(px.G)/255, float64(px.B)/255
			} else {
				r, g, bl = srgbToLinearLUT[px.R], srgbToLinearLUT[px.G], srgbToLinearLUT[px.B]
			}

			var out [4]float64
			for i := range out {
				out[i] = math.Min(1, r*red[i]+g*green[i]+bl*blue[i])
			}
			if lay.cloth {
				out[3] = 1
			} else if lay.under {
				// The masked layer over the pattern layer, ordinary blending.
				below := r * (1 - out[3])
				a := out[3] + below
				if a > 0 {
					for i := 0; i < 3; i++ {
						out[i] = (out[i]*out[3] + under[i]*below) / a
					}
				}
				out[3] = a
			}

			o := dst.PixOffset(x, y)
			for i := 0; i < 3; i++ {
				v := out[i]
				if !lay.cloth {
					v = linearToSRGB(v)
				}
				dst.Pix[o+i] = to8(v)
			}
			dst.Pix[o+3] = to8(out[3])
		}
	}

	workers := runtime.NumCPU()
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func(w int) {
			defer wg.Done()
			for y := b.Min.Y + w; y < b.Max.Y; y += workers {
				row(y)
			}
		}(w)
	}
	wg.Wait()
	return dst
}

// texelReader returns the stored colour of a texel. The game never looks at a
// texture's alpha here, so colour hidden behind it has to survive: a
// premultiplied read would scale it away.
func texelReader(src image.Image) func(x, y int) color.NRGBA {
	switch im := src.(type) {
	case *image.NRGBA:
		return im.NRGBAAt
	case *image.Paletted:
		pal := make([]color.NRGBA, len(im.Palette))
		for i, c := range im.Palette {
			pal[i] = color.NRGBAModel.Convert(c).(color.NRGBA)
		}
		return func(x, y int) color.NRGBA {
			if i := int(im.ColorIndexAt(x, y)); i < len(pal) {
				return pal[i]
			}
			return color.NRGBA{}
		}
	}
	return func(x, y int) color.NRGBA {
		return color.NRGBAModel.Convert(src.At(x, y)).(color.NRGBA)
	}
}
