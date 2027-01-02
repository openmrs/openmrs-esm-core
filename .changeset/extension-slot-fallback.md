---
'@openmrs/esm-react-utils': minor
'@openmrs/esm-framework': minor
---

(feat) O3-6087: Add a `fallback` prop to `ExtensionSlot`. Its content is rendered when the slot has no extensions to render (after `select` has been applied), so that apps can show a message instead of an empty area. The `@openmrs/esm-framework` mocks render `fallback` as well.
