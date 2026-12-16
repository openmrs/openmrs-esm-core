---
'@openmrs/esm-styleguide': patch
---

(fix) Remove styleguide overrides that have no effect. The tooltip `z-index: 0` rule for open modals never matched O3 modals, which don't add the `cds--body--with-modal-open` class, and Carbon already layers tooltips correctly in its own modals. The flipped overflow menu background and the data table container's `position: relative` repeated Carbon's own values. Two duplicated data table rules are merged into the blocks they repeated.
