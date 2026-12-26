package main

import (
	"bytes"
	_ "embed"
	"os"
	"path/filepath"
)

// Microsoft's texture compressor and its licence. They are part of the program
// so that the app is a single file to download and to update.
//
//go:embed Settings/ms_texconv.exe
var embeddedTexconv []byte

//go:embed Settings/texconv-LICENSE.txt
var embeddedTexconvLicense []byte

func installTexconv(settingsDir string) {
	for name, b := range map[string][]byte{"ms_texconv.exe": embeddedTexconv, "texconv-LICENSE.txt": embeddedTexconvLicense} {
		path := filepath.Join(settingsDir, name)
		if have, err := os.ReadFile(path); err != nil || !bytes.Equal(have, b) {
			os.WriteFile(path, b, 0755)
		}
	}
}
