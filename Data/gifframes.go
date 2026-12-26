package data

import (
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/gif"
	"io"
)

// Most a GIF may hold before the editor refuses it. A small file can unpack to
// far more pixels than there is memory for.
const (
	maxGifFrames = 600
	maxGifPixels = 400 << 20
)

// GifFrames reads a GIF as the whole pictures a viewer shows. Most GIFs only
// store what changed since the frame before, so their frames cannot be used one
// by one.
func GifFrames(r io.ReadSeeker) ([]image.Image, error) {
	cfg, err := gif.DecodeConfig(r)
	if err != nil {
		return nil, err
	}
	if cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 {
		return nil, fmt.Errorf("the GIF is %dx%d; the most is 4096x4096", cfg.Width, cfg.Height)
	}
	if _, err := r.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	g, err := gif.DecodeAll(r)
	if err != nil {
		return nil, err
	}
	if n := len(g.Image); n > maxGifFrames || n*cfg.Width*cfg.Height > maxGifPixels {
		return nil, fmt.Errorf("the GIF is too big: %d frames of %dx%d", n, cfg.Width, cfg.Height)
	}
	canvas := image.NewNRGBA(image.Rect(0, 0, cfg.Width, cfg.Height))
	frames := make([]image.Image, 0, len(g.Image))
	for i, f := range g.Image {
		var before *image.NRGBA
		disposal := byte(0)
		if i < len(g.Disposal) {
			disposal = g.Disposal[i]
		}
		if disposal == gif.DisposalPrevious {
			before = cloneNRGBA(canvas)
		}
		draw.Draw(canvas, f.Bounds(), f, f.Bounds().Min, draw.Over)
		frames = append(frames, cloneNRGBA(canvas))
		switch disposal {
		case gif.DisposalBackground:
			draw.Draw(canvas, f.Bounds(), image.NewUniform(color.Transparent), image.Point{}, draw.Src)
		case gif.DisposalPrevious:
			canvas = before
		}
	}
	return frames, nil
}

func cloneNRGBA(m *image.NRGBA) *image.NRGBA {
	c := *m
	c.Pix = append([]byte(nil), m.Pix...)
	return &c
}
