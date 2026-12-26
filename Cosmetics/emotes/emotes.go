package emotes

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	data "github.com/EchoTools/cosmetic-editor/Data"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"fyne.io/fyne/v2"
	"fyne.io/fyne/v2/canvas"
	"fyne.io/fyne/v2/container"
	"fyne.io/fyne/v2/dialog"
	"fyne.io/fyne/v2/layout"
	"fyne.io/fyne/v2/widget"
)

// CEmote holds the editable fields for a emote cosmetic entry.
type CEmote struct {
	InternalName    string
	DisplayName     string
	Description     string
	Rarity          int64
	ThumbnailSymbol int64
	Framerate       uint32

	Unk1        uint32
	EmoteFrames []string
}

// ToCosmeticEntry converts a CEmote to a raw CosmeticEntry for serialization.
func (c *CEmote) ToCosmeticEntry() (data.CosmeticEntry, error) {
	foo := data.CosmeticEntry{}
	foo.CEntry = data.NewCDescriptor()

	foo.CEntry.CosmeticTypeSymbol = int64(data.ToSymbol("emote"))
	foo.CEntry.InternalNameSymbol = int64(data.ToSymbol(strings.TrimSpace(c.InternalName)))
	foo.CEntry.InternalNameSymbol2 = foo.CEntry.InternalNameSymbol

	copy(foo.CEntry.InternalNameString[:], []byte(c.InternalName))
	copy(foo.CEntry.DisplayNameString[:], []byte(c.DisplayName))
	copy(foo.CEntry.DescriptionString[:], []byte(c.Description))

	foo.CEntry.RaritySymbol = c.Rarity
	foo.CEntry.ThumbnailSymbol = c.ThumbnailSymbol
	foo.CEntry.TextureSymbol = -1 // Emotes don't use TextureSymbol

	foo.CEntry.ImageListingEntrySize = int64(len(c.EmoteFrames) * 8)
	foo.CEntry.EmoteFrameCount = int64(len(c.EmoteFrames))
	foo.CEntry.EmoteFrameCount2 = foo.CEntry.EmoteFrameCount
	foo.CEntry.EmoteUnk2 = c.Framerate
	foo.CEntry.EmoteUnk1 = c.Unk1
	foo.CEntry.UnknownSymbol9 = 8287024585674271749

	foo.CEntryExtData = make([]byte, len(c.EmoteFrames)*8)
	for i, frame := range c.EmoteFrames {
		binary.LittleEndian.PutUint64(foo.CEntryExtData[i*8:], uint64(data.HexToSymbol(frame)))
	}

	return foo, nil
}

// FromCosmeticEntry populates a CEmote from a raw CosmeticEntry.
func (c *CEmote) FromCosmeticEntry(d data.CosmeticEntry) error {
	c.InternalName = string(bytes.TrimRight(d.CEntry.InternalNameString[:], "\x00"))
	c.DisplayName = string(bytes.TrimRight(d.CEntry.DisplayNameString[:], "\x00"))
	c.Description = string(bytes.TrimRight(d.CEntry.DescriptionString[:], "\x00"))
	c.Rarity = d.CEntry.RaritySymbol
	c.ThumbnailSymbol = d.CEntry.ThumbnailSymbol
	c.Framerate = d.CEntry.EmoteUnk2
	c.Unk1 = d.CEntry.EmoteUnk1

	c.EmoteFrames = make([]string, len(d.CEntryExtData)/8)
	for i := 0; i < len(d.CEntryExtData); i += 8 {
		c.EmoteFrames[i/8] = data.SymbolToHex(int64(binary.LittleEndian.Uint64(d.CEntryExtData[i : i+8])))
	}
	return nil
}

var (
	emoteList   *widget.List
	searchEntry *widget.Entry

	// GIF State
	selectedGifPath          string
	currentEmoteFrames       []string
	currentEmoteInternalName string
	gifFrameLabel            *widget.Label
	emoteReqFrameLabel       *widget.Label
	replaceGifBtn            *widget.Button
	gifPreviewImage          *canvas.Image
	gifAnimCancel            context.CancelFunc
)

