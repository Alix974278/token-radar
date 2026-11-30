# Screenshots: capture instructions (PLACEHOLDERS MUST BE REPLACED)

The three PNGs currently in `screenshots/` are solid-colour placeholders used to exercise the
pipeline locally. They are NOT the entry's screenshots. Before submitting, replace them with real
captures of the built dashboard:

1. Run the entry once so `out/` is fresh:
   `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json`
2. In a desktop browser at viewport **1440x900** (device scale factor 1), open
   `out/dashboard/index.html` from disk (file:// is fine; the page needs no network) and capture:
   - `screenshots/1-board.png` — the default board view, no hash.
   - `screenshots/2-detail.png` — the same page with `#p=steakhouse-financial` appended
     (the rank-1 protocol's detail dialog: valuation steps and farm plan).
   - `screenshots/3-filtered.png` — the same page with `#category=Dexs` appended
     (the board filtered to one category, the Dexs chip highlighted).
3. Keep each PNG at most 512 KiB (aim 300-350 KB; if a raw capture is larger, quantize to a
   256-colour palette — the dark UI survives it intact), long side at most 1440 px, short side at
   least 800 px. Do not rename the files.
4. Re-run the entry (step 1) so board.json, data.js and dossier.json are regenerated with the
   final screenshots, then re-run the kit's `check` before submitting.
