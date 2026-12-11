---
'@openmrs/esm-omnibar-app': patch
---

Fix seven omnibar bugs. Hyphenated numeric patient IDs such as `12345-6` now count as identifiers, so scanning one in a chart opens the patient. Chart lookup and Query results now read every page of `$lastn`, instead of only fhir2's first page of 10. An extension whose `scopes` isn't a list is skipped instead of breaking the whole omnibar, and can't claim a command alias. Results from an idle report can no longer be highlighted or opened. The other-patient check now reads a link the way `navigate()` acts on it. A patient picked before the recents have loaded is still recorded as visited. The chart value flag labels, such as High and Low, can now be translated.
