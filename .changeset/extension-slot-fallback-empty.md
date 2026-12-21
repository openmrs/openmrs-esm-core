---
'@openmrs/esm-react-utils': patch
'@openmrs/esm-framework': patch
---

(fix) O3-6087: `ExtensionSlot`'s `fallback` is now also rendered when every extension attached to the slot has loaded and rendered nothing, not only when no extensions are attached. Nothing is shown until all of the slot's extensions have loaded, so the fallback does not flash while the slot fills in. An extension that is still fetching data should render a loading indicator rather than `null`.
