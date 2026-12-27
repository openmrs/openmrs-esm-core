# openmrs-esm-omnibar-app

The omnibar is a search box in the top navbar. It opens with Ctrl/⌘K, or with "/" for a command. It finds patients, opens pages by name with `/go`, and, in a patient's chart, looks up that patient's values with `/lab` and shows them on a Query results page.

[Try the omnibar](https://o3-docs.openmrs.org/en-US/docs/configure-o3/try-the-omnibar/) explains how to enable the feature in one browser, copy patient search settings, and check what Enter opens inside and outside a chart.

Other apps add their own results and commands by registering a provider in `omnibar-providers-slot`. [`docs/provider-contract.md`](docs/provider-contract.md) describes the contract, and [`src/omnibar-contract/`](src/omnibar-contract/) has the types and helpers a provider needs.

The omnibar's design notes and history are in the archived [openmrs-esm-omnibar-app](https://github.com/openmrs/openmrs-esm-omnibar-app) repo.
