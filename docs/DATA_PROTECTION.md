# Data protection (Saudi PDPL) pack

This is the working record a client's data protection officer (DPO) needs to approve Kulfa. It is not legal advice: every **decision** below is the client's, and items marked *(confirm with legal)* must be checked against the current Personal Data Protection Law, its Implementing Regulations and the Regulation on Personal Data Transfer outside the Kingdom. A draft amendment to the PDPL was published for consultation in October 2026 and is not final.

## 1. What Kulfa processes

Most Kulfa data is **business data**, not personal data: items, recipes, prices, suppliers (companies), stock, sales totals, invoices between companies.

| Data | Personal? | Purpose | Where it comes from | Kept |
|---|---|---|---|---|
| People with access: name, work email, role, locations, sign-in time, whether MFA was used | Yes | Access control, audit | Company identity provider | While employed + audit period |
| Audit trail: who did what and when | Yes (linked to people) | Accountability, fraud prevention, financial audit | Generated | Financial records period *(confirm: typically 10 years for accounting records)* |
| Supplier contacts: contact name, phone, email | Yes (individuals at suppliers) | Ordering, payments | Entered by purchasing | While the supplier is active + 2 years |
| Voice recordings for logging (optional feature) | Yes (voice) | Turning speech into a waste or receipt entry | Recorded by staff | Not stored: transcribed and discarded |
| Invoice images | Sometimes (a name or signature on paper) | Reading and keeping the original document | Uploaded | Financial records period |
| POS pattern data (cashier codes, voids, refunds) | Yes if codes map to people | Loss prevention | POS | **Off** until an HR policy is approved |
| Model prompts and answers | Possibly (if a question names a person) | Assistant answers | Typed by users | Not stored by Kulfa beyond usage counts; provider retention per contract |

Kulfa does not process special categories of data (health, religion, etc.), payment card data, or customer (diner) personal data.

## 2. Roles

- **Controller:** the client company (the restaurant group).
- **Processor:** the operator of the Kulfa service (neoCore or the hosting partner), under a data processing agreement.
- **Sub-processors:** the hosting provider; the AI providers configured in the provider chains; the error-reporting service if `SENTRY_DSN` is set; the WhatsApp provider if used. List the actual ones from the Platform screen (each provider shows where it processes data).

## 3. Decisions for the DPO

| # | Decision | Options | Effect in Kulfa |
|---|---|---|---|
| D1 | Where data is stored | Outside the Kingdom (Cloudflare) / inside the Kingdom (container path on OCI Riyadh or Google Cloud Dammam) | Hosting path in `docs/DEPLOYMENT.md` |
| D2 | AI processing location | In-Kingdom endpoint only / cross-border allowed for business documents / AI off | Provider chains; `COMPAT_IN_KINGDOM=true` only with evidence; `none` turns a capability off |
| D3 | Transfer basis for anything processed abroad *(confirm with legal)* | Adequacy decision / appropriate safeguards (standard contractual clauses, binding rules) / a documented exception | Recorded in section 5 |
| D4 | Voice logging | On / off | `SPEECH_CHAIN=none` turns it off |
| D5 | POS pattern analytics | Off (default) / on with an approved HR policy | Settings → POS patterns |
| D6 | Retention periods | Per the table in section 1 | Nightly retention job; audit kept |

## 4. Records of processing (template)

For each activity: name, purpose, legal basis *(confirm with legal: performance of contract and legitimate interest are the usual bases for workplace systems)*, categories of people and data, recipients, transfers, retention, security measures (see `docs/SECURITY.md`). The table in section 1 is the starting content.

## 5. Transfer assessment (if anything leaves the Kingdom)

For each recipient abroad: what data, why it is needed, the recipient's country and protection level, the safeguard used, the residual risk and how it is reduced (data minimisation: invoice images contain little personal data; questions to the assistant can be kept business-only; prompts carry engine facts, not personal records), and who approved it and when.

## 6. Rights of individuals

People can ask for access to, correction of, or deletion of their personal data. In Kulfa: the administrator can show a person's access record and audit entries (Audit screen, filter by person), correct their name or email in the identity provider, and remove access. Audit entries that are part of financial records are retained for the legal period and are not deleted on request *(confirm with legal)*.

## 7. Security measures

See `docs/SECURITY.md`: company sign-in with MFA, role and location access, encryption in transit (TLS) and at rest (provider-managed), signed integrations, malware scanning, audit trail, backups with monthly restore drills, separation of companies (tested on every build).

## 8. Incidents

1. Contain (see `docs/RUNBOOK.md → Incident response`) and preserve evidence.
2. Assess whether personal data was affected and the likely harm.
3. If required, notify the competent authority (SDAIA) without undue delay; the Implementing Regulations currently set **72 hours** from becoming aware *(confirm with legal)*. Notify affected people when the harm is likely to be serious.
4. Record the incident, the decision and the actions, whether or not it was notified.

## 9. Before go-live checklist

- [ ] D1–D6 decided and signed by the DPO
- [ ] Data processing agreement signed with the operator; sub-processor list attached
- [ ] Transfer assessment completed for every recipient abroad (or none abroad)
- [ ] Records of processing entered in the client's register *(confirm with legal whether registration with SDAIA's national register applies)*
- [ ] Retention periods configured and the audit period agreed with finance
- [ ] People told how their work data is used (internal notice)
