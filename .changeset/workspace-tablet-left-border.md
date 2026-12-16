---
'@openmrs/esm-styleguide': patch
---

(fix) Stop drawing the workspace's left border on tablet and phone. The border separates the workspace from the page beside it on desktop, but below desktop width the workspace fills the screen, so the border showed as a grey line down the left edge of every workspace. It now only applies on desktop, as it did before workspace v2.
