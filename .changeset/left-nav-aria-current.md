---
'@openmrs/esm-styleguide': patch
---

(fix) Mark the active left nav link with `aria-current="page"` and keep its single 4px bar. Dashboard links only set the `active-left-nav-link` class, so screen readers couldn't tell which page was current. Carbon also draws its own 3px current-page bar on any side nav link with `aria-current="page"`, which sat next to the left nav's 4px border, so stock management's left nav, which already sets `aria-current`, showed a 7px bar. Active left nav links now hide Carbon's bar and look the same as before.
