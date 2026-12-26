package main

import (
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/windows/registry"
)

const protocolName = "echocosmetics"

// registerLinks lets the website start this app and makes design files open in
// it, for this Windows user only. It is written on every start, so that it
// follows the app when it is moved.
func registerLinks() {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	dir := strings.ToLower(filepath.Dir(exe))
	if strings.Contains(dir, "go-build") || strings.Contains(dir, `\temp`) {
		return // go run, or opened from inside a zip: gone in a moment
	}
	command := `"` + exe + `" "%1"`
	set := func(key, name, value string) {
		k, _, err := registry.CreateKey(registry.CURRENT_USER, `Software\Classes\`+key, registry.QUERY_VALUE|registry.SET_VALUE)
		if err != nil {
			return
		}
		defer k.Close()
		if have, _, err := k.GetStringValue(name); err != nil || have != value {
			k.SetStringValue(name, value)
		}
	}
	set(protocolName, "", "URL:EchoVR Cosmetics Editor")
	set(protocolName, "URL Protocol", "")
	set(protocolName+`\DefaultIcon`, "", `"`+exe+`",0`)
	set(protocolName+`\shell\open\command`, "", command)
	const file = "EchoVRCosmetics.Design"
	set(".echocosmetic", "", file)
	set(file, "", "Echo VR cosmetic design")
	set(file+`\DefaultIcon`, "", `"`+exe+`",0`)
	set(file+`\shell\open\command`, "", command)
}
