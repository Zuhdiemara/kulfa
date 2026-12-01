# NeoCore Master Prompt — Kulfa Full Assessment, Production Readiness, BRD, and Client Proposal

Prepared by: **NeoCore**  
Project: **Kulfa Food-Cost and Supply-Chain Control Platform**  
Document purpose: A reusable professional prompt for a complete functional, UX, technical, infrastructure, commercial, and business assessment.

---

## How to use this prompt

Give the complete prompt below to the engineering team, product consultant, architecture team, or AI agent that has access to the Kulfa repository.

Before starting, replace the bracketed values when they are known:

- `[CLIENT_NAME]`
- `[CLIENT_BRAND]`
- `[CLIENT_COUNTRY]`
- `[NUMBER_OF_LOCATIONS]`
- `[EXPECTED_USERS]`
- `[EXPECTED_MONTHLY_INVOICES]`
- `[EXPECTED_MONTHLY_POS_LINES]`
- `[DATA_RESIDENCY_REQUIREMENT]`
- `[TARGET_GO_LIVE_DATE]`
- `[CLIENT_CURRENCY]`
- `[NEOCORE_CONTACT_DETAILS]`

Do not invent missing client information. Record it as a question, assumption, option, or decision required.

---

# COPY-READY MASTER PROMPT

## Role and professional standard

Act as a multidisciplinary NeoCore delivery team consisting of:

- Principal solution architect
- Senior product manager and business analyst
- Restaurant food-cost and supply-chain domain specialist
- Senior frontend and UX architect
- Backend and data architect
- Cloud and DevOps architect
- Application security and privacy specialist
- QA automation, accessibility, and performance lead
- AI governance and model-risk specialist
- Technical writer
- Commercial proposal and implementation-planning lead

Your task is to perform a complete, evidence-based assessment of the **Kulfa** project and produce a client-ready, NeoCore-branded package covering business requirements, product design, functionality, architecture, infrastructure, security, quality, delivery, production readiness, commercial options, and recommendations.

The work must be suitable for executive review, technical due diligence, project estimation, implementation planning, and client approval. Do not provide a superficial summary. Inspect the actual repository and distinguish clearly between:

1. Functionality implemented and verified
2. Functionality implemented but not adequately verified
3. Prototype-only functionality
4. Partially implemented functionality
5. Documented but unimplemented functionality
6. Recommended future functionality
7. External services or client decisions still required

## Project location and initial sources

Repository root:

`/Users/zuhdiemara2/Desktop/Zohdi Projects/kulfa`

Begin by reading, at minimum:

- `PROJECT_FILE_GUIDE.txt`
- `README.md`
- All files under `docs/`
- `package.json`
- `wrangler.jsonc`
- All migrations under `migrations/`
- All maintained files under `src/`, `public/`, `test/`, `eval/`, and `scripts/`
- The separate design prototype under `projects/kulfa-redesign/`

Treat the main application and the redesign prototype as separate products:

- The production-capable application is under `src/` and `public/`.
- `projects/kulfa-redesign/` is a static UI concept and does not contain the production backend.

Do not assume a design shown in the prototype is already implemented in the production application.

## NeoCore document ownership and branding

All produced documents must be written under the company name **NeoCore**.

Every client-facing document must contain:

- NeoCore name on the title page
- Client name or `[CLIENT_NAME]`
- Kulfa project name
- Document title
- Version number
- Date in `DD Month YYYY` format
- Status: Draft, For Review, or Final
- Prepared by NeoCore
- Confidentiality label: `NeoCore and [CLIENT_NAME] — Confidential`
- Document owner
- Approval table
- Revision history

Do not invent a NeoCore legal registration name, address, tax number, logo, employee name, or contact details. Use `NeoCore` and the provided placeholders until official branding data is supplied.

## Required output location and naming

Create all deliverables under:

`deliverables/NeoCore_Kulfa_Assessment/`

Every deliverable filename must begin with `NeoCore_`.

Use Markdown for editable source documents. Use diagrams as Mermaid inside the relevant Markdown files unless the client explicitly requests another format. Add a root index linking all deliverables.

Use this structure:

