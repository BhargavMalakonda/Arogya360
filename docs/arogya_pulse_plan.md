# Arogya Pulse: build spec (agreed 28 Dec 2026)

## Product
- Customers: private hospitals and hospital networks. NGOs / CSR programmes as pilot partners.
- Sells: community health insights, hotspot investigation, contributor management.
- Data: contributor reports ONLY. Patient triage data is never read by Arogya Pulse.
- Wording: "potential emerging trend", never "outbreak" or "confirmed".

## Roles (custom claims: role, org_id). Separate from patient accounts.
| Role | Can | Cannot |
|---|---|---|
| platform_admin (founder) | create/disable hospitals, create hospital admin, set contributor limit, see usage counts | read report contents |
| hospital_admin | manage own contributors (up to limit), view own reports, hotspots, flag reports | see any other hospital |
| contributor | submit reports, answer flags on own reports | see hotspots or admin screens |

- health_official is removed.
- org_id always comes from the verified token, never from the request.
- Contributor limit default 5, enforced by the backend. Paid increases: later.
- Credentials: account is created with a random password that is never shown; the user sets their own through a password reset email.

## Report
pincode, category, case_count, reported_date, urgent_referral (yes | no | not_assessed),
org_id, uploader_uid, client_report_id, status (active | flagged | corrected | confirmed).
ESI level is no longer collected. All statuses except flagged count in totals; flagged shown separately.

## Hotspot rule (configurable per organisation, these are defaults)
- min_reports = 10 (number of reports)
- min_contributors = 2
- min_increase = 30% against the previous period of equal length
- min_previous = 5 reports, otherwise "Not enough history"
- Show report and case counts for BOTH periods.
- Show insufficient-data areas separately.
- Meeting the rule only marks an area "Needs review". The hospital admin decides:
  "Follow up" or "Dismissed".
- These are prototype values, not clinically validated.

## Screens
1. Overview: reporting activity, areas monitored, potential trends, contributor activity, recent updates
2. Community hotspots: map, period/category filters, selection, investigation
3. Contributors and reports: add, manage access, review, correct, data quality
4. Outreach planning: visible but LOCKED, "Coming soon" (future paid feature)

## Done when
- Two hospitals exist, each with its own contributors, both submitting reports.
- Each sees only its own data, including when API parameters or URLs are changed.
- Hotspot investigation works.

## Vision (not all built now)
Observe -> Investigate -> Plan -> Outreach -> Monitor
