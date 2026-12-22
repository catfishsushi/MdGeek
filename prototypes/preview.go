// Run from the project root with go run -tags desktop,production,webkit2_41 ./prototypes
package main

import (
	"embed"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
)

//go:embed index.html
var assets embed.FS

func main() {
	if err := wails.Run(&options.App{
		Title: "MdGeek · Design previews", Width: 1200, Height: 800, MinWidth: 900, MinHeight: 560,
		AssetServer: &assetserver.Options{Assets: assets},
	}); err != nil {
		panic(err)
	}
}