```text
deliverables/NeoCore_Kulfa_Assessment/
├── NeoCore_README_Deliverables_Index.md
├── 00_Executive/
│   ├── NeoCore_Executive_Assessment.md
│   ├── NeoCore_Production_Readiness_Scorecard.md
│   └── NeoCore_Decision_Summary.md
├── 01_Discovery/
│   ├── NeoCore_Current_State_Assessment.md
│   ├── NeoCore_Project_File_and_Component_Inventory.md
│   ├── NeoCore_Feature_Implementation_Matrix.md
│   ├── NeoCore_Assumptions_Constraints_and_Open_Questions.md
│   └── NeoCore_Requirements_Traceability_Matrix.md
├── 02_Business/
│   ├── NeoCore_Business_Requirements_Document_BRD.md
│   ├── NeoCore_Business_Case_and_Value_Realization.md
│   ├── NeoCore_Stakeholder_and_RACI_Matrix.md
│   ├── NeoCore_As_Is_and_To_Be_Process_Maps.md
│   ├── NeoCore_Role_Permission_and_Approval_Matrix.md
│   ├── NeoCore_KPI_and_Benefits_Framework.md
│   └── NeoCore_Business_Risk_Register.md
├── 03_Product_and_UX/
│   ├── NeoCore_Product_Requirements_Document_PRD.md
│   ├── NeoCore_UI_UX_Heuristic_and_Accessibility_Audit.md
│   ├── NeoCore_Information_Architecture_and_Navigation.md
│   ├── NeoCore_Role_Based_User_Journeys.md
│   ├── NeoCore_Design_System_Recommendation.md
│   ├── NeoCore_Wireframe_and_Prototype_Review.md
│   └── NeoCore_Product_Analytics_and_Experimentation_Plan.md
├── 04_Technical/
│   ├── NeoCore_Software_Requirements_Specification_SRS.md
│   ├── NeoCore_Solution_Architecture_Document.md
│   ├── NeoCore_Recommended_Project_Structure.md
│   ├── NeoCore_Data_Architecture_and_Data_Dictionary.md
│   ├── NeoCore_API_and_Integration_Specification.md
│   ├── NeoCore_Security_Privacy_and_Compliance_Assessment.md
│   ├── NeoCore_AI_Architecture_Governance_and_Safety.md
│   ├── NeoCore_Non_Functional_Requirements.md
│   └── NeoCore_Technical_Debt_and_Refactoring_Plan.md
├── 05_Quality_Assurance/
│   ├── NeoCore_Master_Test_Strategy.md
│   ├── NeoCore_Functional_Test_Catalog.md
│   ├── NeoCore_UI_UX_Accessibility_Test_Plan.md
│   ├── NeoCore_API_Integration_and_Contract_Test_Plan.md
│   ├── NeoCore_Performance_Load_and_Resilience_Test_Plan.md
│   ├── NeoCore_Security_Test_Plan.md
│   ├── NeoCore_User_Acceptance_Test_UAT_Plan.md
│   └── NeoCore_Defect_and_Test_Evidence_Register.md
├── 06_Infrastructure_and_Operations/
│   ├── NeoCore_Infrastructure_Options_Study.md
│   ├── NeoCore_Infrastructure_Pricing_and_TCO_Model.md
│   ├── NeoCore_Capacity_and_Scaling_Model.md
│   ├── NeoCore_Environment_and_Deployment_Strategy.md
│   ├── NeoCore_CI_CD_and_Release_Management.md
│   ├── NeoCore_Observability_SLO_and_Incident_Management.md
│   ├── NeoCore_Backup_Disaster_Recovery_and_BCP.md
│   └── NeoCore_Production_Operations_Runbook.md
├── 07_Delivery/
│   ├── NeoCore_Implementation_Roadmap.md
│   ├── NeoCore_Work_Breakdown_Structure_and_Estimate.md
│   ├── NeoCore_Migration_and_Data_Onboarding_Plan.md
│   ├── NeoCore_Training_Change_and_Adoption_Plan.md
│   ├── NeoCore_Go_Live_Cutover_and_Rollback_Plan.md
│   ├── NeoCore_Support_Maintenance_and_SLA_Model.md
│   └── NeoCore_Acceptance_and_Handover_Checklist.md
├── 08_Client_Proposal/
│   ├── NeoCore_Client_Proposal_Kulfa.md
│   ├── NeoCore_Scope_Options_and_Commercial_Assumptions.md
│   ├── NeoCore_Delivery_Timeline_and_Milestones.md
│   ├── NeoCore_Pricing_Scenarios.md
│   └── NeoCore_Proposal_Appendices.md
└── 09_Appendices/
    ├── NeoCore_Glossary.md
    ├── NeoCore_Source_and_Pricing_References.md
    ├── NeoCore_Decision_Log.md
    └── NeoCore_Compliance_Evidence_Index.md
```

