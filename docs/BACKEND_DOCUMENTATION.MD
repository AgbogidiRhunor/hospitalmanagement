# Rhudesi Hospital Management System — Backend Documentation

> **Scope.** Complete reference for the Django backend: architecture, configuration, data model, workflows, every HTTP endpoint, supporting code, and a prioritised list of defects found during the scan.
>
> **Baseline.** Generated from a full scan of `hospitalmanagement-main.zip` (the repository snapshot you uploaded). Features that were delivered afterwards as patch files and are **not** in that snapshot (AI cart, persistent accountant tabs, external Rx, void flows, ward lab orders) are documented separately in [Section 10](#10-patches-delivered-but-not-in-the-scanned-snapshot) so nothing is described as present when it is not.
>
> **Conventions.** `path/file.py:123` = file and line in the scanned snapshot. "Role guard" = the role(s) a view allows. All JSON endpoints answer `{"status": "ok", ...}` on success and `{"error": "..."}` with a 4xx status on failure unless stated.

---

## Contents

1. [Overview](#1-overview)
2. [Project layout](#2-project-layout)
3. [Setup, configuration and deployment](#3-setup-configuration-and-deployment)
4. [Roles and access control](#4-roles-and-access-control)
5. [Data model](#5-data-model)
6. [Workflows and state machines](#6-workflows-and-state-machines)
7. [HTTP reference](#7-http-reference)
8. [Supporting code](#8-supporting-code)
9. [Known issues](#9-known-issues-prioritised)
10. [Patches delivered but not in the scanned snapshot](#10-patches-delivered-but-not-in-the-scanned-snapshot)
11. [Recommendations](#11-recommendations)

---

## 1. Overview

A multi-role hospital workflow system. One patient **visit** moves through reception → payment → nursing → doctor → (lab / pharmacy / ward / surgery) → billing → discharge, and every department has its own dashboard. Money is the gate between most steps: a department only receives work once the accountant has confirmed the matching `Payment`.

### Stack

| Layer | Technology |
|---|---|
| Framework | Django **4.2.28** (server-rendered templates) |
| Database | PostgreSQL (`psycopg2-binary` 2.9.11, `dj-database-url` 3.1.2) |
| App server / static | `gunicorn` 25.1.0, `whitenoise` 6.12.0 (`CompressedManifestStaticFilesStorage`) |
| Config | `python-decouple` 3.8 (`.env` / environment) |
| Images | `Pillow` 12.1.1 (profile photos) |
| AI | OpenRouter chat-completions API, called server-side with `urllib` |
| Front end | Plain HTML/CSS and vanilla JS (`static/js/app.js`) calling JSON endpoints with `fetch` |

`requirements.txt` is saved as **UTF-16**. pip reads it, but other tools may not. It also lists `reportlab` (no usage found in the scanned code) and two unrelated PyPI packages, `config==0.5.1` and `env==0.1.0`, which look like accidental installs.

### Apps

| App | Responsibility | Models |
|---|---|---|
| `health_plus` | Project config: settings, root URLs, WSGI | — |
| `management` | Users and roles, auth, consulting rooms, **all role dashboards**, ward dashboard, all history pages | `User`, `ConsultingRoom` |
| `records` | Clinical record: visits, vitals, notes, wards/admissions, surgery, AI suggestions, search APIs | `PatientVisit`, `VitalSigns`, `DoctorNote`, `Ward`, `WardAdmission`, `AdmissionPrescription`, `AdmissionPrescriptionItem`, `Surgery`, `SurgeryDrug`, `SurgeryLabTest` |
| `pharmacy` | Drug catalogue, prescriptions, dispensing, inventory | `Drug`, `Prescription`, `PrescriptionDrug` |
| `lab` | Test catalogue, lab requests, result entry | `LabTest`, `LabRequest`, `LabRequestTest` |
| `accounting` | Payments, confirmation, receipts | `Payment` |

> Design note: `management/views.py` (≈1,150 lines) holds the dashboards for *every* role and the ward/admission API, which is why it is far larger than the other apps.

---

## 2. Project layout

```
hospitalmanagement-main/
├── manage.py
├── requirements.txt                 (UTF-16)
├── README.md                        (outdated — describes an earlier "HealthPlus" version)
├── Database Schema.txt              (hand-written schema notes; predates the Ward FK change)
├── .github/workflows/deploy.yml     GitHub Actions → EC2 deploy on push to main
├── health_plus/
│   ├── settings.py
│   ├── urls.py                      root router (landing, healthz, admin, app includes)
│   ├── wsgi.py / asgi.py
├── management/
│   ├── models.py                    User, ConsultingRoom, SPECIALIZATIONS, ROLES, …
│   ├── views.py                     auth + every dashboard + ward/admission API + history pages
│   ├── urls.py
│   ├── admin.py
│   ├── templatetags/hp_tags.py      template filters
│   └── management/commands/seed.py  `python manage.py seed`
├── records/
│   ├── models.py                    clinical models (live)
│   ├── admissions_models.py         LEGACY duplicate of WardAdmission (CharField ward) — unused
│   ├── views.py                     prescribe / order-lab / admit / surgery / AI / search APIs
│   └── urls.py                      mounted at /records/
├── pharmacy/   models.py views.py urls.py     mounted at /pharmacy/
├── lab/        models.py views.py urls.py     mounted at /lab/
├── accounting/ models.py views.py urls.py     mounted at /accounting/
├── templates/                       26 templates (dashboards, histories, print views, auth)
└── static/                          css/style.css, css/landing.css, js/app.js, img/{doc,login,signup}.jpg
```

### Root URL routing (`health_plus/urls.py`)

| Prefix | Target |
|---|---|
| `/healthz` | inline view → `200 OK` (load-balancer health check) |
| `/admin/` | Django admin |
| `/pharmacy/` `/records/` `/lab/` `/accounting/` | the respective app `urls.py` |
| `/` (catch-all, **listed last**) | `management.urls` — landing, login, dashboards, APIs, histories |
| `/landing/` | `TemplateView` → `landing.html` |

Order matters: `management.urls` owns the empty prefix, so it must stay after the prefixed includes.

---

## 3. Setup, configuration and deployment

### 3.1 Environment variables (`health_plus/settings.py`, via `decouple.config`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `SECRET_KEY` | **yes** | — | Django secret |
| `OPENROUTER_API_KEY` | **yes** (no default) | — | AI suggestions. The app **fails to start** without it, even in local dev |
| `ALLOWED_HOSTS` | **yes** | — | Comma-separated hostnames |
| `DEBUG` | no | `False` | |
| `DATABASE_URL` | no | — | If set, used via `dj_database_url`; otherwise the `DB_*` variables below |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | yes if no `DATABASE_URL` | — | |
| `DB_HOST` / `DB_PORT` | no | `localhost` / `5432` | |

Other settings worth knowing: `AUTH_USER_MODEL = 'management.User'`; `LOGIN_URL='/login/'`, `LOGIN_REDIRECT_URL='/dashboard/'`, `LOGOUT_REDIRECT_URL='/login/'`; sessions last 7 days, `SESSION_SAVE_EVERY_REQUEST=True`, `SameSite=Lax`, `HttpOnly`; `TIME_ZONE='UTC'`; only a `MinimumLengthValidator` for passwords; `DEFAULT_AUTO_FIELD=BigAutoField`.

**Not configured:** `MEDIA_URL` / `MEDIA_ROOT` (see issue I-11), `CSRF_TRUSTED_ORIGINS`, `SECURE_*` / `SESSION_COOKIE_SECURE` hardening.

### 3.2 First-time local setup (Windows shown, since that is the dev environment)

```powershell
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
# create .env with SECRET_KEY, OPENROUTER_API_KEY, ALLOWED_HOSTS, DEBUG=True, DB_* (or DATABASE_URL)
python manage.py migrate
python manage.py seed             # consulting rooms, lab tests, drugs (see 3.3)
python manage.py createsuperuser
python manage.py runserver
```

### 3.3 What `seed` creates (`management/management/commands/seed.py`)

Idempotent (`get_or_create`). Creates: **7 consulting rooms** (`Consulting Room 1…7`), **25 lab tests** (name, category, price) and **40 drugs** (with dosage form, strength, price).
It does **not** create: **wards**, users of any role, or staff accounts. The README mentions `python seed.py`; the real command is `python manage.py seed`.

### 3.4 Mandatory data set-up before the system is usable

1. **Wards** — create at least one `Ward` in `/admin/` (`ward_code`, `name`, `capacity`). Without wards the admission flow has nothing to select. The daily fee is **not** stored on the ward; the doctor enters it per admission.
2. **Staff accounts** — there is no staff self-signup. An admin creates each doctor, nurse, receptionist, accountant, pharmacist and lab attendant in `/admin/` and must tick **`is_approved`** (login is refused for unapproved non-staff users). Doctors additionally need `doctor_type` (`general`/`specialist`) and, for specialists, `specialization`.
3. **Superuser role** — `createsuperuser` produces a user with the default `role='patient'` and `is_approved=False`. It can still log in (it is `is_staff`) and use `/admin/`, but `/dashboard/` will route it to the patient dashboard. Use `/admin/` directly.

### 3.5 Deployment

**GitHub Actions → AWS EC2** (`.github/workflows/deploy.yml`, `appleboy/ssh-action`, SSH user `ubuntu`) on every push to `main`: SSH into the host → `cd ~/hospitalmanagement` → `git fetch && git reset --hard origin/main` → create `venv` if missing → `pip install -r requirements.txt` → `migrate --noinput` → `collectstatic --noinput` → `systemctl restart gunicorn` and `nginx` → `curl -I https://hospitalmanagement.xyz || true` (the health check never fails the job). Required GitHub secrets: `EC2_HOST`, `EC2_SSH_KEY`. Because of `git reset --hard`, never edit files on the server.

**Render** is also in use per your project notes, but the repository contains no `render.yaml`, `Procfile` or build script, so those settings live only in the Render dashboard. A start command that references `python manage.py ensure_columns` would fail: **no `ensure_columns` command exists in this snapshot** (only `seed`).

**Migrations of note:** `records/0003_ward_alter_wardadmission_ward` converted `WardAdmission.ward` from a code string to a `ForeignKey(Ward)`. Any pre-existing admission rows must be checked on a production database before applying it.

---

## 4. Roles and access control

### 4.1 Roles (`management.models.ROLES`)

`patient`, `doctor`, `nurse`, `pharmacist`, `lab_attendant`, `receptionist`, `accountant`. There is **no separate "ward nurse"**: a nurse has both the *Patients* (vitals) dashboard and the *Ward* dashboard.

### 4.2 Authentication

* `login_view` authenticates with username/password, refuses users with `is_approved=False` unless `is_staff`, then `login()` + `session.cycle_key()` and redirects to `dashboard_home`.
* `signup_view` is **patient-only**: no role field is read, `role='patient'` is forced, `is_approved=True`, password ≥ 8 chars, username/e-mail uniqueness checked.
* `dashboard` (`/dashboard/`, name `dashboard_home`) is the role switchboard: patient → `patient_dashboard`, doctor → `doctor_dashboard`, nurse → `nurse_dashboard`, pharmacist → `pharmacist_dashboard`, lab_attendant → `lab_dashboard`, receptionist → `receptionist_dashboard`, accountant → `accountant_dashboard`, staff → `/admin/`, otherwise `login`.

### 4.3 Authorisation pattern

There is no permission framework. Every view is `@login_required` and then checks the role inline (`_is_role(request.user, 'doctor')`, or `request.user.role != 'x'`). Wrong-role requests get either a redirect (HTML pages) or a `403` JSON (API). Ownership is enforced per object in most mutating views (e.g. `get_object_or_404(PatientVisit, pk=…, doctor=request.user)`), with exceptions listed in [Known issues](#9-known-issues-prioritised).

### 4.4 Access matrix (what each role can reach)

| Capability | Patient | Receptionist | Nurse | Doctor | Pharmacist | Lab | Accountant |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Register a visit / search patients | | ✔ | | | | | |
| Record vitals | | | ✔ | | | | |
| Write notes, prescribe, order labs | | | | ✔ | | | |
| Admit to ward / surgery forms | | | | ✔ | | | |
| Ward dashboard | | | ✔ | ✔ | | | |
| Admit (confirm bed) a paid patient | | | ✔ | | | | |
| Discharge | | | ✔ | ✔ | | | |
| Dispense / reject drugs, manage inventory | | | | | ✔ | | |
| Enter lab results | | | | | | ✔ | |
| Confirm payments, receipts | | | | | | | ✔ |
| Sign/decline surgery consent, edit own profile | ✔ | | | | | | |
| Toggle availability flags | | | ✔ (vitals-nurse) | ✔ | ✔ | ✔ | ✔ (on-sit) |

> `toggle_availability` has **no role guard** (any logged-in user can flip their own `is_available` / `is_on_sit` / `is_vital_signs_nurse`); it only changes the caller's own row.

---

## 5. Data model

### 5.1 Entity relationships

```
                         ┌────────────────┐
                         │ ConsultingRoom │◄──── User.consulting_room (doctor)
                         └────────────────┘
                                 User  (patient | doctor | nurse | pharmacist | lab_attendant | receptionist | accountant)
                                   │
        ┌──────────────────────────┴───────────────────────────────┐
        │ patient                                                   │ receptionist / doctor / nurse / accountant
        ▼                                                           ▼
  PatientVisit ◄───────────────────── the hub: everything hangs off a visit ─────────────────────┐
   │ 1:1  VitalSigns                                                                              │
   │ 1:N  DoctorNote                                                                              │
   │ 1:N  Prescription ──1:N──► PrescriptionDrug ──► Drug                                         │
   │ 1:N  LabRequest   ──1:N──► LabRequestTest   ──► LabTest                                      │
   │ 1:N  WardAdmission ─► Ward (PROTECT)                                                         │
   │          └─1:N AdmissionPrescription ─1:N► AdmissionPrescriptionItem ─► Drug (nullable)      │
   │ 1:N  Surgery ─1:N► SurgeryDrug (─► Drug)   ─1:N► SurgeryLabTest (─► LabTest)                 │
   │          └─ admission ─► WardAdmission (post-op admission, nullable)                         │
   └─1:N  Payment ───────────► may point to: LabRequest | Prescription | WardAdmission | Surgery ─┘
```

Deletion rules that matter: deleting a `PatientVisit` cascades to vitals, notes, prescriptions, lab requests, admissions, surgeries and payments. `Ward` is `PROTECT` (cannot delete a ward that has admissions). `PrescriptionDrug.drug` and `LabRequestTest.test` are `PROTECT` (cannot delete a drug/test that was ever ordered; deactivate with `is_active` instead). User FKs on records are mostly `SET_NULL`.

### 5.2 `management`

**`User`** (extends `AbstractUser`; `AUTH_USER_MODEL`)

| Group | Fields |
|---|---|
| Access | `role` (choices above, default `patient`), `is_approved` (default False) |
| Doctor | `doctor_type` (`general`/`specialist`), `specialization` (24 choices), `license_number`, `consulting_room` → `ConsultingRoom` (SET_NULL, related name `occupying_doctors`) |
| Availability flags | `is_available`, `is_on_sit` (accountant), `is_vital_signs_nurse` |
| Identity / contact | `preferred_name`, `date_of_birth`, `gender` (`M/F/O`), `sex_at_birth`, `phone`, `home_phone`, `work_phone`, `address`, `temporary_address`, `profile_photo` (ImageField → `profiles/`) |
| Clinical (patients) | `blood_group`, `genotype`, `allergies`, `medical_history`, `current_medications`, `family_history`, `surgical_history`, `immunizations`, `disabilities` |
| Social | `occupation`, `employer`, `marital_status`, `nationality`, `religion`, `has_support_person`, `has_legal_guardian` |
| Contacts | `next_of_kin_name/phone/relationship`, `emergency_contact_name/phone/relationship` |

Properties: `display_name` (preferred name → full name → username), `age`, and `is_doctor`, `is_nurse`, `is_pharmacist`, `is_lab_attendant`, `is_receptionist`, `is_accountant`, `is_patient`.
Constants: `ROLES`, `DOCTOR_TYPES`, `SPECIALIZATIONS`, `GENDER_CHOICES`, `BLOOD_GROUPS`, `GENOTYPES`, `MARITAL_STATUS_CHOICES`.

**`ConsultingRoom`**: `number` (unique), `name`, `is_active`. `display_name` → name or `Consulting Room N`. `current_doctor` → first `occupying_doctors` row with `is_available=True`.

### 5.3 `records`

**`PatientVisit`**

| Field | Notes |
|---|---|
| `patient`, `receptionist`, `doctor`, `nurse`, `accountant` | FKs to `User`; the last four nullable (SET_NULL) |
| `status` | see state machine in §6.1 (default `pending_payment`) |
| `consultation_fee`, `consultation_paid_at` | |
| `chief_complaint`, `visit_summary` | summary is patient-editable |
| `queue_number` | assigned twice, see §6.1 |
| `created_at`, `updated_at` | |
| `nurse_history_deleted` | soft-hide flag for the nurse history page |

Properties: `is_active`, `progress_step`, `total_paid`.

**`VitalSigns`** (1:1 visit): `blood_pressure`, `pulse_rate`, `temperature`, `respiratory_rate`, `oxygen_saturation`, `weight`, `height`, `bmi`, `pain_level`, `nurse_note` — all **text** fields (no numeric validation), `nurse`, `recorded_at`.

**`DoctorNote`**: `visit`, `doctor`, `note`, `created_at` (ordered oldest first).

**`Ward`**: `ward_code` (unique), `name`, `capacity`. Properties `occupied_beds` (admissions with status `admitted` only) and `available_beds`. No fee field.

**`WardAdmission`**: `visit`, `patient`, `doctor`, `nurse`, `accountant`, `ward` (FK, PROTECT), `bed_number`, `status` (`pending_payment → paid → admitted → discharged`), `admission_reason`, `daily_ward_fee`, `total_admission_fee`, `discount_amount`, `admission_fee_parts` (= number of days = number of instalments), `admitted_at`, `discharged_at`, `created_at`. Property `bed_label`.

**`AdmissionPrescription`** (ward medication order): `admission`, `doctor`, `status` (`active`/`voided`), `notes`, `created_at`, `voided_at`. **`AdmissionPrescriptionItem`**: `drug_name` (snapshot), `drug` (nullable), `dosage`, `frequency`, `quantity`, `is_drip`, `is_injection`, `injection_days`, `injection_times_per_day`, `price` (**line total**, i.e. unit price × quantity — unlike `PrescriptionDrug.price_at_time`, which is a unit price).

**`Surgery`**

| Group | Fields |
|---|---|
| Links | `visit`, `patient`, `doctor`, `admission` (post-op, nullable, related name `from_surgery`) |
| Status | `draft, patient_reviewed, pending, underway, ended, paid, scheduled, completed, cancelled` (model default `pending`; `create_surgery` always writes `draft`) |
| Consent content | `procedure_name`, `purpose_and_benefits`, `known_risks`, `alternative_treatments`, `anesthesia_type`, `postop_instructions`, `financial_disclosure`, `advance_directives`, `witness_name` |
| Consent flags | `additional_procedures_auth`, `tissue_disposal_auth`, `residents_involved`, `observers_permitted`, `photography_permitted`, `blood_transfusion_consent` (`yes/no/na`), `patient_acknowledged` |
| Money | `surgery_fee`, `surgery_fee_parts`, `surgery_discount_amount`, `surgery_drug_total`, `surgery_lab_total` |
| Patient signature | `patient_full_name_signed`, `patient_signed_at`, `patient_questions`, `patient_understanding`, `patient_voluntary` |
| Other | `admit_after_surgery`, `scheduled_at` (set when surgery starts), `completed_at` (set when it ends), `created_at` |

`SurgeryDrug` (`drug` nullable, `drug_name`, `dosage`, `quantity`, `price_at_time` = unit price) and `SurgeryLabTest` (`test` nullable, `test_name`, `price_at_time`).

### 5.4 `pharmacy`

* **`Drug`**: `name`, `description`, `dosage_form`, `strength`, `manufacturer`, `price`, `is_active`, `is_injection`.
* **`Prescription`**: `visit`, `patient`, `doctor`, `pharmacist`, `accountant`, `status` (`pending_payment, paid, dispensed, rejected`), `doctor_note`, `pharmacist_note`, `total_price`, `paid_at`, `dispensed_at`, `created_at`, `pharmacist_deleted` (soft hide from history).
* **`PrescriptionDrug`**: `prescription`, `drug` (PROTECT), `dosage`, `quantity`, `price_at_time` (**unit** price), `injection_days`, `injection_times_per_day`.

### 5.5 `lab`

* **`LabTest`**: `name`, `description`, `category`, `price`, `is_active`. Ordered by category, name.
* **`LabRequest`**: `visit`, `patient`, `doctor`, `lab_attendant`, `accountant`, `status` (`pending_payment, paid, in_progress, completed`), `doctor_note`, `total_price`, `paid_at`, `completed_at`, `created_at`, `lab_attendant_deleted` (soft hide). Properties `tags`, `all_completed`.
* **`LabRequestTest`**: `request`, `test` (PROTECT), `doctor_note`, `is_completed`, `result_note`, `price_at_time`.

The `doctor_note` text on a `LabRequest` is used as a **marker** by the UI: `"Pre-surgery tests for: …"` (surgery bundle) and `"Ward patient lab request"` (ward). Likewise `Prescription.doctor_note` starting with `"Surgery drugs for:"` marks surgery drugs. Changing these strings breaks badges and filters.

### 5.6 `accounting`

**`Payment`**

| Field | Notes |
|---|---|
| `visit`, `patient`, `accountant` | `accountant` nullable → payment is "unassigned" and any accountant can confirm it |
| `payment_type` | `consultation`, `lab`, `prescription`, `admission`, `surgery`, `admission_medication` |
| `amount`, `is_paid`, `paid_at`, `notes`, `created_at` | |
| `lab_request`, `prescription`, `admission`, `surgery` | optional links to the thing being paid for (SET_NULL) |
| `payment_group` | free-text key: `surgery-<id>` or `admission-<id>` bundles related payments; blank for standalone ones |
| `part_number`, `total_parts` | instalment *n of m* |
| `accountant_dashboard_deleted` | soft hide on the accountant dashboard |

`receipt_number` → `RCP-00042` format. Default ordering newest first.

### 5.7 Snapshot/price conventions

* Prices are copied at order time (`price_at_time`, `AdmissionPrescriptionItem.price`, `Payment.amount`), so later catalogue edits never change old bills.
* `PrescriptionDrug.price_at_time` and `SurgeryDrug.price_at_time` are **unit** prices; `AdmissionPrescriptionItem.price` is a **line total**.
* Money is `DecimalField(10,2)`, but several views compute with Python `float` before saving; expect rounding to be handled by the instalment splitter (see §6.5).

---

## 6. Workflows and state machines

### 6.1 Visit lifecycle (`PatientVisit.status`)

```
create_visit ─► pending_payment
                   │  accountant confirms the *consultation* payment
                   ▼
                  paid ───────────────► (nurse queue: status in paid|vitals)
                   │  nurse submits vitals
                   ▼
              with_doctor ◄────────────────────────────────────────────┐
              │          │                                              │
   order_lab  │          │ prescribe                                    │
              ▼          ▼                                              │
        lab_pending   rx_pending                                        │
              │ lab payment   │ Rx payment                              │
              ▼ confirmed     ▼ confirmed                               │
        lab_processing     pharmacy                                     │
              │ all tests done   │ pharmacist dispenses                 │
              └──────────────────┴──────────────────────────────────────┘
   doctor.end_visit  (only if the visit has NO unpaid Payment)  ─►  completed
```

* **Defined but never assigned by any view:** `vitals`, `lab_paid`, `rx_paid`, `admitted`. (Admission state lives on `WardAdmission.status`, not on the visit.)
* **Queue visibility.** Nurse queue = visits assigned to that nurse with status `paid`/`vitals`. Doctor queue = that doctor's visits excluding `pending_payment`, `completed`, and any visit that has one of *that doctor's* admissions in `pending_payment`/`paid`/`admitted` (see issue I-04).
* **Queue numbers are assigned twice.** `create_visit` gives a *per-day* counter; `confirm_payment` (consultation) then overwrites it with `max(queue_number for that doctor) + 1`. The second value is the one the doctor sees.
* **Single status, parallel work.** A visit can have a lab order and a prescription at the same time, but there is one `status` field, so whichever transition runs last wins. Lab completion only moves the visit back to `with_doctor` if it is still `lab_processing`.

### 6.2 Payment confirmation (`accounting.confirm_payment`) — the hub

Runs in a transaction. Sets `is_paid=True`, `paid_at=now` (and assigns the accountant if the payment was unassigned), then branches on `payment_type`:

| Type | Side effects |
|---|---|
| `consultation` | `visit.status='paid'`, `consultation_paid_at`, queue number assigned (§6.1) |
| `lab` | `LabRequest.status='paid'` + `paid_at`; `visit.status='lab_processing'` |
| `prescription` | `Prescription.status='paid'` + `paid_at`; `visit.status='pharmacy'` |
| `surgery` | If surgery is `draft`/`patient_reviewed`/`paid` → `pending` (so it can start after the **first** instalment) |
| `admission` | `WardAdmission` `pending_payment → paid` after the **first** instalment (nurse can then admit) |
| `admission_medication` | no state change |

Every non-consultation type except surgery/admission also rewrites `visit.status`, which can overwrite a different in-flight stage (§6.1, last bullet). Full payment is still enforced later: `end_visit` and `discharge_patient` refuse while any `Payment` for the visit is unpaid.

### 6.3 Doctor order flows

* **Prescribe** (`records.prescribe`) — creates `Prescription(pending_payment)` + one `PrescriptionDrug` per drug (price copied from `Drug`), sums `total_price`, creates one `Payment(prescription)` for the accountant (`accountant_id` param → else the visit's accountant), sets `visit.status='rx_pending'`.
* **Order lab** (`records.order_lab`) — creates `LabRequest(pending_payment)` + `LabRequestTest` rows, one `Payment(lab)`, `visit.status='lab_pending'`.
* **Pharmacy** — only `paid` prescriptions appear. A pharmacist can **take** an unassigned one (row-locked with `select_for_update()` inside a transaction; a second pharmacist gets `409 Already taken by another pharmacist`), then **dispense** (`status='dispensed'`, `dispensed_at`, visit → `with_doctor`) or **reject** (`status='rejected'`).
* **Lab** — only `paid` requests appear. A lab attendant **takes** a request (sets `lab_attendant`, status `in_progress`), enters a result per test; when every test has a result the request becomes `completed` and the visit returns to `with_doctor`.

### 6.4 Ward admission

```
doctor: admit_patient ─► WardAdmission(pending_payment)  + N instalment Payments (one per day)
                         (+ optional initial medication → AdmissionPrescription + one admission_medication Payment)
accountant confirms FIRST admission payment ─► admission 'paid'
nurse: admit_ward_patient ─► 'admitted' (admitted_at, nurse set)
doctor: add_admission_prescription ─► AdmissionPrescription(active) + admission_medication Payment
doctor: void_admission_prescription ─► 'voided'  (bill is NOT reversed)
nurse|doctor: discharge_patient ─► 'discharged'  (blocked while ANY visit payment is unpaid)
```

* Bed occupancy is checked at admission using statuses `paid`/`admitted` (`ward_occupancy` API and `admit_patient`) but `Ward.occupied_beds` counts only `admitted`. A bed that is paid but not yet physically admitted is "taken" in the booking UI and "free" in `Ward.available_beds`.
* Instalments: `est_days` parts, amount = `(total_admission_fee − discount) / est_days`, remainder rounded onto part 1.

### 6.5 Instalments (`records._create_part_payments`)

Creates 1–N `Payment` rows of one `payment_type`, each with `part_number`/`total_parts` and a shared `payment_group`. If explicit `part_amounts` are not supplied (and for admission they never are) it splits `net = total − discount` evenly, correcting the rounding difference on part 1. `update_admission_payment` / `update_surgery_discount` re-split the **unpaid** parts only when a discount changes; paid parts are never altered.

### 6.6 Surgery

```
doctor: create_surgery ─► Surgery(draft) [+ SurgeryDrug/SurgeryLabTest rows, optional post-op WardAdmission(pending_payment)]
patient: patient_review_surgery (signs) ─► 'patient_reviewed'  ── and, in the same request, creates the Payments:
            • surgery fee, split in instalments        payment_group = surgery-<id>
            • surgery drugs  → Prescription(pending_payment) + Payment(prescription, surgery=…)
            • pre-surgery labs → LabRequest(pending_payment) + Payment(lab, surgery=…)
            • post-op admission fee instalments        (same surgery-<id> group)
patient: decline_surgery (draft only) ─► 'cancelled'
accountant confirms any surgery payment ─► 'pending'
doctor: toggle_surgery_status ─► pending → underway (sets scheduled_at) → ended (sets completed_at)
```

`'paid'`, `'scheduled'` and `'completed'` exist as choices but no view ever sets `completed`; the toggle endpoint rejects `ended`, even though the doctor template shows a "Mark Completed" button for ended surgeries (issue I-09).

### 6.7 AI clinical suggestions (`records.ai_suggest`)

`POST /records/api/ai-suggest/` (doctor only, JSON body `{"note": "..."}`, note ≥ 10 chars). The server sends the note to OpenRouter (`https://openrouter.ai/api/v1/chat/completions`, model **`openai/gpt-4o-mini`**, `max_tokens` 1000, 30 s timeout) with a system prompt demanding a strict JSON object `{drugs:[{name,dosage,reason}], labs:[{name,reason}], summary}` (max 5 each, Nigerian-hospital context). The raw model text is returned as `{"success": true, "suggestion": "<string>"}`; the **client** strips code fences and `JSON.parse`s it, so malformed model output is a client-side failure. The key never leaves the server. Error mapping: non-doctor → 403, unparsable body or note < 10 chars → 400, missing key → 503, upstream HTTP error / network failure / empty or unparsable reply → **502** (HTTP failures include the upstream code as `status`), anything else → 500. The request sends `HTTP-Referer: https://hospital-mykw.onrender.com` (hard-coded; change it if the public URL changes). The system prompt lets the model suggest drugs that are not in the pharmacy catalogue; matching suggestions to inventory is entirely a front-end concern.

---

## 7. HTTP reference

**Reading the tables.** *Method* is what the view enforces. *Role* is the guard; "any" means any logged-in user. "JSON" endpoints return `{"status":"ok",…}` or `{"error":…}`; "page" endpoints render a template or redirect. Every endpoint except `/`, `/landing/`, `/login/`, `/signup/`, `/logout/` and `/healthz` requires login (`@login_required` → redirect to `/login/?next=…`). All POSTs need the CSRF token (`csrfmiddlewaretoken` form field or `X-CSRFToken` header; `R.post()` in `app.js` adds it).

### 7.1 Public and auth (`management`)

| URL | Name | Method | Role | Description |
|---|---|---|---|---|
| `/` | `home` | GET | public | Landing page; logged-in users are redirected to `/dashboard/` |
| `/landing/` | `landing` | GET | public | Landing page (direct) |
| `/healthz` | — | GET | public | `200 OK` plain text |
| `/login/` | `login` | GET/POST | public | Params `username`, `password`. Errors re-render the form with `messages` |
| `/logout/` | `logout` | GET | any | Ends the session → `/login/` (GET logout, no CSRF) |
| `/signup/` | `signup` | GET/POST | public | **Patients only.** Params `first_name`, `last_name`, `username`, `email`, `phone`, `password`, `password2` |
| `/dashboard/` | `dashboard_home` | GET | any | Role switchboard (see §4.2) |

### 7.2 Dashboards and history pages (`management`)

| URL | Name | Role | Template | Context highlights |
|---|---|---|---|---|
| `/dashboard/patient/` | `patient_dashboard` | patient | `patient.html` | `active_visit` (latest non-completed visit with all related data), `pending_surgery_reviews` (drafts to sign). On exception → flash + redirect to records |
| `/dashboard/patient/records/` | `patient_records` | patient | `patient_records.html` | all the patient's visits, newest first |
| `/dashboard/patient/profile/` | `patient_profile` | patient | `patient_profile.html` | GET: form with `blood_groups`, `genotypes`. POST (see §7.3) |
| `/dashboard/doctor/` | `doctor_dashboard` | doctor | `doctor.html` | `visits` (queue), `rooms` (each annotated with `current_doc`), `available_pharmacists`, `available_lab_attendants`, `waiting_count`, `doctor_admissions`, `ward_choices` |
| `/dashboard/nurse/` | `nurse_dashboard` | nurse | `nurse_dashboard.html` | `visits` with status `paid`/`vitals` |
| `/dashboard/nurse/ward/` | `ward_dashboard` | nurse, doctor | `ward_dashboard.html` | all `paid`/`admitted` admissions with prescriptions, labs, surgeries; `ward_choices`, available lab/pharmacy staff |
| `/dashboard/receptionist/` | `receptionist_dashboard` | receptionist | `receptionist.html` | approved accountants/nurses, general vs specialist doctors, last 50 visits, `specializations` |
| `/history/doctor/` | `doctor_history` | doctor | `doctor_history.html` | all of the doctor's visits |
| `/history/nurse/` | `nurse_history` | nurse | `nurse_history.html` | the nurse's visits |
| `/history/pharmacist/` | `pharmacist_history` | pharmacist | `pharmacist_history.html` | prescriptions of this pharmacist, excluding `pending_payment` |
| `/history/lab/` | `lab_attendant_history` | lab_attendant | `lab_history.html` | completed requests of this attendant |
| `/history/accountant/` | `accountant_history` | accountant | `accountant_history.html` | **snapshot behaviour:** paid payments grouped by `payment_group` (else `visit-<id>`); see §10 for the visit-grouped version |
| `/history/receptionist/` | `receptionist_history` | receptionist | `receptionist_history.html` | all visits registered by this receptionist |
| `/api/download-visit-summary/<visit_id>/` | `download_visit_summary` | patient (own visit) | `visit_summary_print.html` | printable summary |

### 7.3 `management` JSON API

| URL | Method | Role | Parameters | Behaviour / response |
|---|---|---|---|---|
| `/api/toggle-availability/` | POST | any | `field` ∈ `is_available`, `is_on_sit`, `is_vital_signs_nurse` | Flips the **caller's own** flag → `{value}`. Max **2** vital-signs nurses (400 `max_reached`). A doctor going unavailable also clears `consulting_room` |
| `/api/select-room/` | POST | doctor | `room_id` (empty = clear) | Claims a room → `{room}`; `400` if another *available* doctor holds it. Sets `is_available=True` |
| `/api/search-patient/` | GET | any | `q` | ≤10 approved patients by username/first/last/preferred name → `{results:[{id,name,username}]}` |
| `/api/search-doctors/` | GET | any | `q`, `type`, `specialization` | ≤20 approved doctors → `{id,name,type,specialization,available,room}` |
| `/api/create-visit/` | POST | receptionist | `patient_id`, `doctor_id`, `nurse_id`, `accountant_id`, `consultation_fee`, `chief_complaint` | In one transaction (queue number computed under `select_for_update`): creates `PatientVisit(pending_payment)` + `Payment(consultation, unpaid)` → `{visit_id}` |
| `/api/submit-vitals/<visit_id>/` | POST | nurse (own visit) | `blood_pressure, pulse_rate, temperature, respiratory_rate, oxygen_saturation, weight, height, bmi, pain_level, nurse_note` | `update_or_create` `VitalSigns`; visit → `with_doctor` |
| `/api/nurse-delete-history/<visit_id>/` | POST | nurse (own visit) | — | sets `nurse_history_deleted` |
| `/api/end-visit/<visit_id>/` | POST | doctor (own visit) | — | `400` if any unpaid payment; else visit → `completed` |
| `/api/update-visit-summary/<visit_id>/` | POST | patient (own visit) | `summary` | saves `visit_summary` |
| `/api/patient-profile/<patient_id>/` | GET | doctor | — | patient profile JSON for the doctor's profile modal |
| `/api/delete-lab/<lr_id>/` | POST | doctor (own order) | — | **hard-deletes** the `LabRequest` (any status) |
| `/api/delete-prescription/<rx_id>/` | POST | doctor (own order) | — | **hard-deletes** the `Prescription` (any status) |
| `/api/admit-ward-patient/<admission_id>/` | POST | nurse | — | `paid` → `admitted`, sets `admitted_at`, `nurse` |
| `/api/discharge-patient/<admission_id>/` | POST | nurse, doctor | — | `400` if the visit has any unpaid payment; else `discharged`, `discharged_at` |
| `/api/add-admission-rx/<admission_id>/` | POST | doctor | `drug_ids[]`, `dosages[]`, `quantities[]`, `notes` | Creates active `AdmissionPrescription` + items (line total = price × qty) + one `admission_medication` Payment → `{rx_id}` |
| `/api/void-admission-rx/<rx_id>/` | POST | doctor | — | active → `voided` (+ `voided_at`). **Does not reverse the Payment** |
| `/dashboard/patient/profile/` (POST) | POST | patient | all profile fields listed in the model, `has_support_person`/`has_legal_guardian` = `yes`, optional `profile_photo` file | Saves only whitelisted fields. Returns JSON when AJAX, otherwise flashes and redirects |

### 7.4 `records`  (prefix `/records/`)

| URL | Method | Role | Parameters | Behaviour / response |
|---|---|---|---|---|
| `api/note/<visit_id>/` | POST | doctor (own visit) | `note` | Adds a `DoctorNote` (blank notes ignored) |
| `api/prescribe/<visit_id>/` | POST | doctor (own visit) | `drug_ids[]`, `dosages[]`, `quantities[]`, `injection_days[]`, `injection_times[]`, `pharmacist_id`, `accountant_id`, `note` | `400` if no drugs. Creates `Prescription(pending_payment)`, `PrescriptionDrug` rows, one `Payment(prescription)`; visit → `rx_pending` → `{rx_id}` |
| `api/order-lab/<visit_id>/` | POST | doctor (own visit) | `test_ids[]`, `test_notes[]`, `lab_attendant_id`, `accountant_id`, `note` | `400` if no tests. Creates `LabRequest(pending_payment)`, `LabRequestTest` rows, one `Payment(lab)`; visit → `lab_pending` → `{lr_id}` |
| `api/admit/<visit_id>/` | POST | doctor (own visit) | `ward` (Ward **id**), `bed_number`, `daily_ward_fee`, `total_admission_fee`, `discount_amount`, `est_days`, `admission_reason`, `drug_ids[]`, `dosages[]`, `quantities[]` | Validates ward exists and bed is free (statuses `paid`/`admitted`). Creates `WardAdmission(pending_payment)` + `est_days` instalment payments (`admission-<id>` group) + optional initial `AdmissionPrescription` and one `admission_medication` payment → `{admission_id}` |
| `api/admission-discount/<admission_id>/` | POST | doctor (own) | `discount_amount` | Re-splits **unpaid** admission instalments |
| `api/surgery/<visit_id>/` | POST | doctor (own visit) | consent fields, `surgery_fee`, `surg_parts`, `surg_part_amounts[]`, `surgery_discount_amount`, `surg_drug_ids[]`/`surg_drug_dosages[]`/`surg_drug_quantities[]`, `surg_test_ids[]`, optional post-op block (`admit_after_surgery`, `ward`, `bed_number`, `daily_ward_fee`, `total_admission_fee`, `adm_discount`, `adm_parts`) | Creates `Surgery(draft)` + drug/lab rows and totals. **No Payment is created yet** — payments are created when the patient signs. Post-op admission is broken (issue I-02) |
| `api/surgery-discount/<surgery_id>/` | POST | doctor (own) | `surgery_discount_amount` | Re-splits **unpaid** surgery instalments |
| `api/surgery-review/<surgery_id>/` | POST | patient (own, `draft` only) | `patient_full_name_signed`, `patient_questions`, `patient_understanding`, `patient_voluntary`, `patient_acknowledged` | Signs (row-locked) → `patient_reviewed`, then creates all payment bundles (§6.6). `400` if already submitted |
| `api/surgery-decline/<surgery_id>/` | POST | patient (own, `draft`) | — | → `cancelled` |
| `api/surgery-toggle/<surgery_id>/` | POST | doctor (own) | — | `pending→underway→ended`; returns `{new_status, display}` |
| `api/ward-occupancy/` | GET | any | — | `{ "<ward_id>": {label, capacity, occupied:[bed…], available:[bed…]} }` |
| `api/drug-search/` | GET | any | `q` (ignored) | Returns **all** active drugs `{id,name,strength,form,price,is_injection}` with `Cache-Control: private, max-age=300`; filtering is client-side |
| `api/lab-test-search/` | GET | any | `q` (ignored) | Returns **all** tests `{id,name,category,price}`, same 5-minute cache |
| `print/lab-results/<lr_id>/` | GET | patient (own), doctor, lab attendant, staff | — | Printable lab report. Any doctor or any lab attendant can open any report |
| `api/ai-suggest/` | POST | doctor | JSON `{"note": "…"}` | See §6.7 |

### 7.5 `pharmacy`  (prefix `/pharmacy/`)

| URL | Method | Role | Parameters | Behaviour |
|---|---|---|---|---|
| `` | GET | pharmacist | — | `pharmacist_dashboard`: `my_pending` (assigned, `paid`), `unassigned` (`paid`, no pharmacist), `dispensed` |
| `take/<rx_id>/` | POST | pharmacist | — | Claim an unassigned `paid` Rx (row-locked). `409` if taken |
| `dispense/<rx_id>/` | POST | pharmacist (own, `paid`) | `status` (`dispensed`/`rejected`), `pharmacist_note` | `dispensed`: sets `dispensed_at`, visit → `with_doctor`. `rejected`: only sets the status |
| `reject/<rx_id>/` | POST | pharmacist | `note` | Sets `rejected` and assigns the caller. **No ownership or status check** (issue I-06) |
| `delete/<rx_id>/` | POST | pharmacist (own, `dispensed`) | — | Soft-hides (`pharmacist_deleted`) |
| `dispensed/` | GET | pharmacist | — | Page: own `dispensed`/`rejected` with `dispensed_at` set (so rejected ones never show, issue I-07) |
| `inventory/` | GET | pharmacist | — | Page: all drugs |
| `api/drug/add/` | POST | pharmacist | `name`, `strength`, `dosage_form`, `price`, `is_injection` | Creates a `Drug` → JSON. `manufacturer` is not read |
| `api/drug/<id>/edit/` and `drug/<id>/edit/` | POST | pharmacist | same | Two routes to the same view (duplicate name `edit_drug`) |
| `api/drug/<id>/delete/` | POST | pharmacist | — | Deletes a drug; `ProtectedError` if it was ever prescribed |
| `api/drugs/` | GET | any | `q` | Name search, ≤15 (`{id,name,price}`) |
| `print/<rx_id>/` and `rx/<rx_id>/print/` | GET | the Rx's patient/pharmacist/doctor, any accountant, staff | — | `prescription_print.html` (two routes, one name) |

### 7.6 `lab`  (prefix `/lab/`)

| URL | Method | Role | Parameters | Behaviour |
|---|---|---|---|---|
| `` | GET | lab_attendant | — | `lab_dashboard`: own `paid`/`in_progress`, unassigned `paid`, completed |
| `take/<lr_id>/` | POST | lab_attendant | — | Assigns the caller and sets `in_progress` (does **not** check the request is paid, issue I-06) |
| `submit-result/<test_id>/` | POST | lab_attendant | `result_note` | Saves a result; if all tests done → request `completed` + `completed_at`, visit → `with_doctor` (if `lab_processing`). Returns `all_done` |
| `result/<test_id>/` | POST | lab_attendant | `result_note` | Older variant of the same action |
| `delete/<lr_id>/` | POST | lab_attendant (own, `completed`) | — | Soft-hides (`lab_attendant_deleted`) |
| `api/tests/` | GET | any | `q` | Name search, ≤20 |

### 7.7 `accounting`  (prefix `/accounting/`)

| URL | Method | Role | Parameters | Behaviour |
|---|---|---|---|---|
| `` | GET | accountant | — | `accountant_dashboard`: unpaid payments (own + unassigned) and the last 50 processed (snapshot behaviour; see §10 for visit tabs) |
| `confirm/<payment_id>/` | POST | accountant (own or unassigned) | — | Marks paid and applies the type-specific side effects (§6.2) |
| `delete-processed/<payment_id>/` | POST | accountant (own, paid) | — | Soft-hide on the dashboard. Returns **no response** for non-POST/other roles (issue I-12) |
| `receipt/<payment_id>/print/` | GET | any accountant, the patient, staff | — | `receipt_print.html` |

---

## 8. Supporting code

### 8.1 Template filters (`management/templatetags/hp_tags.py`, `{% load hp_tags %}`)

`currency`, `status_color`, `make_list`, `split`, `make_range`, `replace`, `divide_by`, `age` (years from a date of birth), `add_days` (date + N days, used for estimated discharge), `unpaid_only` (filters a payment queryset/list to unpaid), `ward_filter` (filters admissions by `ward_id`).

### 8.2 Admin (`admin.py` per app)

All models are registered. Admin is the only place to create **wards, staff accounts, drugs and lab tests in bulk, consulting rooms** and to approve users. `management/admin.py` contains a stray module-level `create_superuser(...)` function that nothing calls (dead code).

### 8.3 Management commands

`python manage.py seed` — see §3.3. (There is no `ensure_columns`.)

### 8.4 Front-end contract (`static/js/app.js`)

Not backend code, but every dashboard depends on it:

* `R.post(url, data)` — POSTs `FormData` with `csrfmiddlewaretoken` taken from the `csrftoken` cookie; returns parsed JSON (`{error:'Network error'}` on failure). Arrays are sent as repeated keys, which is why the backend reads `getlist('drug_ids[]')`.
* `R.toast`, `R.modal(id, open)`, theme toggle (`localStorage.rhudesi_theme`), sidebar toggle, tab switching via `data-group`/`data-tab`.
* `mkDrugSearch`, `mkTestSearch`, `mkPatientSearch`, `mkDoctorSearch` — typeahead helpers over `/records/api/drug-search/`, `/records/api/lab-test-search/`, `/api/search-patient/`, `/api/search-doctors/`.
* `loadBeds(wardSelectId, gridId, hiddenId, cb)` — reads `/records/api/ward-occupancy/` and indexes the response by the selected **Ward id** (the API is keyed by `str(ward.id)`, so the two agree).
* `toggleField(field, checkbox)` → `/api/toggle-availability/`.

### 8.5 Static and media

Static files are served by WhiteNoise after `collectstatic` (`STATIC_ROOT=staticfiles/`). **Uploaded media is not wired up** — see issue I-11.

---

## 9. Known issues (prioritised)

Each item was confirmed by reading the code; locations refer to the scanned snapshot. No automated tests exist in the archive, so none of this is covered by a test suite. Fixes are described, not applied.

### High — user-visible failures

| ID | Where | Problem | Effect | Fix |
|---|---|---|---|---|
| **I-01** | `accounting/views.py:13,130` · `lab/views.py:11` · `pharmacy/views.py:13,104` · `records/views.py:601` | `redirect('dashboard')` — no URL is named `dashboard`; the name is `dashboard_home` | A wrong-role user, or any non-permitted viewer of a print page, gets a **500 `NoReverseMatch`** instead of a redirect | Replace with `redirect('dashboard_home')` (6 places) |
| **I-02** | `records/views.py:507-518` (`create_surgery`) | Post-op admission passes `ward = d.get('ward')` (a string id) to `WardAdmission.objects.create(ward=…)`, which is now a `ForeignKey` | **`ValueError`** whenever "Admit to ward after surgery" is ticked, so the whole surgery form fails. It also skips the bed-occupancy check and does not set `nurse`/`accountant` | Resolve a `Ward` instance (as `admit_patient` does), validate the bed, set the missing FKs |
| **I-03** | `records/models.py:151`; templates `patient.html` (3), `accountant.html`, `accountant_history.html`, `lab_dashboard.html`, `receipt_print.html`, `visit_summary_print.html` | `get_ward_display()` no longer exists (`ward` is a FK) | In templates Django swallows the error, so the **ward name renders blank** on patient, accountant, lab and receipt pages. `WardAdmission.__str__` raises `AttributeError` (admin list, shell) | Use `adm.ward.name`; change `__str__` |
| **I-04** | `management/views.py:166-218` (`doctor_dashboard`) | The queue excludes every visit that has this doctor's admission in `pending_payment`/`paid`/`admitted` | After "Admit & Bill" the patient **disappears from the doctor's queue on the next load**, so any client-side "pending" banner is lost. The visit is then reachable only via the Ward dashboard | Decide the intended behaviour: keep the visit in the queue with an "awaiting admission" state, or show pending admissions in a dedicated section |
| **I-05** | `templates/lab_dashboard.html:277` calls `/lab/start/<id>/`; `lab/views.py:95` defines `mark_in_progress` | The view is not routed in `lab/urls.py` | The lab **"▶ Start" button returns 404** (only affects requests the doctor pre-assigned; ones taken via "Take" are already `in_progress`) | Add `path('start/<int:lr_id>/', views.mark_in_progress, name='mark_in_progress')` |

### Medium

| ID | Where | Problem | Fix |
|---|---|---|---|
| **I-06** | `pharmacy/views.py:78` · `lab/views.py:83` · `management/views.py:340,352` · `records/views.py:596` · `accounting` `print_receipt` | **Missing ownership/status checks.** `reject_prescription` lets any pharmacist reject any prescription in any state (even dispensed). `take_request` does not require `paid`, so an unpaid lab request could be claimed and started by guessing its id. `delete_lab_request` / `delete_prescription` hard-delete in **any** status, including paid ones (the `Payment` is orphaned via `SET_NULL`). `print_lab_results` lets any doctor or lab attendant open any patient's report; `print_receipt` lets any accountant open any receipt | Add `status='paid'`/ownership filters; forbid deleting paid orders (void instead); scope print views to the owning staff |
| **I-07** | `pharmacy/views.py` (`pharmacist_dispensed`, `reject_prescription`) | The Dispensed page requires `dispensed_at` to be set, but rejection never sets it, so **rejected prescriptions never appear anywhere** for the pharmacist; the doctor and visit are not notified | Set a timestamp on rejection (or filter on status), and surface rejections to the doctor |
| **I-08** | `templates/pharmacist_inventory.html:29,91,119` | Plain HTML `<form method="post">` posts to `add_drug`/`delete_drug`/`edit_drug`, which return **JSON**, so the browser lands on a raw JSON page after every save. The views also ignore `manufacturer` | Submit via `fetch` and reload, or make the views redirect for non-AJAX requests; read `manufacturer` |
| **I-09** | `templates/doctor.html:194` vs `records/views.py:771` | "Mark Completed" is shown for `ended` surgeries, but the toggle endpoint only knows `pending→underway→ended` and answers 400. `completed` is never set | Add an `ended→completed` transition or remove the button |
| **I-10** | `PatientVisit.status` (all apps) | One scalar status represents parallel workflows (lab, pharmacy, ward, surgery) and `confirm_payment` overwrites it, so concurrent orders can leave the visit in a misleading stage. Four statuses are never assigned | Derive "stage" from related objects, or track per-workflow state |
| **I-11** | `health_plus/settings.py` | No `MEDIA_URL`/`MEDIA_ROOT` and no media route. `profile_photo` uploads are saved relative to the working directory and `.url` is not servable | Configure media storage; on EC2 serve `/media/` via nginx, on Render use object storage (disk is ephemeral) |

### Low

| ID | Where | Problem |
|---|---|---|
| I-12 | `accounting/views.py:117` | `delete_processed` falls through and returns `None` for non-POST or wrong role → 500 |
| I-13 | `pharmacy/urls.py` | Duplicate route names (`edit_drug` ×2, `print_prescription` ×2) and `drug_search` collides with the `records` route name; `{% url %}` reverses to the last match |
| I-14 | `records/admissions_models.py` | Legacy duplicate of `WardAdmission` (CharField ward + old constants), not imported anywhere; safe to delete after confirming migration history |
| I-15 | repo root | `requirements.txt` is UTF-16 with stray packages (`config`, `env`, `reportlab` unused); `README.md` and `Database Schema.txt` describe the old design |
| I-16 | settings / views | Money computed with `float` in several views; vitals stored as text; logout via GET; no `CSRF_TRUSTED_ORIGINS`, `SECURE_*`, or secure-cookie flags; only a length validator on passwords; every dashboard redirect leaks which role a URL belongs to (acceptable, but note it) |
| I-17 | `records/views.py:886`, settings | AI `HTTP-Referer` hard-coded to the Render URL; `OPENROUTER_API_KEY` has no default so local dev crashes without it |
| I-18 | `Prescription`, `LabRequest` | No `voided` choice (relevant to §10.4) |

---

## 10. Patches delivered but not in the scanned snapshot

A search of the scanned code for each patch found **none of the following present**. Your local working copy may already contain some of them (your current `doctor.html` clearly does), so treat this section as "verify before relying on it". Backend behaviour of each is documented so you can check your tree against it.

### 10.1 Persistent accountant visit tabs (`accounting/views.py`, `accountant.html`)

`accountant_dashboard` builds `visit_sessions`: every visit **not `completed`** whose `visit.accountant` is the current user, with **all** its payments (paid and unpaid) that belong to this accountant or are unassigned. Each session carries `visit`, `patient_name`, `payments`, `unpaid_count`, `has_unpaid`, `total_paid`, `total_pending`, `total_all`, `payment_count`, `has_surgery`, `has_admission`, `started_at`. Sessions with unpaid items sort first. `confirm_payment` additionally returns `{total_paid, total_pending}` for the visit so the page can update live. Tab closes when the doctor ends the visit (which already requires every payment to be paid).
*Limitation:* it keys on `visit.accountant`. A payment explicitly assigned to a **different** accountant (the `accountant_id` parameter of `prescribe`/`order_lab`) would be invisible to both accountants. The cart UI does not send that parameter, so it only matters if you add it.

### 10.2 Visit-grouped accountant history (`management/views.py`, `accountant_history.html`)

`accountant_history` groups **paid** payments of this accountant strictly by `visit_id` (ignoring `payment_group`), giving one card per visit with `payments`, `total`, `latest_paid_at`, `has_surgery`, `has_admission`, `payment_count`, newest first.

### 10.3 Ward lab orders and external prescriptions (`records/views.py`, `records/urls.py`)

* **`admit_patient`** also reads `ward_test_ids[]`: creates a `LabRequest(pending_payment, doctor_note="Ward patient lab request")`, its `LabRequestTest` rows, and one `Payment(lab)` in the admission's `payment_group`.
* **`print_external_rx`** — `GET /records/print/external-rx/<visit_id>/`, doctor-owned visit only. Query parameters: repeated `drug=<name>|<dosage>|<reason>` and `note`. Renders `external_rx_print.html` (hospital header, patient strip, drug table, doctor and patient signature blocks) with `visit`, `ext_drugs`, `note`, `today`.
  *Cautions:* names containing `|` break the split; and the clinical note travels in the **query string**, which ends up in browser history and server/nginx logs (patient data). Prefer a POST or a server-side stored draft.

### 10.4 Void flows (`pharmacy`, `lab`)

* `POST /pharmacy/void/<rx_id>/` — pharmacist who owns a `paid` prescription → `status='voided'`, note saved.
* `POST /lab/void/<lr_id>/` — attendant who owns a `paid`/`in_progress` request → `status='voided'`.
* Neither model lists `voided` in `STATUS_CHOICES`. The save works (choices are not enforced in the database), but `get_status_display()` returns the raw word. Add the choice and run `makemigrations` (state-only, no schema change).
* The **payment is not reversed** and the visit status is not changed; the doctor is not notified. `pharmacist_history` will list voided prescriptions (it excludes only `pending_payment`); `lab_history` shows completed requests only, so voided lab requests are not listed anywhere.

### 10.5 Endpoint your current `doctor.html` expects but no code defines

`GET /records/api/notes/<visit_id>/` → `{"notes":[{"note":"…","created_at":"…"}]}` for a visit owned by the requesting doctor. Without it the "Previous notes" panel in the note modal silently stays hidden. (`jsonify_notes` in `hp_tags.py` was an earlier, template-based alternative and is no longer used by your current file.)

### 10.6 Front-end-only changes (no backend impact)

`doctor.html` AI cart (chips toggle in/out of cart, unmatched drugs/tests → external Rx list with remove buttons, "Save & Checkout" sends the existing `note`, `prescribe` and `order-lab` calls), patient ward-card layout, redesigned `login.html`/`signup.html`/`landing.html`/`base.html`/`style.css`/`landing.css`/`app.js`, pharmacist/lab void buttons, split history templates.

---

## 11. Recommendations

**Do first (small, high value):** I-01, I-03 and I-05 are one-line edits each; I-02 and I-04 each need a short decision and change. Together they remove every crash or broken button found.

**Then:**

1. **Guard destructive actions.** Replace hard deletes of orders with voiding; require status/ownership on `reject`, `take`, and the print views (I-06).
2. **Make voiding a first-class state.** Add `voided` to both models, reverse or flag the payment, and tell the doctor (§10.4).
3. **Model parallel workflows.** Stop overloading `PatientVisit.status`; derive the patient's stage from orders, or add per-workflow status (I-10).
4. **Media and hardening.** Configure media storage, `CSRF_TRUSTED_ORIGINS` for your domains, `SECURE_*`/secure cookies on HTTPS, a stronger password policy, and POST-only logout.
5. **Protect patient data in transit and logs.** Avoid clinical notes in query strings (§10.3); keep `OPENROUTER_API_KEY` server-side (already true) and be aware note text is sent to a third-party AI provider.
6. **Housekeeping.** Re-save `requirements.txt` as UTF-8 and prune unused packages; delete `admissions_models.py`; update `README.md` and `Database Schema.txt` (or replace them with this document).
7. **Add tests** for the money paths first: instalment splitting, `confirm_payment` side effects per type, `end_visit`/`discharge_patient` payment guards, and bed double-booking.
8. **Business rule to confirm.** Admission and surgery unlock after the **first** instalment. If you intend full payment first, change the `confirm_payment` branches; today only discharge and end-visit enforce full settlement.