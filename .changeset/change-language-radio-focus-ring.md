---
'@openmrs/esm-primary-navigation-app': patch
---

(fix) Stop the focus ring on the selected radio button in the change language modal from being clipped. The locale list scrolls inside its own container, which clips its content horizontally, and the ring drew past the container's edge. Each radio button now has a small padding at the start of the line, so the ring fits in both left-to-right and right-to-left languages.