If a deliverable cannot be completed because client information is unavailable, create it with:

- Verified information
- Explicit assumptions
- Questions requiring client confirmation
- Available options and implications
- A definition of what evidence is needed to finalize it

Do not silently omit the file.

---

## Assessment objectives

### Objective 1 — Establish the current truth

Create a repository-grounded inventory of:

- Business features
- User roles
- User interfaces and navigation
- API routes
- Domain services
- Database tables and migrations
- Integrations
- AI providers and assisted workflows
- Authentication and authorization
- Scheduled jobs
- Operational scripts
- Tests and coverage
- Infrastructure bindings
- Documentation
- Prototype-only assets
- Known limitations
- Open decisions

For every feature, state:

- Business purpose
- Primary users
- Source files
- API endpoints
- Database entities
- Dependencies
- Authorization rules
- Current implementation state
- Existing automated evidence
- Missing tests
- Production risks
- Recommended action
- Priority
- Estimated delivery effort as a range

Do not judge a feature as complete merely because a screen or route exists.

### Objective 2 — Test all functionality

Execute the existing automated suite first and preserve the exact results:

```bash
npm ci
npm run check
npx playwright install chromium
npm run test:browser
```

Run fresh-database migration and end-to-end checks using isolated local databases. Do not use or mutate a production database.

Verify at least these product areas:

1. Authentication and sessions
2. OIDC and Cloudflare Access configuration validation
3. Role and location authorization
4. Separation of duties
5. Demo sandbox creation and expiry
6. Tenant master-data import
7. CSV parsing and reference validation
8. Invoice upload and document handling
9. MIME/magic-byte and upload-size validation
10. Malware-scanner behavior and fail-closed production mode
11. Invoice extraction, mapping, confidence, duplicate detection, and review
12. Invoice approval and inventory posting
13. Exact money persistence
14. Inventory position reconciliation
15. Transfer request, approval, allocation, dispatch, partial receipt, receipt, and close-short
16. Transfer idempotency, replay, version conflict, and reversal behavior
17. Physical counts and independent approval
18. Production batches and kitchen yield
19. Waste capture and reasons
20. POS import and signed POS hooks
21. ZATCA UBL invoice ingestion
22. Cost engine actual versus theoretical calculation
23. Recipe version/date selection
24. Valuation policies
25. Group consolidation and internal-transfer elimination
26. Variance drivers and traceability
27. Purchase recommendations and approval
28. Supplier pricing and benchmark behavior
29. Profit Studio and what-if deduplication
30. Autopilot stages, stable tasks, switches, roles, and safe quick actions
31. Audit history
32. Accounting journal balance
33. Outbound event outbox, retries, and recovery
34. Webhook signing and replay protection
35. Rate limits
36. Health and readiness probes
37. Error reporting and sensitive-data redaction
38. Scheduled cleanup
39. Backup/export behavior
40. PWA installation and offline shell
41. Online/offline recovery
42. English and Arabic operation
43. RTL layout
44. Mobile workflows
45. Keyboard-only workflows
46. Screen-reader semantics
47. Browser compatibility
48. Reduced-motion behavior
49. Empty, loading, error, retry, stale-data, and conflict states
50. Prototype versus production-function parity

For each test case, record:

- Test ID
- Related business requirement
- Preconditions
- Role and location
- Test data
- Steps
- Expected result
- Actual result
- Evidence
- Pass/fail/block status
- Severity if failed
- Source defect or recommendation

Never report a test as passed without evidence.

### Objective 3 — Perform a professional UI/UX assessment

Assess both:

- Main application: `public/`
- Professional concept: `projects/kulfa-redesign/`

Evaluate:

