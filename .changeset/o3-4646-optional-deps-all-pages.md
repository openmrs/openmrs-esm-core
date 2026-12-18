---
'@openmrs/esm-app-shell': patch
---

(fix) Register feature flags for optional backend dependencies on every page of the backend module list (O3-4646). The app shell only read the first page of `/module`, so a frontend module's optional dependency on a backend module listed on a later page never turned on its feature flag. It now loads every page with `openmrsFetchAll`.
