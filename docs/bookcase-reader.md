# Bookcase → reader → whiteboard

The home page is a bookcase of imported material. Projects remain available under **Collections and project boards**, and each collection has its own shelf. Opening a source goes to `/read/:sourceId` or `/projects/:projectId/read/:sourceId`.

The reader displays PDF pages, text documents, images, and local video/audio. PDFs also expose extracted page text for selecting a passage. Video and audio show the transcript segment matching the playback position. Page and playback positions are saved locally per source.

**Explain this on the whiteboard** pauses playback, captures the current video frame when available, and opens the source's existing whiteboard. It places the actual PDF page, captured video frame, or source text there before requesting an explanation. The request includes the page, selected quote, video timestamp, extracted source evidence, and a PNG crop of the placed source. Duplicate effect execution cannot submit the same handoff twice. Failed handoffs expose a retry action.

**Back to reading** restores the saved page or media timestamp. Tutoring stays question driven: after explaining this part, it waits for the reader.

Sources with no saved visual representation use their extracted text. Videos without a saved playable recording show their transcript; the original playback cannot be reconstructed from extracted text alone.

## Browser verification (2026-12-11)

Checked at 1280×800 and 390×844 using an isolated local account, a two-page PDF, and a short generated video. Verified opening the bookcase and reader, navigating to PDF page 2, handing the actual PDF page and a selected passage to the whiteboard, and returning to page 2. Verified capturing a video at 2.1 seconds, passing transcript segment 2 and a PNG crop into the explanation request, and restoring paused playback at 2.1 seconds. Mobile reader width matched the viewport without horizontal overflow.

Fixed the reader shell expanding beyond the viewport: the reader now owns vertical scrolling, and changing pages scrolls back to the top while retaining the header.

The live explanation service returned an expired API key error. Its error and retry state were verified. Successful-response rendering was checked separately with a labeled browser-side test response; this does not verify live model answers. The production build and nine focused tests passed afterward.


PDF pages scroll continuously in a single document. The page indicator and saved reading position follow the visible page. Only nearby pages render their canvas and text layers, keeping long documents manageable. Selecting a passage pins the question to that passage's page even when the reader scrolls onward. The PDF has no Previous/Next requirement; section navigation remains for non-PDF sources.
