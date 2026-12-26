package main

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"fyne.io/fyne/v2"
	"fyne.io/fyne/v2/canvas"
	"fyne.io/fyne/v2/container"
	"fyne.io/fyne/v2/dialog"
	"fyne.io/fyne/v2/theme"
	"fyne.io/fyne/v2/widget"

	"github.com/EchoTools/cosmetic-editor/Cosmetics/banners"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/decals"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/emblems"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/emissives"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/emotes"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/medals"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/patterns"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/pips"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/tags"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/tints"
	"github.com/EchoTools/cosmetic-editor/Cosmetics/titles"
	data "github.com/EchoTools/cosmetic-editor/Data"
)

// Designs from the website: taking them in, asking what they should replace,
// and putting them there. See Data/webdesign.go for the format and the server.

// openCategory switches to a tab by name; buildUI sets it.
var openCategory func(name string)

// webDesignDialog is the design being asked about, so that a newer one can
// take its place.
var webDesignDialog dialog.Dialog

var webDesignEditors = map[string]func(*data.AppState, int){
	"Tags": tags.LoadToEditor, "Banners": banners.LoadToEditor, "Emblems": emblems.LoadToEditor,
	"Decals": decals.LoadToEditor, "Medals": medals.LoadToEditor, "Pips": pips.LoadToEditor,
	"Patterns": patterns.LoadToEditor, "Emotes": emotes.LoadToEditor, "Tints": tints.LoadToEditor,
	"Emissives": emissives.LoadToEditor, "Titles": titles.LoadToEditor,
}

// designArgument picks what the app was started with: the website's link, or a
// design file. ok is false for a normal start.
func designArgument(args []string) (file string, ok bool) {
	for _, a := range args {
		if strings.HasPrefix(strings.ToLower(a), protocolName+":") {
			return "", true
		}
		if strings.EqualFold(filepath.Ext(a), data.WebDesignExt) {
			return a, true
		}
	}
	return "", false
}

// readDesignFile reads a design file, refusing one that is far too big.
func readDesignFile(path string) ([]byte, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > 64<<20 {
		return nil, errors.New("this is not a design from the website")
	}
	return os.ReadFile(path)
}

// handOver passes a design to a copy of the app that is already open. It
// reports whether there was one, in which case this copy is not needed.
func handOver(file string) bool {
	var body []byte
	if file != "" {
		b, err := readDesignFile(file)
		if err != nil {
			return false // this copy starts and shows the error
		}
		body = b
	}
	ok, _ := data.PassToRunningApp(body) // the other copy shows any error
	return ok
}

// startWebDesigns begins taking designs. file is one to open straight away.
func startWebDesigns(w fyne.Window, version, file string) {
	srv := &data.WebDesignServer{
		Version: version,
		OnDesign: func(d *data.WebDesign) error {
			go offerDesign(d)
			return nil
		},
		OnOpen:  func() { fyne.Do(w.RequestFocus) },
		OnError: func(err error) { fyne.Do(func() { w.RequestFocus(); dialog.ShowError(err, w) }) },
	}
	if _, err := srv.Listen(); err != nil {
		// Another copy of the app has the address; designs go to that one.
		fmt.Fprintf(os.Stderr, "not taking designs from the website: %v\n", err)
	}
	if !data.IsAndroid() {
		w.SetOnDropped(func(_ fyne.Position, files []fyne.URI) {
			for _, f := range files {
				if strings.EqualFold(f.Extension(), data.WebDesignExt) {
					openDesignFile(f.Path())
					return
				}
			}
		})
	}
	if file != "" {
		openDesignFile(file)
	}
}

func openDesignFile(path string) {
	go func() {
		b, err := readDesignFile(path)
		var d *data.WebDesign
		if err == nil {
			d, err = data.ParseWebDesign(b)
		}
		if err != nil {
			<-startupDone
			fyne.Do(func() { dialog.ShowError(err, state.Window) })
			return
		}
		offerDesign(d)
	}()
}

func pickDesignFile() {
	exts := []string{data.WebDesignExt}
	if data.IsAndroid() {
		exts = nil // Android's picker does not know this kind of file
	}
	data.PickFile(state, exts, openDesignFile)
}