// SetupUI builds and returns the Fyne canvas object for the Emotes tab.
func SetupUI(state *data.AppState) fyne.CanvasObject {
	searchEntry = widget.NewEntry()
	searchEntry.PlaceHolder = "Search Emotes..."
	searchEntry.OnChanged = func(s string) {
		RefreshFilter(state, s)
	}

	emoteList = widget.NewList(
		func() int {
			return len(state.CategoryFiltered["Emotes"])
		},
		func() fyne.CanvasObject {
			return widget.NewLabel("Template")
		},
		func(id widget.ListItemID, item fyne.CanvasObject) {
			realIdx := state.CategoryFiltered["Emotes"][id]
			entry := state.CosmeticList.CosmeticEntries[realIdx]
			dName := string(bytes.TrimRight(entry.CEntry.DisplayNameString[:], "\x00"))
			item.(*widget.Label).SetText(dName)
		},
	)

	emoteList.OnSelected = func(id widget.ListItemID) {
		realIdx := state.CategoryFiltered["Emotes"][id]
		LoadToEditor(state, realIdx)
	}

	content := container.NewBorder(searchEntry, nil, nil, nil, emoteList)

	return content
}

func stopGifPreview() {
	if gifAnimCancel != nil {
		gifAnimCancel()
		gifAnimCancel = nil
	}
	if gifPreviewImage != nil {
		fyne.Do(func() {
			gifPreviewImage.Resource = nil
			gifPreviewImage.Image = nil
			gifPreviewImage.Refresh()
		})
	}
}

func startGifPreview(frames []image.Image) {
	stopGifPreview()
	if len(frames) == 0 {
		return
	}

	ctx, cancel := context.WithCancel(context.Background())
	gifAnimCancel = cancel

	var resources []fyne.Resource
	for i, img := range frames {
		var buf bytes.Buffer
		png.Encode(&buf, img)
		resources = append(resources, fyne.NewStaticResource(fmt.Sprintf("frame%d.png", i), buf.Bytes()))
	}

	go func() {
		ticker := time.NewTicker(66 * time.Millisecond) // ~15fps
		defer ticker.Stop()
		idx := 0
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				res := resources[idx%len(resources)]
				fyne.Do(func() {
					gifPreviewImage.Resource = res
					gifPreviewImage.Refresh()
				})
				idx++
			}
		}
	}()
}