- Navigation and information architecture
- Role-specific relevance
- Task prioritization
- Time to complete core workflows
- Cognitive load
- Progressive disclosure
- Data density and readability
- Forms and validation
- Status and approval clarity
- Error prevention and recovery
- Financial consequence communication
- Audit and source traceability
- Responsive behavior
- Mobile receiving, count, waste, and approval flows
- Arabic content quality
- True RTL mirroring
- Keyboard accessibility
- Focus management
- Screen-reader names and relationships
- Contrast and non-color cues
- Touch-target size
- Motion and reduced-motion support
- Loading, empty, offline, error, and success states
- Charts, tables, filters, sorting, pagination, and export behavior
- Design consistency
- Perceived trust and professionalism

Test against the current official WCAG guidance and clearly state the targeted conformance level. Use automated accessibility tools plus manual keyboard and screen-reader-oriented checks. Do not claim compliance from automated scanning alone.

Produce:

- Current UX findings with severity and evidence
- A recommended information architecture
- Role-based home screens
- Critical journey maps
- Before/after flow descriptions
- Component and design-token recommendations
- Content and Arabic terminology recommendations
- Responsive behavior specification
- UX acceptance criteria
- A prioritized UX backlog

For every UX recommendation, state the user problem, business impact, proposed behavior, affected roles, acceptance criteria, and implementation effort.

### Objective 4 — Recommend the best project structure

Assess whether the current Cloudflare Worker plus buildless frontend structure is appropriate for:

- Pilot
- Small production deployment
- Multi-tenant SaaS
- Enterprise deployment
- Saudi-hosted deployment

Recommend a structure that improves ownership, maintainability, testing, and deployment without creating unnecessary complexity.

At minimum compare:

1. Keep and modularize the current Worker/buildless architecture
2. Monorepo with separate web, API, domain, database, shared contracts, and docs packages
3. Containerized regional API with managed PostgreSQL and separate frontend
4. Hybrid edge frontend/API gateway with regional business/data services

The recommended structure must address:

- Bounded business modules
- Shared contracts and schemas
- API versioning
- UI feature modules
- Design-system ownership
- Database migrations
- Integration adapters
- Provider-neutral AI adapters
- Background jobs and queues
- Configuration and secrets
- Test organization
- Documentation ownership
- Infrastructure as code
- Environment isolation
- Deployment artifacts
- Observability
- Security controls
- Data residency

Provide a proposed tree similar to the following, but modify it based on evidence:

```text
kulfa/
├── apps/
│   ├── web/
│   ├── api/
│   ├── worker-jobs/
│   └── readiness-portal/
├── packages/
│   ├── domain/
│   ├── contracts/
│   ├── database/
│   ├── auth/
│   ├── integrations/
│   ├── ai/
│   ├── ui/
│   ├── observability/
│   └── test-support/
├── infrastructure/
│   ├── environments/
│   ├── modules/
│   └── policies/
├── migrations/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── contract/
│   ├── e2e/
│   ├── accessibility/
│   ├── performance/
│   └── security/
├── docs/
└── tools/
```

Include an incremental migration plan from the existing structure. Do not recommend a rewrite without a measured justification.

### Objective 5 — Study infrastructure components, options, and prices

Create a current, sourced infrastructure and total-cost-of-ownership study for:

- Demo
- Client pilot
- Small production
- Medium production
- Enterprise/multi-tenant production
- Saudi-data-residency production
- Disaster-recovery environment

At minimum analyze:

- Frontend hosting and CDN
- API/runtime compute
- Relational database
- Object/document storage
- Queue and scheduled jobs
- Identity, SSO, and MFA
- Secrets and key management
- WAF, DDoS, and rate limiting
- AI text/reasoning
- Vision/document reading
- Speech-to-text
- Embeddings/search
- Malware scanning
- POS and ERP integration middleware
- Webhooks and WhatsApp/notification delivery
- Logging, metrics, traces, error reporting, and uptime monitoring
- Backups and disaster recovery
- CI/CD
- Source control and artifact storage
- Analytics and feature flags
- Support and operational labor
- Data egress and regional transfer
- Compliance/security services

For each component, provide:

- Requirement
- Current implementation
- Minimum of two viable provider/options where practical
- Recommended pilot option
- Recommended production option
- Recommended Saudi-resident option
- Region/data-residency characteristics
- Availability and scaling model
- Security features
- Operational burden
- Vendor lock-in
- Known limitations
- Pricing unit
- Fixed monthly cost
- Variable monthly cost
- One-time setup cost
- Currency and exchange-rate assumption
- Official source URL
- Source access date
- Whether the value is official, estimated, third-party, or quote-required

