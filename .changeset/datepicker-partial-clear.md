---
'@openmrs/esm-styleguide': patch
---

Fix OpenmrsDatePicker keeping the old date when the user clears part of it. onChange now receives undefined while a segment is empty and the date again once it is complete.