// LoadToEditor populates the shared sidebar with the emote at the given CosmeticList index.
func LoadToEditor(state *data.AppState, realIdx int) {
	if realIdx < 0 || realIdx >= len(state.CosmeticList.CosmeticEntries) {
		return
	}
	state.SelectedIndex = realIdx
	state.SelectedCategory = "Emotes"

	t := CEmote{}
	if err := t.FromCosmeticEntry(state.CosmeticList.CosmeticEntries[realIdx]); err != nil {
		return
	}

	state.IsLoadingEntry = true
	state.NameEntry.SetText(t.DisplayName)
	state.DescEntry.SetText(t.Description)
	state.ThumbIdEntry.SetText(data.SymbolToHex(t.ThumbnailSymbol))
	state.RaritySelect.SetSelected(state.GetRarityName(t.Rarity))
	state.UpdateSidebarThumbnail(t.ThumbnailSymbol)
	state.UpdateMainTexture(0)

	fmt.Printf("[Emote] Loading '%s' with %d frames\n", t.DisplayName, len(t.EmoteFrames))

	currentEmoteFrames = t.EmoteFrames
	currentEmoteInternalName = t.InternalName
	selectedGifPath = ""

	// Resolve cache path
	cacheDir := state.Settings.TextureCachePath
	if cacheDir == "" {
		cacheDir = filepath.Join(data.GetSettingsDir(), "texture_cache")
	}
	fmt.Printf("[Emote] Using cache directory: %s\n", cacheDir)

	// Animation setup
	if state.CancelAnim != nil {
		state.CancelAnim()
	}
	ctx, cancel := context.WithCancel(context.Background())
	state.CancelAnim = cancel

	// Decode the frames in the background. Doing it inline froze the app for
	// every frame of the emote before anything was shown. The player below
	// skips frames that are not ready, so the animation fills in as they
	// arrive; switching away cancels the rest.
	frames := append([]string(nil), t.EmoteFrames...)
	data.Background(func() {
		for _, f := range frames {
			if ctx.Err() != nil {
				return
			}
			data.CacheTextureQuietly(state, f)
		}
	})

	go func(ctx context.Context) {
		ticker := time.NewTicker(time.Second / 15)
		defer ticker.Stop()
		frameIdx := 0
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if len(t.EmoteFrames) == 0 {
					return
				}
				fSymbol := t.EmoteFrames[frameIdx%len(t.EmoteFrames)]
				path := filepath.Join(cacheDir, fSymbol+".png")
				if _, err := os.Stat(path); err != nil {
					// Try minimal hex
					symVal := data.HexToSymbol(fSymbol)
					fHex := data.SymbolToHex(symVal)
					minimalPath := filepath.Join(cacheDir, fHex+".png")
					if _, err := os.Stat(minimalPath); err == nil {
						path = minimalPath
					} else {
						if frameIdx%len(t.EmoteFrames) == 0 {
							fmt.Printf("[Emote] Preview failed to find frame 0. Tried:\n  - %s\n  - %s\n", path, minimalPath)
						}
					}
				}

				if _, err := os.Stat(path); err == nil {
					res, _ := fyne.LoadResourceFromPath(path)
					fyne.Do(func() {
						state.TextureImage.Resource = res
						state.TextureImage.Image = nil
						state.TextureImage.Refresh()
					})
				}
				frameIdx++
			}
		}
	}(ctx)

	rate := widget.NewEntry()
	rate.SetText(fmt.Sprintf("%d", t.Framerate))
	unk := widget.NewEntry()
	unk.SetText(fmt.Sprintf("%d", t.Unk1))

	saveEmote := func() {
		if state.IsLoadingEntry {
			return
		}
		entry := &state.CosmeticList.CosmeticEntries[state.SelectedIndex]
		v, _ := strconv.ParseUint(rate.Text, 10, 32)
		entry.CEntry.EmoteUnk2 = uint32(v)
		v, _ = strconv.ParseUint(unk.Text, 10, 32)
		entry.CEntry.EmoteUnk1 = uint32(v)
		entry.CEntry.EmoteFrameCount = int64(len(currentEmoteFrames))
		entry.CEntry.EmoteFrameCount2 = entry.CEntry.EmoteFrameCount
		entry.CEntry.ImageListingEntrySize = int64(len(currentEmoteFrames) * 8)
		entry.CEntryExtData = make([]byte, len(currentEmoteFrames)*8)
		for i, f := range currentEmoteFrames {
			binary.LittleEndian.PutUint64(entry.CEntryExtData[i*8:], uint64(data.HexToSymbol(f)))
		}
	}
	rate.OnChanged = func(string) { saveEmote() }
	unk.OnChanged = func(string) { saveEmote() }

	gifFrameLabel = widget.NewLabel("GIF Frames: 0")
	emoteReqFrameLabel = widget.NewLabel(fmt.Sprintf("Required: %d", len(t.EmoteFrames)))
	gifPreviewImage = canvas.NewImageFromResource(nil)
	gifPreviewImage.FillMode = canvas.ImageFillContain
	gifPreviewImage.SetMinSize(fyne.NewSize(0, 200))

	selectGifBtn := widget.NewButton("Select GIF", func() {
		data.PickFile(state, []string{".gif"}, func(path string) {
			selectedGifPath = path
			f, err := os.Open(path)
			if err != nil {
				dialog.ShowError(err, state.Window)
				return
			}
			frames, err := data.GifFrames(f)
			f.Close()
			if err != nil {
				dialog.ShowError(err, state.Window)
				return
			}

			gifFrameLabel.SetText(fmt.Sprintf("GIF Frames: %d", len(frames)))
			currentEmoteFrames = fitFrames(currentEmoteFrames, currentEmoteInternalName, len(frames))
			emoteReqFrameLabel.SetText(fmt.Sprintf("Required: %d", len(currentEmoteFrames)))

			replaceGifBtn.Enable()

			startGifPreview(frames)
		})
	})

	replaceGifBtn = widget.NewButton("Replace GIF", func() {
		if selectedGifPath == "" || len(currentEmoteFrames) == 0 {
			return
		}
		replaceGifBtn.Disable()
		state.StatusLabel.SetText("Processing GIF...")

		path, btn := selectedGifPath, replaceGifBtn
		go func() {
			defer fyne.Do(btn.Enable)
			f, err := os.Open(path)
			if err != nil {
				fyne.Do(func() { dialog.ShowError(err, state.Window) })
				return
			}
			frames, err := data.GifFrames(f)
			f.Close()
			if err == nil {
				err = StageFrames(state, realIdx, frames, 0)
			}
			fyne.Do(func() {
				if err != nil {
					state.StatusLabel.SetText("The GIF was not used.")
					dialog.ShowError(err, state.Window)
					return
				}
				state.StatusLabel.SetText(fmt.Sprintf("GIF staged: %d frames", len(frames)))
				dialog.ShowInformation("Success", fmt.Sprintf("%d frames staged. Repack to apply them in game.", len(frames)), state.Window)
			})
		}()
	})
	replaceGifBtn.Disable()

	state.CategoryEditor.Objects = []fyne.CanvasObject{
		widget.NewForm(
			widget.NewFormItem("Framerate", rate),
			widget.NewFormItem("Unk1", unk),
			widget.NewFormItem("Frame Count", widget.NewLabel(fmt.Sprintf("%d", len(t.EmoteFrames)))),
		),
		widget.NewLabel("Original Emote Preview"),
		container.NewCenter(state.TextureImage),
		widget.NewSeparator(),
		widget.NewLabel("Custom GIF Replacement"),
		selectGifBtn,
		container.NewHBox(emoteReqFrameLabel, layout.NewSpacer(), gifFrameLabel),
		gifPreviewImage,
		replaceGifBtn,
	}
	state.CategoryEditor.Refresh()

	state.IsLoadingEntry = false
}

