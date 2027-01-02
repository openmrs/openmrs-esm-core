---
'@openmrs/esm-api': patch
---

Add `_summary=data` to absolute FHIR next-page links in `openmrsFetch`, the same as relative FHIR paths, so later pages of `useFhirFetchAll` and `useFhirInfinite` leave out each resource's narrative. Requests with `_elements` are left alone, because the server rejects `_summary` combined with `_elements`.
