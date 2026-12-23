---
'@openmrs/esm-utils': patch
---

(fix) Build the date in `formatPartialDate` from the start of the day instead of the current time of day, so a date-only value no longer depends on when it is formatted.
