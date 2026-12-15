---
'@openmrs/esm-app-shell': major
'@openmrs/esm-navigation': patch
'@openmrs/esm-react-utils': patch
'@openmrs/esm-styleguide': patch
openmrs: major
---

(BREAKING) Don't require rebuilding the app shell scripts in openmrs build

Previously, `openmrs build` would re-run the full rspack build of the app shell
primarily in order to interpolate values from the build configuration into the
index.html, which was built by the html-webpack-plugin. Instead, this shifts
to using a script which runs the same template interpolation logic, but which
isn't wrapped in a bundler plugin. This allows us to separate the "create a 
distribution-specific index.html" from "building the app shell".

This is marked as a breaking change only because previously an implementation
could have patched or extended the rspack setup to modify the index.html and
any such customizations would no longer work. This is extremely uncommon.

For the most part, this should actually speed up distribution builds. A "build"
step is still required but now the "build" step is simply interpolating the
values into index.html. This has the side-effect of ensuring that we are always
running the shipped app shell scripts, which should prevent issues from
accidentally requiring newer versions of libraries and breaking in CI.
