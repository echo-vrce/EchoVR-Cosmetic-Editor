package data

import (
	"bytes"
	"encoding/hex"
	"fmt"
	"image"
	"image/color"
	_ "image/gif"
	"os"
	"path/filepath"
	"strings"

	"fyne.io/fyne/v2"
	"fyne.io/fyne/v2/canvas"
	"fyne.io/fyne/v2/container"
	"fyne.io/fyne/v2/dialog"
	"fyne.io/fyne/v2/widget"
)

// NewCard wraps a content object in a padded container with a background.
func NewCard(title string, content fyne.CanvasObject) fyne.CanvasObject {
	bg := canvas.NewRectangle(color.RGBA{R: 28, G: 28, B: 28, A: 255})
	bg.StrokeColor = color.RGBA{R: 44, G: 44, B: 44, A: 255}
	bg.StrokeWidth = 1

	header := canvas.NewText(strings.ToUpper(title), color.RGBA{R: 158, G: 158, B: 158, A: 255})
	header.TextSize = 10
	header.TextStyle = fyne.TextStyle{Bold: true}

	return container.NewStack(
		bg,
		container.NewPadded(
			container.NewBorder(
				container.NewVBox(header, widget.NewSeparator()),
				nil, nil, nil,
				content,
			),
		),
	)
}

// EmbeddedTemplate is a fallback for thumbnail generation.
var EmbeddedTemplate []byte

// RefreshAssetPreview updates the original and replacement image widgets, optionally applying a tint.
func RefreshAssetPreview(state *AppState, origImg, replImg *canvas.Image, origPath, replPath string, allowTint bool) {
	if origImg == nil || replImg == nil {
		return
	}

	update := func(imgObj *canvas.Image, path string) {
		if path == "" {
			imgObj.Resource = nil
			imgObj.Image = nil
			imgObj.Refresh()
			return
		}

		// Core transformation logic
		process := func(p string) (fyne.Resource, image.Image) {
			f, err := os.Open(p)
			if err != nil {
				return nil, nil
			}
			defer f.Close()

			src, _, err := image.Decode(f)
			if err != nil {
				// Try loading as resource if decode fails (might be a resource)
				res, _ := fyne.LoadResourceFromPath(p)
				return res, nil
			}

			if allowTint && state.PreviewTintCheck != nil && state.PreviewTintCheck.Checked && state.PreviewTintIndex != -1 {
				if i := state.PreviewTintIndex; i >= 0 && i < len(state.CosmeticList.CosmeticEntries) {
					if t, ok := TintOf(state.CosmeticList.CosmeticEntries[i]); ok && CanTint(state.SelectedCategory) {
						return nil, ApplyTint(src, state.SelectedCategory, t)
					}
				}
			}

			// If we transformed src into a new RGBA (or tinted it), we should return it as the image
			if _, ok := src.(*image.RGBA); ok {
				return nil, src
			}

			res, _ := fyne.LoadResourceFromPath(p)
			return res, nil
		}

		res, img := process(path)
		imgObj.Resource = res
		imgObj.Image = img
		imgObj.Refresh()
	}

	update(origImg, origPath)
	update(replImg, replPath)
}

// TrimZero removes trailing null bytes from a byte slice and returns it as a string.
func TrimZero(b []byte) string {
	return string(bytes.TrimRight(b, "\x00"))
}

// FindTool looks for tools in ./Settings OR [ExeDir]/Settings
func FindTool(settingsDir, toolName string) (string, error) {
	// 1. Check Working Directory (./Settings/tool.exe)
	localPath := filepath.Join(settingsDir, toolName)
	if _, err := os.Stat(localPath); err == nil {
		path, _ := filepath.Abs(localPath)
		return path, nil
	}

	// 2. Check Executable Directory ([ExeDir]/Settings/tool.exe)
	exePath, err := os.Executable()
	if err == nil {
		exeDir := filepath.Dir(exePath)
		exeToolPath := filepath.Join(exeDir, "settings", toolName)
		if _, err := os.Stat(exeToolPath); err == nil {
			return exeToolPath, nil
		}
	}

	return "", fmt.Errorf("tool '%s' not found", toolName)
}

// settingsDir, when set, overrides where the app keeps its own files.
var settingsDir string

// SetSettingsDir fixes the folder the app stores settings, staged assets and
// caches in.  Android has no writable directory beside the executable, so on a
// headset this is set at startup from the app's private storage; leaving it
// unset keeps the desktop behaviour of a "settings" folder next to the binary.
func SetSettingsDir(dir string) { settingsDir = dir }