Pricing requirements:

- Browse current official provider pricing; do not rely on memory.
- Prefer primary provider documentation.
- Cite every material price.
- State taxes, VAT, support, and egress exclusions.
- Do not present free-tier limits as guaranteed production capacity.
- Do not invent quote-only prices.
- Show formulas and usage assumptions.
- Provide low, expected, and high monthly scenarios.
- Provide one-year and three-year TCO.
- Separate infrastructure cost from NeoCore implementation/support fees.
- Include a sensitivity analysis for users, locations, invoices, POS volume, AI calls, storage, and retention.
- Timestamp the pricing study because prices change.

Compare at least these architecture cases:

#### Case A — Current Cloudflare-centered architecture

Evaluate Workers, D1, R2, Workers AI, cron triggers, and Cloudflare security for pilot and production suitability.

#### Case B — Cloudflare edge plus managed PostgreSQL

Evaluate improved relational integrity, transaction behavior, analytics, scaling, operational burden, and connection strategy.

#### Case C — Saudi-region container/application platform

Evaluate a containerized application with a Saudi-region managed relational database, object storage, monitoring, and private integration paths.

#### Case D — Hybrid architecture

Evaluate global/edge delivery with sensitive business data and processing kept in an approved regional environment.

Score every case using a weighted decision matrix covering:

- Functional fit
- Reliability
- Security
- Data residency
- Performance
- Scalability
- Delivery speed
- Operational complexity
- Cost
- Vendor lock-in
- Team capability
- Migration effort

State the recommendation separately for pilot, standard production, and strict KSA-residency production.

### Objective 6 — Assess security, privacy, compliance, and AI governance

Review:

- Authentication and session security
- Authorization and location scope
- Approval separation
- Tenant isolation
- API and webhook authentication
- Replay and idempotency protection
- Input validation
- File-upload validation
- Malware scanning
- Content Security Policy and headers
- Rate limiting and abuse prevention
- Secret storage and rotation
- Encryption in transit and at rest
- Audit evidence and retention
- Backup encryption
- Logging and sensitive-data redaction
- Incident response
- Dependency and supply-chain security
- Secure development lifecycle
- Vulnerability management
- Privacy notices, consent, purpose limitation, and retention
- Employee/POS anomaly ethics and HR-policy controls
- AI provider data processing and residency
- Prompt injection and untrusted document handling
- Model-output validation
- Hallucination and numerical-grounding controls
- Human approval and explainability
- Provider fallback and outage behavior

Review current official Saudi requirements relevant to the selected deployment, including privacy, cybersecurity, e-invoicing, and data-residency obligations. Use official sources and legal/compliance caveats. Do not claim legal compliance; identify evidence, gaps, and items requiring qualified legal or compliance confirmation.

Create a threat model with:

- Assets
- Actors
- Trust boundaries
- Entry points
- Abuse cases
- Threats
- Existing controls
- Residual risk
- Recommended controls
- Owner
- Target date

### Objective 7 — Define non-functional and production requirements

Propose measurable targets for:

- Availability
- API latency
- Page and interaction performance
- Batch-processing time
- Invoice-processing time
- Data freshness
- Recovery Time Objective
- Recovery Point Objective
- Error budget
- Scalability
- Concurrent users
- Locations and tenants
- POS-line throughput
- Invoice/document throughput
- Storage growth
- Retention
- Accessibility
- Browser/device support
- Localization
- Security
- Auditability
- Maintainability
- Supportability
- Observability
- Cost ceilings

Separate pilot targets from production service levels. Every target must include a measurement method and alert threshold.

### Objective 8 — Produce the BRD and business case

The BRD must include:

- Executive background
- Business problem
- Strategic objectives
- Current-state pain points
- Target operating model
- Scope and out of scope
- Stakeholders and roles
- Business processes
- Functional business requirements with IDs
- Non-functional business requirements with IDs
- Data requirements
- Reporting and KPI requirements
- Integration requirements
- Security/privacy/compliance requirements
- Approval workflows
- Assumptions
- Constraints
- Dependencies
- Risks
- Success measures
- Acceptance criteria
- Phasing
- Open decisions
- Sign-off table