// RefreshFilter re-filters the emotes list to entries whose display name contains query.
func RefreshFilter(state *data.AppState, query string) {
	query = strings.ToLower(query)
	state.CategoryFiltered["Emotes"] = []int{}
	for _, idx := range state.CategoryIndices["Emotes"] {
		entry := state.CosmeticList.CosmeticEntries[idx]
		dName := strings.ToLower(string(bytes.TrimRight(entry.CEntry.DisplayNameString[:], "\x00")))
		if query == "" || strings.Contains(dName, query) {
			state.CategoryFiltered["Emotes"] = append(state.CategoryFiltered["Emotes"], idx)
		}
	}
	if emoteList != nil {
		emoteList.Refresh()
	}
}

// fitFrames gives an emote as many frames as a GIF has. Frames the game does not
// have yet get names of their own, always the same for the same emote.
func fitFrames(frames []string, internalName string, n int) []string {
	out := append([]string(nil), frames[:min(n, len(frames))]...)
	for i := len(out); i < n; i++ {
		out = append(out, data.SymbolToHex(int64(data.ToSymbol(internalName+"_frame_"+strconv.Itoa(i)))))
	}
	return out
}

// StageFrames replaces an emote's pictures, and its speed when fps is above
// zero. Frames beyond the emote's own count do not exist in the game yet and
// take the first one's shape. It is slow and must not run on the UI goroutine.
// The emote itself is only changed once every frame is in place.
func StageFrames(state *data.AppState, realIdx int, frames []image.Image, fps int) error {
	if realIdx < 0 || realIdx >= len(state.CosmeticList.CosmeticEntries) {
		return errors.New("no emote is selected")
	}
	t := CEmote{}
	if err := t.FromCosmeticEntry(state.CosmeticList.CosmeticEntries[realIdx]); err != nil {
		return err
	}
	if len(frames) == 0 || len(t.EmoteFrames) == 0 {
		return errors.New("there are no frames to use")
	}
	names := fitFrames(t.EmoteFrames, t.InternalName, len(frames))
	for i, img := range frames {
		fyne.Do(func() { state.StatusLabel.SetText(fmt.Sprintf("Encoding frames... %d/%d", i+1, len(frames))) })
		if _, err := data.StageTexture(state, names[i], t.EmoteFrames[0], img); err != nil {
			return fmt.Errorf("frame %d: %w", i+1, err)
		}
	}
	var err error
	fyne.DoAndWait(func() {
		// Only what the frames change; the rest of the entry stays as it is.
		entry := &state.CosmeticList.CosmeticEntries[realIdx]
		ext := make([]byte, len(names)*8)
		for i, name := range names {
			binary.LittleEndian.PutUint64(ext[i*8:], uint64(data.HexToSymbol(name)))
		}
		entry.CEntryExtData = ext
		entry.CEntry.ImageListingEntrySize = int64(len(ext))
		entry.CEntry.EmoteFrameCount = int64(len(names))
		entry.CEntry.EmoteFrameCount2 = int64(len(names))
		if fps > 0 {
			entry.CEntry.EmoteUnk2 = uint32(fps)
		}
		if err = state.SaveCosmeticDB(); err == nil {
			state.NeedsRepack = true
		}
	})
	return err
}
