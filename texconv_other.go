//go:build !windows

package main

// installTexconv does nothing: texconv only runs on Windows.
func installTexconv(settingsDir string) {}