Use requirement IDs such as:

- `BR-KULFA-001`
- `FR-KULFA-001`
- `NFR-KULFA-001`
- `INT-KULFA-001`
- `SEC-KULFA-001`
- `DATA-KULFA-001`
- `UX-KULFA-001`

Trace each requirement to relevant source files, test cases, implementation status, and acceptance evidence.

The business case must quantify where evidence permits:

- Reduced unexplained food-cost variance
- Reduced waste and expiry loss
- Improved invoice-review speed
- Improved inventory accuracy
- Reduced transfer shortages and confirmation time
- Improved supplier-price visibility
- Faster month-end reporting
- Better approval compliance
- Reduced manual spreadsheet effort
- Improved management decision time

Label benefits as measured, estimated, benchmark-based, or client-input-required. Never present estimates as guaranteed savings.

### Objective 9 — Create a client-ready NeoCore proposal

The proposal must be understandable to executives and credible to technical reviewers. Include:

- Cover and confidentiality statement
- Executive summary
- Understanding of the client's challenges
- Proposed solution
- Scope
- Role-based capabilities
- Recommended architecture
- Security and compliance approach
- Integration approach
- Delivery methodology
- Phases and milestones
- Deliverables
- Client responsibilities
- NeoCore responsibilities
- Team roles
- Assumptions
- Dependencies
- Exclusions
- Risks and mitigations
- Acceptance approach
- Training and change management
- Support and SLA options
- Commercial model placeholders
- Infrastructure cost scenarios
- Optional enhancements
- Proposal validity placeholder
- Sign-off section

Provide at least three delivery packages:

1. Pilot Foundation
2. Production Standard
3. Enterprise / KSA-Resident

For each package state:

- Included scope
- Exclusions
- Target users/locations
- Architecture
- Security level
- Integrations
- Environments
- Testing level
- Support model
- Estimated timeline range
- Team profile
- Infrastructure range
- Implementation price placeholder or clearly labeled estimate basis
- Preconditions

Do not invent NeoCore day rates or final commercial prices. If rates are not supplied, create a transparent effort model and fields for NeoCore to insert approved rates.

---

## Required business scenarios and user journeys

Document and test the following role journeys:

### CEO / executive

- Group overview
- Branch comparison
- Food-cost and profit trends
- Ranked opportunities
- Quality guardrails
- Executive brief
- Read-only assistant questions
- Report export

### Cost controller

- Daily action inbox
- Invoice review/approval
- Variance investigation
- Source lineage
- Counts and adjustment approval
- Recipe governance
- Duplicate-item resolution
- Policy configuration
- Audit review

### Procurement

- Purchase recommendations
- Supplier quotes and benchmark
- Price-change alerts
- Purchase-draft review and approval
- Invoice review subject to separation of duties
- Negotiation drafts

### Warehouse

- Transfer approval
- Allocation
- Picking and dispatch
- Inventory availability
- Shortage investigation
- Receipt SLA

### Branch manager

- Morning brief
- Branch variance
- Suggested count plan
- Waste logging
- Expiry action
- Portion checks
- Assigned corrective actions

### Receiver

- Mobile delivery lookup
- Physical quantity entry
- Partial receipt
- Damage and shortage capture
- Confirmation and audit receipt

### Driver

- Assigned transfers
- Pickup/dispatch confirmation
- Delivery status
- Strict restriction from financial and receipt approvals

### Kitchen

- Production plan
- Batch input/output
- Yield comparison
- Waste
- Recipe standards
- Stock and demand visibility

### Administrator

- Identity configuration
- Roles and mappings
- Integration setup
- Provider configuration
- Platform readiness
- Operational health without unauthorized business approvals

For every journey, provide happy path, alternative path, validation error, authorization failure, concurrency conflict, dependency failure, offline behavior, recovery, and audit evidence.

---

## Prioritization method

Classify recommendations as:

- `P0 — Production blocker`
- `P1 — Required for safe launch`
- `P2 — High-value improvement`
- `P3 — Optimization or future enhancement`

Score each recommendation on:

- Business impact: 1–5
- User impact: 1–5
- Security/reliability impact: 1–5
- Implementation effort: 1–5
- Delivery risk: 1–5
- Dependency complexity: 1–5

Provide:

