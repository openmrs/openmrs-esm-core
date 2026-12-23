---
'@openmrs/esm-react-utils': patch
'@openmrs/esm-framework': patch
---

(fix) `useFhirPagination` returns an empty list and a page size of 0 when a search matches nothing, instead of `undefined` and `NaN`.