// GetSettingsDir returns the absolute path to the Settings folder.
func GetSettingsDir() string {
	if settingsDir != "" {
		return settingsDir
	}

	exePath, _ := os.Executable()
	exeDir := filepath.Dir(exePath)

	if strings.Contains(strings.ToLower(exeDir), "go-build") || strings.Contains(strings.ToLower(exeDir), "temp") {
		cwd, _ := os.Getwd()
		exeDir = cwd
	}

	abs, _ := filepath.Abs(filepath.Join(exeDir, "settings"))
	return abs
}

// GetDefaultEchoVRPath returns the first existing path from a set of common EchoVR installation locations.
func GetDefaultEchoVRPath() string {
	paths := []string{
		`C:\Oculus\Games\Software\Software\ready-at-dawn-echo-arena\_data\5932408047\rad15\win10`,
		`C:\EchoVR\ready-at-dawn-echo-arena\_data\5932408047\rad15\win10`,
		`C:\Program Files\Oculus\Software\Software\ready-at-dawn-echo-arena\_data\5932408047\rad15\win10`,
	}
	for _, p := range paths {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

// FindExtractedAsset attempts to find an asset file in the extracted folder base using various hex string formats.
func FindExtractedAsset(extBase string, symbol int64, folderName string) string {
	if symbol == -1 || extBase == "" {
		return ""
	}

	hexPadded := fmt.Sprintf("%016x", uint64(symbol))
	hexMinimal := fmt.Sprintf("%x", uint64(symbol))

	prefixes := []string{"", "0x"}
	extensions := []string{"", ".bin", ".dds"}
	hexVariants := []string{hexMinimal, hexPadded}

	folderPath := filepath.Join(extBase, folderName)

	for _, hexV := range hexVariants {
		for _, pre := range prefixes {
			for _, ext := range extensions {
				p := filepath.Join(folderPath, pre+hexV+ext)
				if _, err := os.Stat(p); err == nil {
					return p
				}
			}
		}
	}

	// Fallback to root of extracted if not found in folder
	for _, hexV := range hexVariants {
		for _, pre := range prefixes {
			for _, ext := range extensions {
				p := filepath.Join(extBase, pre+hexV+ext)
				if _, err := os.Stat(p); err == nil {
					return p
				}
			}
		}
	}

	return ""
}

// EnsureTextureCached makes sure a PNG preview of an asset exists in the cache,
// decoding it in process.  It used to shell out to ms_texconv.exe, which is
// Windows-only and cannot read the ASTC textures the Quest build ships.
func EnsureTextureCached(state *AppState, hexStr string) {
	if hexStr == "" || hexStr == "0" {
		return
	}
	safe, err := SafeHexFilename(hexStr)
	if err != nil {
		return
	}

	cacheDir := state.Settings.TextureCachePath
	if cacheDir == "" {
		cacheDir = filepath.Join(GetSettingsDir(), "texture_cache")
		state.Settings.TextureCachePath = cacheDir
	}
	if _, err := os.Stat(filepath.Join(cacheDir, safe+".png")); err == nil {
		return
	}

	if err := CacheTexturePNG(state, safe); err != nil {
		if state.StatusLabel != nil {
			state.StatusLabel.SetText("Texture " + safe + ": " + err.Error())
		}
		return
	}
	if state.StatusLabel != nil {
		state.StatusLabel.SetText("Cached: " + safe)
	}
}

const (
	// Base Directories
	OutputDirName = "output-both"
	BackupDirName = "Backup"
)

// The per-platform folder and asset hashes below are derived from the authored
// resource type names rather than written out, so PC and Quest cannot drift
// apart.  See platform.go; Data/platform_test.go pins every one of them to the
// values verified from the shipped game binaries.
var (
	// PCVR
	InputDirNamePC    = PlatformPC.InputDirName()
	ExtractedDirName  = PlatformPC.ExtractedDirName()
	TintFolderPC      = PlatformPC.CosmeticDBTypeHash()
	TintFileNamePC    = PlatformPC.CosmeticDBAssetHash()
	ThumbTexFolderPC  = PlatformPC.TextureGPUTypeHash()
	ThumbMetaFolderPC = PlatformPC.TextureMetaTypeHash()
	TexTexFolderPC    = ThumbTexFolderPC
	TexMetaFolderPC   = ThumbMetaFolderPC

	// Quest
	InputDirNameQuest    = PlatformQuest.InputDirName()
	TintFolderQuest      = PlatformQuest.CosmeticDBTypeHash()
	TintFileNameQuest    = PlatformQuest.CosmeticDBAssetHash()
	ThumbTexFolderQuest  = PlatformQuest.TextureGPUTypeHash()
	ThumbMetaFolderQuest = PlatformQuest.TextureMetaTypeHash()
	TexTexFolderQuest    = ThumbTexFolderQuest
	TexMetaFolderQuest   = ThumbMetaFolderQuest
)

// HandlePNGThumbnailReplacement allows direct replacement of a thumbnail with a PNG file.
func HandlePNGThumbnailReplacement(state *AppState, symbol string, selectedPngPath string, btn *widget.Button) {
	if symbol == "" || selectedPngPath == "" {
		return
	}
	// Validate symbol is a pure hex string to prevent path traversal.
	safeSymbol, err := SafeHexFilename(symbol)
	if err != nil {
		if state.StatusLabel != nil {
			state.StatusLabel.SetText("Invalid symbol: " + err.Error())
		}
		return
	}
	symbol = safeSymbol
	if btn != nil {
		btn.Disable()
	}
	state.StatusLabel.SetText("Replacing thumbnail with PNG...")

	go func() {
		defer fyne.Do(func() {
			if btn != nil {
				btn.Enable()
			}
		})

		stageFromFile(state, symbol, selectedPngPath, "Thumbnail")
	}()
}

// GenerateAndSaveThumbnail generates a tinted thumbnail and saves it to the input directory.
func GenerateAndSaveThumbnail(state *AppState, primHexTxt, secHexTxt, idStr string) {
	if idStr == "" {
		dialog.ShowInformation("Error", "No Thumbnail ID (Symbol) set.", state.Window)
		return
	}

	// Validate idStr is a pure hex string to prevent path traversal.
	safeID, err := SafeHexFilename(idStr)
	if err != nil {
		dialog.ShowError(fmt.Errorf("invalid thumbnail ID %q: %w", idStr, err), state.Window)
		return
	}
	idStr = safeID
	w := state.Window

	loading := dialog.NewCustom("Generating...", "Cancel", widget.NewProgressBarInfinite(), w)
	loading.Show()

	go func() {
		defer fyne.Do(loading.Hide)

		if len(EmbeddedTemplate) == 0 {
			fyne.Do(func() {
				dialog.ShowError(fmt.Errorf("template_thumb.png not found! Please place it in the root directory."), w)
			})
			return
		}

		img, _, err := image.Decode(bytes.NewReader(EmbeddedTemplate))
		if err != nil {
			fyne.Do(func() { dialog.ShowError(fmt.Errorf("failed to decode template: %v", err), w) })
			return
		}

		parseColor := func(hexStr string) color.RGBA {
			hexStr = strings.TrimPrefix(hexStr, "#")
			b, _ := hex.DecodeString(hexStr)
			if len(b) < 3 {
				return color.RGBA{255, 255, 255, 255}
			}
			return color.RGBA{b[0], b[1], b[2], 255}
		}
		cPrim := parseColor(primHexTxt)
		cSec := parseColor(secHexTxt)

		dst := RecolorTintTemplate(img, cPrim, cSec)

		if _, err := StageTexture(state, idStr, "", dst); err != nil {
			fyne.Do(func() { dialog.ShowError(err, w) })
			return
		}
		fyne.Do(func() {
			state.UpdateSidebarThumbnail(HexToSymbol(idStr))
			dialog.ShowInformation("Success", "Thumbnail generated: "+idStr, w)
		})
	}()
}

func HandleTextureReplacement(state *AppState, symbol string, selectedPngPath string, btn *widget.Button, statusMsg string) {
	if symbol == "" || selectedPngPath == "" {
		return
	}
	// Validate symbol is a pure hex string to prevent path traversal.
	safeSymbol, err := SafeHexFilename(symbol)
	if err != nil {
		if state.StatusLabel != nil {
			state.StatusLabel.SetText("Invalid symbol: " + err.Error())
		}
		return
	}
	symbol = safeSymbol
	btn.Disable()
	state.StatusLabel.SetText(statusMsg)
	go func() {
		defer fyne.Do(btn.Enable)

		stageFromFile(state, symbol, selectedPngPath, "Texture")
	}()
}

// stageFromFile builds a texture replacement from an image file and reports
// the outcome. It runs off the UI goroutine; UI updates go through fyne.Do.
func stageFromFile(state *AppState, symbol, imagePath, what string) {
	w := state.Window
	img, err := loadImageFile(imagePath)
	if err != nil {
		fyne.Do(func() { dialog.ShowError(fmt.Errorf("could not read %s: %w", filepath.Base(imagePath), err), w) })
		return
	}
	note, err := StageTexture(state, symbol, "", img)
	if err != nil {
		fyne.Do(func() { dialog.ShowError(err, w) })
		return
	}
	msg := what + " replaced: " + symbol + "\n\nRepack to apply it in game."
	if note != "" {
		msg += "\n\n" + note
	}
	fyne.Do(func() {
		state.StatusLabel.SetText(what + " staged: " + symbol)
		dialog.ShowInformation("Success", msg, w)
		if what == "Thumbnail" {
			state.UpdateSidebarThumbnail(HexToSymbol(symbol))
		}
	})
}
