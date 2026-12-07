# Camera Intelligence Platform — Full System Design Package

**Document set:** System Design & Workflow Specification v1.0  
**Architecture status:** Provisional Architecture Baseline v1.0  
**Purpose:** Product, system, workflow, data, API, security, deployment, testing and repository design for implementation agents and human engineers.

## Read in this order

1. `01_PRODUCT_AND_SCOPE.md`
2. `02_SYSTEM_CONTEXT_AND_ARCHITECTURE.md`
3. `03_DOMAIN_AND_DATA_DESIGN.md`
4. `04_WORKFLOW_DESIGN.md`
5. `05_API_AND_EVENT_CONTRACTS.md`
6. `06_TASK_PACK_RUNTIME.md`
7. `07_SECURITY_PRIVACY_AND_THREAT_MODEL.md`
8. `08_STORAGE_AND_OFFLINE_DESIGN.md`
9. `09_DEPLOYMENT_AND_RUNTIME.md`
10. `10_REPOSITORY_FOLDER_STRUCTURE.md`
11. `11_UI_INFORMATION_ARCHITECTURE.md`
12. `12_NON_FUNCTIONAL_REQUIREMENTS.md`
13. `13_TEST_STRATEGY_AND_ACCEPTANCE.md`
14. `14_IMPLEMENTATION_ROADMAP.md`
15. `15_OPEN_DECISIONS_AND_RESEARCH_REGISTER.md`

## Important status distinctions

- **Baseline:** a direction already accepted provisionally.
- **Design proposal:** detailed design recommended for implementation, still subject to repository audit and POC validation.
- **POC gate:** must be tested on actual hardware before being treated as proven.
- **Deferred:** intentionally not part of the initial implementation.

This package is not a claim that all technologies have been validated on the user's exact Mac/mobile/browser combination. It does not authorize paid services, cloud uploads, paid datasets or card-required infrastructure.

## Target hardware and budget

Initial target: Apple-silicon MacBook Air M5, 16 GB unified memory, 512 GB SSD, with at least one mobile capture device. Core workflows must remain usable on local hardware and free/open-source tooling. Do not assume a discrete GPU, always-on cloud node or paid relay.

## How to apply this package

1. Audit the actual repository before creating files or moving code.
2. Compare current repository reality against this design.
3. Record deviations and decisions.
4. Implement the first vertical slice only: local node health + camera capture + evidence ingest.
5. Complete POC-01 and POC-02 before broadening the product.
6. Keep the design docs updated as implementation evidence changes the baseline.