func openStudio() {
	if u, err := url.Parse(data.StudioURL); err == nil {
		state.App.OpenURL(u)
	}
}

// showWebDesigns is the Web studio button.
func showWebDesigns() {
	text := widget.NewLabel("Draw tags, emblems, banners, patterns, emotes and more in your browser, try them on a chassis, then press Export to app there. The design opens here.")
	text.Wrapping = fyne.TextWrapWord
	var d dialog.Dialog
	site := widget.NewButtonWithIcon("Open the web studio", theme.ComputerIcon(), openStudio)
	site.Importance = widget.HighImportance
	file := widget.NewButtonWithIcon("Open web design", theme.FolderOpenIcon(), func() { d.Hide(); pickDesignFile() })
	d = dialog.NewCustom("Web studio", "Close", container.NewVBox(text, site, file), state.Window)
	d.Resize(fyne.NewSize(460, 260))
	d.Show()
}

// designTargets lists what a design can replace. The website makes one kind of
// emblem; the game's own are split over two tabs here.
func designTargets(category string) []int {
	list := append([]int(nil), state.CategoryIndices[category]...)
	switch category {
	case "Decals":
		list = append(list, state.CategoryIndices["Emblems"]...)
	case "Emblems":
		list = append(list, state.CategoryIndices["Decals"]...)
	}
	sort.SliceStable(list, func(a, b int) bool { return strings.ToLower(itemName(list[a])) < strings.ToLower(itemName(list[b])) })
	return list
}

func fixedText(b []byte) string { return strings.TrimSpace(string(bytes.TrimRight(b, "\x00"))) }

func itemName(idx int) string {
	e := state.CosmeticList.CosmeticEntries[idx].CEntry
	if n := fixedText(e.DisplayNameString[:]); n != "" {
		return n
	}
	return fixedText(e.InternalNameString[:])
}

// tabOf is the tab a cosmetic is listed under.
func tabOf(idx int, category string) string {
	if category == "Decals" || category == "Emblems" {
		for _, i := range state.CategoryIndices["Emblems"] {
			if i == idx {
				return "Emblems"
			}
		}
		return "Decals"
	}
	return category
}

// sharing names the other cosmetics that use the same picture and so change
// along with this one.
func sharing(idx int) []string {
	sym := state.CosmeticList.CosmeticEntries[idx].CEntry.TextureSymbol
	if sym == 0 || sym == -1 {
		return nil
	}
	var out []string
	for i, e := range state.CosmeticList.CosmeticEntries {
		if i != idx && e.CEntry.TextureSymbol == sym {
			out = append(out, itemName(i))
		}
	}
	return out
}

func toNRGBA(c []float64) color.NRGBA {
	at := func(v float64) uint8 { return uint8(v*255 + 0.5) }
	return color.NRGBA{at(c[0]), at(c[1]), at(c[2]), 255}
}

