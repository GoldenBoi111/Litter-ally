# Tutor pen generation

Tutor text actions for English prose use PenGPT's clean neutral handwriting style (`writer: ''`, `nAtATime: 1`) smoothed with quadratic Bézier curves, while equations and dense blocks fall back cleanly to tldraw's `draw` font. Their text remains in native text shapes sized from the generated ink bounds (`PenTextUtil.getGeometry`) for exact layout, arrow attachment, selection, and readback; the renderer reveals generated pen paths smoothly using the action's progress. Existing shapes without PenGPT metadata keep their saved appearance.

The tutor can request `sketch` actions with `prompt`, `x`, `y`, `w`, `h`, `color`, `id`, and `atMs`. These become native draw shapes, preserving pen lifts and aspect ratio. Stable action IDs and progress allow interrupted sketches to resume. Exact labeled relationships and data displays continue to use arrows, explicit strokes, and widgets.

Inference runs locally in module workers using the vendored runtime and 81.5 MB model bundle in `public/pengpt/`. No Python service or API key is needed. The runtime downloads only the relevant model ranges when the static host supports range requests. Generation is serialized to bound resource use, with a two minute timeout and a bounded result cache. Initial generation can delay a beat while weights load. Handwriting is intended for English text; check mathematical notation and sketch fidelity when teaching technical material.

The runtime requires modern browser support for Web Workers, WebAssembly, and DecompressionStream. Saved sketches contain their actual strokes; text paths regenerate deterministically on reload. Export uses generated paths when available and native text while generation is pending. The native text renderer also remains available while old saved text regenerates.

Upstream source and license provenance are recorded in `public/pengpt/NOTICE` and `LICENSE`.
