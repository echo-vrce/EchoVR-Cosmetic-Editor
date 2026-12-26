package data

import (
	"image"
	"image/color"
	"testing"
)

var testTint = Tint{Primary: [3]float64{0.8, 0.2, 0}, Secondary: [3]float64{0, 0.4, 1}}

func tintOne(t *testing.T, category string, in color.NRGBA) color.NRGBA {
	t.Helper()
	im := image.NewNRGBA(image.Rect(0, 0, 1, 1))
	im.SetNRGBA(0, 0, in)
	return ApplyTint(im, category, testTint).(*image.NRGBA).NRGBAAt(0, 0)
}

func near(a, b color.NRGBA) bool {
	d := func(x, y uint8) bool { return int(x)-int(y) <= 1 && int(y)-int(x) <= 1 }
	return d(a.R, b.R) && d(a.G, b.G) && d(a.B, b.B) && d(a.A, b.A)
}

func TestApplyTintMatchesTheGame(t *testing.T) {
	var (
		red    = color.NRGBA{255, 0, 0, 255}
		green  = color.NRGBA{0, 255, 0, 255}
		blue   = color.NRGBA{0, 0, 255, 255}
		yellow = color.NRGBA{255, 255, 0, 255}
		white  = color.NRGBA{255, 255, 255, 255}

		pri  = color.NRGBA{204, 51, 0, 255}
		sec  = color.NRGBA{0, 102, 255, 255}
		both = color.NRGBA{204, 112, 255, 255} // added in linear light
		none = color.NRGBA{}
	)
	for _, c := range []struct {
		category string
		in, want color.NRGBA
	}{
		{"Tags", red, sec}, {"Tags", blue, pri}, {"Tags", green, none}, {"Tags", yellow, sec},
		{"Tags", white, pri}, // the blue layer covers the red one
		{"Banners", red, sec}, {"Banners", blue, pri}, {"Banners", green, sec}, {"Banners", white, both},
		{"Pips", red, pri}, {"Pips", blue, sec}, {"Pips", green, none}, {"Pips", white, both},
		{"Emblems", red, white}, {"Emblems", blue, pri}, {"Emblems", green, none},
		{"Decals", red, white}, {"Decals", blue, pri},
		{"Patterns", red, sec}, {"Patterns", blue, pri}, {"Patterns", green, color.NRGBA{0, 0, 0, 255}},
		{"Medals", yellow, yellow}, // never tinted
	} {
		if got := tintOne(t, c.category, c.in); !near(got, c.want) {
			t.Errorf("%s %v: got %v, want %v", c.category, c.in, got, c.want)
		}
	}
}

func TestApplyTintHalfBrightIsDarkerAndSeeThrough(t *testing.T) {
	// 188 is half in linear light, so half the light and half the cover.
	got := tintOne(t, "Pips", color.NRGBA{188, 0, 0, 255})
	if want := (color.NRGBA{149, 36, 0, 128}); !near(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

func TestApplyTintIgnoresTextureAlpha(t *testing.T) {
	if got := tintOne(t, "Tags", color.NRGBA{0, 0, 255, 0}); got.A != 255 {
		t.Errorf("a blue texel with no alpha must still be drawn, got %v", got)
	}
}
