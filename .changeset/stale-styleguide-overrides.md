---
'@openmrs/esm-styleguide': patch
---

(fix) Remove styleguide overrides that have no effect. The tooltip `z-index: 0` rule for open modals never matched O3 modals, which don't add the `cds--body--with-modal-open` class, and Carbon already layers tooltips correctly in its own modals. The data table container's `position: relative` repeated Carbon's own value. The flipped overflow menu background matched Carbon's default layer colour, so it only made a difference inside a `Layer`: a flipped menu rendered into a `data-floating-menu-container` there now follows Carbon's contextual layer token, like an unflipped menu, instead of staying #f4f4f4. Two duplicated data table rules are merged into the blocks they repeated.
