---
'@openmrs/esm-state': minor
---

(feat) `createGlobalStore` and `getGlobalStore` accept `'localStorage'` as a storage type, so a store's state can outlive the browser tab. `'none'` and `'sessionStorage'` are unchanged and `'none'` is still the default.
