//go:build !android

package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"

	data "github.com/EchoTools/cosmetic-editor/Data"
)

// fetchAndInstall downloads the update and puts it in place of this program.
// restart starts the new one.
func fetchAndInstall(ctx context.Context, u *data.Update, progress func(float64)) (restart func() error, err error) {
	if runtime.GOOS != "windows" {
		return nil, errors.New("updates are only built for Windows and Quest")
	}
	exe, tmp, err := updateFile()
	if err != nil {
		return nil, err
	}
	if err := u.Download(ctx, tmp, progress); err != nil {
		return nil, err
	}
	if err := data.ReplaceExecutable(exe, tmp); err != nil {
		os.Remove(tmp)
		return nil, err
	}
	return func() error {
		cmd := exec.Command(exe)
		cmd.Dir = filepath.Dir(exe)
		return cmd.Start()
	}, nil
}
