---
'@openmrs/esm-utils': patch
---

(fix) Reject impossible calendar dates in `isOmrsDateStrict` and `toDateObjectStrict` instead of rolling them into the following month.