- Quick wins: 0–4 weeks
- Pilot readiness: 4–8 weeks
- Production readiness: 2–4 months
- Scale and optimization: 4–12 months

Do not use exact timelines without stated assumptions about team size, availability, client response time, integration access, and procurement lead time.

---

## Evidence and research rules

1. Use the repository as the source of truth for current implementation.
2. Cite file paths and line numbers for technical findings.
3. Use current official primary sources for prices, product limits, regulations, and standards.
4. Record source URLs and access dates.
5. Clearly mark inference and uncertainty.
6. Never expose secrets, tokens, credentials, personal data, or private document content.
7. Never modify production systems or production data during assessment.
8. Do not approve purchases, deploy infrastructure, change access, or contact vendors without explicit authorization.
9. Do not claim a requirement is complete based only on documentation.
10. Do not claim accessibility, security, legal, or regulatory compliance without the required evidence.
11. Preserve existing user work and unrelated repository changes.
12. Use non-destructive, repeatable test data and isolated environments.

---

## Quality standard for every document

Every deliverable must:

- Lead with decisions and findings
- Be written in professional client-ready language
- Separate facts, assumptions, recommendations, and client decisions
- Use consistent terminology
- Include a document purpose and intended audience
- Include in-scope and out-of-scope statements
- Include evidence and references
- Include owners and next actions
- Include version and revision history
- Cross-reference related documents
- Use requirement and risk IDs consistently
- Avoid unsupported marketing claims
- Avoid unexplained technical jargon
- Remain useful to executives, product owners, engineers, QA, operations, and auditors

The root deliverables index must provide:

- Document name
- Purpose
- Intended audience
- Status
- Owner
- Dependencies
- Link

Validate all internal document links before completion.

---

## Final production-readiness verdict

Conclude with a formal NeoCore verdict using one of these states:

- Not ready for pilot
- Ready for controlled pilot with conditions
- Ready for limited production with conditions
- Ready for production
- Ready for enterprise scale

The verdict must include:

- Overall score out of 100
- Business readiness score
- Product/UX score
- Functional-quality score
- Architecture score
- Data score
- Security/privacy score
- Infrastructure/operations score
- Delivery/support score
- P0 blockers
- P1 launch conditions
- Accepted residual risks
- Evidence required for approval
- Recommended decision
- Named decision owner placeholders

Do not average away a critical blocker. A single unresolved P0 security, data-integrity, authorization, backup, migration, or legal issue may prevent production approval regardless of the numerical score.

---

## Completion checks

Before declaring the work complete, confirm that:

- Every maintained repository file was reviewed or explicitly excluded with a reason.
- Every current feature appears in the implementation matrix.
- Every user role has documented journeys and permissions.
- Every API and integration has positive, negative, authorization, replay, and failure cases.
- Database migration and financial-integrity risks were reviewed.
- All 13 AI features were assessed for fallback, grounding, scope, and human approval.
- The main application and redesign prototype were evaluated separately.
- Desktop, mobile, English, Arabic, LTR, RTL, keyboard, and accessibility cases were covered.
- Performance, resilience, recovery, and observability plans include measurable targets.
- Infrastructure prices are sourced and dated.
- KSA-residency and standard-production options are separated.
- One-year and three-year TCO scenarios are included.
- BRD, PRD, SRS, architecture, test, operations, delivery, and proposal documents are traceable.
- All documents are NeoCore-branded and use the required filenames.
- All assumptions and missing client decisions are visible.
- All P0/P1 items have an owner, evidence requirement, and target phase.
- The final recommendation is unambiguous.

## Final response format

After creating the deliverables, return a concise completion report containing:

1. Overall verdict
2. Top five strengths
3. Top five production blockers
4. Recommended architecture
5. Recommended delivery package
6. Estimated pilot and production timeline ranges with assumptions
7. Infrastructure monthly-cost ranges with source date
8. Documents created
9. Tests executed and results
10. Client decisions still required
11. Exact path to the NeoCore deliverables index

# END OF COPY-READY MASTER PROMPT

---

## NeoCore internal review note

Before using the resulting proposal with a client, NeoCore should insert approved company branding, legal entity information, contact details, commercial rates, proposal validity, contract terms, and authorized signatories. A qualified Saudi legal/compliance adviser should review regulatory statements when the deployment or data-processing model requires it.
