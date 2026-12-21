---
'@openmrs/esm-implementer-tools-app': patch
---

(fix) Check the installed optional backend dependencies of frontend modules that declare no required backend dependencies. The Backend modules tab listed these frontend modules without any dependencies, so an installed backend module with an unsupported version went unreported.
