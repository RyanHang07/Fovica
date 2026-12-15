# Try the map on your PC

## Real speed numbers

Headless browsers draw in software, so their frame times say little. This runs the synthetic fixture in a visible Edge window on your GPU and prints a table. Target: 95% of frames under 20 ms.

```powershell
cd app
npm run dev
```

In a second terminal:

```powershell
cd app
npm run perf
npm run perf -- --scale 8
```

`--scale 8` multiplies the fixture to 960 references. Keep the Edge window in front while it runs.

## A scratch library with your own images

`FOVICA_DB` and `FOVICA_LIBRARY` point the desktop app at a throwaway database and file store, so your real library is never opened.

```powershell
$scratch = "$env:TEMP\fovica-scratch"
New-Item -ItemType Directory -Force $scratch | Out-Null
$env:FOVICA_DB = "$scratch\fovica.db"
$env:FOVICA_LIBRARY = "$scratch\library"
cd app
npm run tauri:dev
```

In the app, open Upload, choose Browse, select the images in your folder (Ctrl+A in the picker) and open them. Dragging the files onto the window works too. Picking the folder itself does not import its contents yet.

To start over, close the app and delete the `fovica-scratch` folder in `%TEMP%`. Close the terminal, or run `Remove-Item Env:FOVICA_DB, Env:FOVICA_LIBRARY`, before you open your real library again.
