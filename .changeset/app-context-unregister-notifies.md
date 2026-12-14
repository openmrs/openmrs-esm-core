---
'@openmrs/esm-context': patch
---

(fix) O3-4413: Notify app context subscribers when a namespace is unregistered. `unregisterContext` deleted the namespace from the existing state object and returned that same object, so zustand skipped its listeners and `useAppContext` kept the old value after the owning component unmounted.
