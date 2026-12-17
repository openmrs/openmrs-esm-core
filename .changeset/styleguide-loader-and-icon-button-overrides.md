---
'@openmrs/esm-styleguide': patch
'@openmrs/esm-login-app': patch
---

(fix) Remove the styleguide overrides for inline loading spacing and icon-only ghost button padding. The inline loading override added an 8px margin before every spinner, on top of Carbon's 8px after it, so inline loaders sat indented from their container. Carbon's margin already flips sides in right-to-left languages. The icon-only override no longer did anything for real icon-only buttons, which Carbon gives no padding, but it removed the end padding from buttons that set their own. The navbar's change location button now sets its own padding, so it looks the same in left-to-right languages, and in right-to-left languages its icon no longer touches the button's edge.
