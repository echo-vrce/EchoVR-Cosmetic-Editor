package main

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"time"

	"fyne.io/fyne/v2"
	"fyne.io/fyne/v2/container"
	"fyne.io/fyne/v2/dialog"
	"fyne.io/fyne/v2/theme"
	"fyne.io/fyne/v2/widget"

	data "github.com/EchoTools/cosmetic-editor/Data"
)

//go:embed FyneApp.toml
var fyneAppToml string

// appVersion is the version in FyneApp.toml, the one place it is written.
var appVersion = func() string {
	if m := regexp.MustCompile(`(?m)^Version\s*=\s*"([^"]+)"`).FindStringSubmatch(fyneAppToml); m != nil {
		return m[1]
	}
	return "0.0.0"
}()

// updateButton sits in the action bar once a newer version is out.
var updateButton *widget.Button

// checkUpdatesAtStart looks for a newer version in the background. It says
// nothing unless there is one: no connection is no reason to bother anyone.
func checkUpdatesAtStart() {
	if state.Settings.NoUpdateCheck {
		return
	}
	go func() {
		u, err := data.CheckForUpdate(context.Background(), appVersion)
		if err != nil || u == nil {
			return
		}
		<-startupDone
		fyne.Do(func() {
			showUpdateButton(u)
			if state.Settings.LaterVersion != u.Version {
				offerUpdate(u)
			}
		})
	}()
}

func showUpdateButton(u *data.Update) {
	updateButton.SetText("Update to " + u.Version)
	updateButton.OnTapped = func() { offerUpdate(u) }
	updateButton.Show()
}

// checkUpdatesNow is the button in the settings.
func checkUpdatesNow() {
	busy := dialog.NewCustomWithoutButtons("Looking for updates...", widget.NewProgressBarInfinite(), state.Window)
	busy.Show()
	go func() {
		u, err := data.CheckForUpdate(context.Background(), appVersion)
		fyne.Do(func() {
			busy.Hide()
			switch {
			case err != nil:
				dialog.ShowError(err, state.Window)
			case u == nil:
				dialog.ShowInformation("Up to date", "You have the latest version, "+appVersion+".", state.Window)
			default:
				showUpdateButton(u)
				offerUpdate(u)
			}
		})
	}()
}

func offerUpdate(u *data.Update) {
	w := state.Window
	notes := widget.NewRichTextFromMarkdown(u.Notes)
	notes.Wrapping = fyne.TextWrapWord
	head := widget.NewLabel(fmt.Sprintf("Version %s is out. You have %s. Your edits and settings are kept.", u.Version, appVersion))
	head.Wrapping = fyne.TextWrapWord
	dlg := dialog.NewCustomConfirm("Update", "Update now", "Later", container.NewBorder(head, nil, nil, nil, container.NewVScroll(notes)), func(now bool) {
		if now {
			installUpdate(u)
			return
		}
		state.Settings.LaterVersion = u.Version // the button stays, the question does not come back
		saveSettings()
	}, w)
	size := w.Canvas().Size()
	dlg.Resize(fyne.NewSize(min(620, size.Width*0.95), min(460, size.Height*0.95)))
	dlg.Show()
}

func installUpdate(u *data.Update) {
	w := state.Window
	ctx, cancel := context.WithCancel(context.Background())
	bar := widget.NewProgressBar()
	busy := dialog.NewCustomWithoutButtons("Downloading "+u.Version, container.NewVBox(bar), w)
	busy.SetButtons([]fyne.CanvasObject{widget.NewButtonWithIcon("Cancel", theme.CancelIcon(), cancel)})
	busy.Show()

	go func() {
		defer cancel()
		last := time.Now()
		restart, err := fetchAndInstall(ctx, u, func(f float64) {
			if f == 1 || time.Since(last) > 100*time.Millisecond {
				last = time.Now()
				fyne.Do(func() { bar.SetValue(f) })
			}
		})
		fyne.Do(func() {
			busy.Hide()
			switch {
			case errors.Is(err, context.Canceled):
			case err != nil:
				d := dialog.NewConfirm("Update", "The update could not be installed: "+err.Error()+"\n\nOpen the download page instead?", func(open bool) {
					if page, perr := url.Parse(u.Page); open && perr == nil {
						state.App.OpenURL(page)
					}
				}, w)
				d.Show()
			case restart != nil:
				persistEdits()
				if err := restart(); err != nil {
					dialog.ShowError(fmt.Errorf("the update is installed; close the app and open it again (%w)", err), w)
					return
				}
				state.App.Quit()
			}
		})
	}()
}

// updateFile is where an update is downloaded to on Windows: beside the
// program, so that putting it in place is a rename on the same disk.
func updateFile() (exe, tmp string, err error) {
	if exe, err = os.Executable(); err != nil {
		return
	}
	if real, lerr := filepath.EvalSymlinks(exe); lerr == nil {
		exe = real
	}
	return exe, exe + ".new", nil
}
