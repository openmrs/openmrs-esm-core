---
'@openmrs/esm-omnibar-app': patch
---

Fix five omnibar bugs. Hyphenated numeric patient IDs such as `12345-6` now count as identifiers, so scanning one in a chart opens the patient. Chart lookup and Query results no longer drop values past fhir2's first page of 10. An extension whose `scopes` isn't a list is skipped instead of breaking the whole omnibar. Results from an idle report can no longer be highlighted or opened. The other-patient check now reads a link the way `navigate()` acts on it.
