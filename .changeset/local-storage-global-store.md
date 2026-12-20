---
'@openmrs/esm-state': minor
'@openmrs/esm-api': patch
---

(feat) `createGlobalStore` and `getGlobalStore` accept `'localStorage'` as a storage type, so a store's state can outlive the browser tab. The state is kept per signed-in user: it is loaded once the session is known and reset when the user signs out, so nothing carries over between users on a shared workstation. `'none'` and `'sessionStorage'` are unchanged and `'none'` is still the default.