// designFace draws a design for the dialog. stop ends its animation.
func designFace(d *data.WebDesign) (face fyne.CanvasObject, stop func()) {
	stop = func() {}
	picture := func(img image.Image) *canvas.Image {
		c := canvas.NewImageFromImage(img)
		c.FillMode = canvas.ImageFillContain
		c.SetMinSize(fyne.NewSize(200, 200))
		return c
	}
	bars := func(colors ...[]float64) fyne.CanvasObject {
		box := container.NewGridWithColumns(1)
		for _, c := range colors {
			r := canvas.NewRectangle(toNRGBA(c))
			r.SetMinSize(fyne.NewSize(200, 200/float32(len(colors))))
			box.Add(r)
		}
		return box
	}
	switch {
	case d.Picture != nil:
		img := d.Picture
		if data.CanTint(d.Category) {
			// In a tint, as it is worn: the first one with two strong colours.
			strong := func(c [3]float64) bool { return max(c[0], c[1], c[2])-min(c[0], c[1], c[2]) > 0.5 }
			for _, i := range state.CategoryIndices["Tints"] {
				if t, ok := data.TintOf(state.CosmeticList.CosmeticEntries[i]); ok && strong(t.Primary) && strong(t.Secondary) {
					img = data.ApplyTint(img, d.Category, t)
					break
				}
			}
		}
		face = picture(img)
	case len(d.Frames) > 0:
		img := picture(d.Frames[0])
		done := make(chan struct{})
		stop = func() { close(done) }
		go func() {
			tick := time.NewTicker(time.Second / time.Duration(d.FPS))
			defer tick.Stop()
			for i := 1; ; i++ {
				select {
				case <-done:
					return
				case <-tick.C:
					f := d.Frames[i%len(d.Frames)]
					fyne.Do(func() { img.Image = f; img.Refresh() })
				}
			}
		}()
		face = img
	case d.Category == "Tints":
		face = bars(d.Primary, d.Secondary)
	case d.Category == "Emissives":
		face = bars(d.Colors...)
	default:
		t := canvas.NewText(d.Text, color.White)
		t.TextSize, t.Alignment = 24, fyne.TextAlignCenter
		face = container.NewCenter(t)
	}
	return container.NewStack(canvas.NewRectangle(color.NRGBA{22, 22, 26, 255}), container.NewPadded(face)), stop
}

// offerDesign shows a design and asks which cosmetic it should replace. It
// waits for the cosmetics to have loaded, so it must not run on the UI
// goroutine.
func offerDesign(d *data.WebDesign) {
	<-startupDone
	fyne.Do(func() { showDesign(d) })
}

func showDesign(d *data.WebDesign) {
	w := state.Window
	w.RequestFocus()
	if webDesignDialog != nil {
		webDesignDialog.Hide()
	}
	all := designTargets(d.Category)
	if len(all) == 0 {
		dialog.ShowError(fmt.Errorf("there are no %s to replace", strings.ToLower(d.Category)), w)
		return
	}

	shown, chosen := all, -1
	note := widget.NewLabel("")
	note.Wrapping = fyne.TextWrapWord
	useName := widget.NewCheck("Use its name in the menu too", nil)
	useName.SetChecked(d.Name != "")
	thumb := widget.NewCheck("Colour its menu picture to match", nil)
	thumb.SetChecked(true)

	var dlg *dialog.CustomDialog
	replace := widget.NewButtonWithIcon("Replace", theme.ConfirmIcon(), nil)
	replace.Importance = widget.HighImportance
	replace.Disable()

	list := widget.NewList(
		func() int { return len(shown) },
		func() fyne.CanvasObject { return widget.NewLabel("Template") },
		func(i widget.ListItemID, o fyne.CanvasObject) { o.(*widget.Label).SetText(itemName(shown[i])) },
	)
	list.OnSelected = func(i widget.ListItemID) {
		chosen = shown[i]
		text := fmt.Sprintf("%q will be replaced.", itemName(chosen))
		if also := sharing(chosen); d.Picture != nil && len(also) > 0 {
			if len(also) > 4 {
				also = append(also[:4:4], fmt.Sprintf("%d more", len(also)-4))
			}
			text += " These use the same picture and change too: " + strings.Join(also, ", ") + "."
		}
		note.SetText(text)
		replace.Enable()
	}
	search := widget.NewEntry()
	search.PlaceHolder = "Search " + strings.ToLower(d.Category) + "..."
	search.OnChanged = func(q string) {
		q = strings.ToLower(strings.TrimSpace(q))
		shown = nil
		for _, i := range all {
			if strings.Contains(strings.ToLower(itemName(i)), q) {
				shown = append(shown, i)
			}
		}
		chosen = -1
		note.SetText("")
		replace.Disable()
		list.UnselectAll()
		list.Refresh()
	}

	title := widget.NewLabelWithStyle(d.Name, fyne.TextAlignLeading, fyne.TextStyle{Bold: true})
	title.Truncation = fyne.TextTruncateEllipsis
	face, stop := designFace(d)
	options := container.NewVBox(note)
	if d.Category != "Titles" && d.Name != "" {
		options.Add(useName)
	}
	if d.Category == "Tints" {
		options.Add(thumb)
	}
	left := container.NewBorder(title, options, nil, nil, face)
	right := container.NewBorder(container.NewVBox(widget.NewLabel("Which one should it replace?"), search), nil, nil, nil, list)

	dlg = dialog.NewCustomWithoutButtons("Design from the website", container.NewGridWithColumns(2, left, right), w)
	dlg.SetButtons([]fyne.CanvasObject{widget.NewButtonWithIcon("Cancel", theme.CancelIcon(), dlg.Hide), replace})
	dlg.SetOnClosed(func() {
		stop()
		if webDesignDialog == dialog.Dialog(dlg) {
			webDesignDialog = nil
		}
	})
	replace.OnTapped = func() {
		if chosen < 0 {
			return
		}
		idx := chosen
		dlg.Hide()
		useDesign(d, idx, useName.Checked, thumb.Checked)
	}
	webDesignDialog = dlg
	size := w.Canvas().Size()
	dlg.Resize(fyne.NewSize(min(820, size.Width*0.95), min(560, size.Height*0.95)))
	dlg.Show()
}

