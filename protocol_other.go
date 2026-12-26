//go:build !windows

package main

const protocolName = "echocosmetics"

// registerLinks is only needed on Windows. The Android manifest names the link.
func registerLinks() {}