// useDesign puts a design in the place of cosmetic idx and opens it in its
// editor.
func useDesign(d *data.WebDesign, idx int, useName, thumb bool) {
	w := state.Window
	busy := dialog.NewCustomWithoutButtons("Putting it in place...", widget.NewProgressBarInfinite(), w)
	busy.Show()
	go func() {
		err := placeDesign(state, d, idx, useName, thumb)
		fyne.Do(func() {
			busy.Hide()
			if err != nil {
				dialog.ShowError(err, w)
				return
			}
			tab := tabOf(idx, d.Category)
			if openCategory != nil {
				openCategory(tab)
			}
			webDesignEditors[tab](state, idx)
			state.StatusLabel.SetText(fmt.Sprintf("Design in place: %s", itemName(idx)))
			done := dialog.NewConfirm("Design in place", "Repack the package to see it in the game. You can also replace more first and repack once at the end.", func(now bool) {
				if now {
					data.ShowRepackDialog(state)
				}
			}, w)
			done.SetConfirmText("Repack now")
			done.SetDismissText("Later")
			done.Show()
		})
	}()
}

// placeDesign does the work of useDesign. It must not run on the UI goroutine.
func placeDesign(state *data.AppState, d *data.WebDesign, idx int, useName, thumb bool) error {
	if idx < 0 || idx >= len(state.CosmeticList.CosmeticEntries) {
		return errors.New("that cosmetic is no longer there")
	}
	entry := state.CosmeticList.CosmeticEntries[idx].CEntry
	switch {
	case d.Picture != nil:
		if entry.TextureSymbol == 0 || entry.TextureSymbol == -1 {
			return errors.New("this cosmetic has no picture to replace; pick another one")
		}
		if _, err := data.StageTexture(state, data.SymbolToHex(entry.TextureSymbol), "", d.Picture); err != nil {
			return err
		}
	case len(d.Frames) > 0:
		if err := emotes.StageFrames(state, idx, d.Frames, d.FPS); err != nil {
			return err
		}
	}
	if d.Category == "Tints" && thumb && entry.ThumbnailSymbol != 0 && entry.ThumbnailSymbol != -1 {
		tpl, _, err := image.Decode(bytes.NewReader(embeddedTemplate))
		if err != nil {
			return err
		}
		// The template's first colour is the one stored first.
		rgba := func(c []float64) color.RGBA { n := toNRGBA(c); return color.RGBA{n.R, n.G, n.B, 255} }
		img := data.RecolorTintTemplate(tpl, rgba(d.Primary), rgba(d.Secondary))
		if _, err := data.StageTexture(state, data.SymbolToHex(entry.ThumbnailSymbol), "", img); err != nil {
			return err
		}
	}
	var err error
	fyne.DoAndWait(func() {
		data.ApplyWebValues(&state.CosmeticList.CosmeticEntries[idx], d, useName)
		state.IsLoadingEntry = false
		err = state.AutoSave()
		state.NeedsRepack = true
	})
	return err
}
